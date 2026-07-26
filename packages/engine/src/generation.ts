import { getStore } from '@gradient/db';
import {
  type Candidate,
  type Diagnosis,
  GeneratedCandidate,
  GenerationEnvelope,
  MECHANISM_AXES,
  NodeRole,
  PATTERN_AXIS,
  RegionPosition,
  buildTierIndex,
  tierFor,
} from '@gradient/schema';
import { getProvider } from './llm/index.js';
import type { RegionGeometry } from './lint.js';
import { type ValidationContext, validateCandidate } from './validation.js';

/**
 * Generation — ARCHITECTURE § Generation.
 *
 * The model writes JSON: a `CompositionManifest` or a `ComponentTree`. Never code,
 * never CSS.
 *
 * Every candidate is AXIS-LABELLED. An unlabelled variant is unlearnable — the
 * ledger is keyed on the axis, so an unlabelled candidate teaches nothing even if
 * it wins. And one candidate is one KIND: a simultaneous composition and content
 * change would produce a win that cannot be attributed to an axis.
 */

/**
 * The system prompt states the OUTPUT SHAPE EXACTLY, not just the rules.
 *
 * The earlier version described the rules in prose and named no field. Fixtures did
 * not care, because a fixture is written against the schema by definition — so the
 * prompt went untested until a real model was wired up. The first real model then
 * produced entirely sensible ideas in an invented shape: no `kind`, no `rationale`,
 * the manifest fields flattened to the top level, and its own layout vocabulary
 * (`position: "sticky", anchor: "bottom"` rather than `position: "sticky_bottom"`).
 *
 * All twelve candidates were rejected at the schema stage. The chain behaved
 * correctly and the output was still worthless, which is the honest lesson: a
 * schema the model is never shown is a schema the model will not hit. Enum values
 * and a worked example are cheaper than a repair round-trip.
 */
const SYSTEM_PROMPT = `You are a growth engineer that outputs DECLARATIVE ARTIFACTS, never code.

Return JSON of exactly this shape and nothing else:

{
  "candidates": [
    {
      "kind": "composition",
      "variation_axis": "cta_position",
      "pattern": "sticky_mobile_cta",
      "rationale": "one sentence, under 400 chars",
      "manifest": {
        "surface_id": "<the surface_id from context>",
        "viewport": "mobile",
        "order": ["<every declared region id, in the new render order>"],
        "hidden": [],
        "layout": { "<region_id>": { "position": "sticky_bottom", "span": "full" } }
      }
    },
    {
      "kind": "content",
      "variation_axis": "cta_copy",
      "pattern": "benefit_led_copy",
      "rationale": "one sentence",
      "region_id": "<a region listed in content_owned>",
      "tree": {
        "surface_id": "<the surface_id from context>",
        "viewport": "mobile",
        "provenance": "gradient_owned",
        "root": {
          "node_id": "n1",
          "role": "cta",
          "semantic_id": "<the region_id>",
          "props": { "label": "Add to cart" },
          "style_tokens": ["brand.primary"],
          "children": []
        }
      }
    }
  ]
}

Hard requirements:
- NO top-level keys other than "candidates". Do not echo surface_id or capability back.
- Every candidate has "kind", "variation_axis", "pattern", "rationale".
- A composition candidate has "manifest" and NOTHING flattened to its top level.
  The manifest fields are exactly: surface_id, viewport, order, hidden, layout.
- "layout" position is ONE OF: "inline", "sticky_bottom", "sticky_top". There is no
  "anchor", "elevation" or "width" field. "span" is "auto" or "full".
- "order" + "hidden" together must contain EXACTLY the declared regions from
  context.declared_order — no more, no fewer, no invented ids. Every key of
  "layout" must also appear in "order".
- A content candidate has "region_id" and "tree", and its region_id MUST be one of
  context.content_owned. Never raw CSS, never a style attribute, only style tokens
  drawn from context.brand_tokens.
- Every node "role" MUST be copied verbatim from context.node_roles. Do not invent a
  role that seems more descriptive — "trust_signal" exists, "trust_badge" does not.
- Every layout "position" MUST be copied verbatim from context.layout_positions.
- Exactly one variation_axis and one pattern per candidate, drawn from the permitted
  lists. Never mix a composition change and a content change in one candidate.
- Never move, hide, or relayout a region whose registry tier is FROZEN.
- You may not change what is inside a region under composition; you only move it.`;

export interface GenerationInput {
  tenantId: string;
  diagnosis: Diagnosis;
  count?: number;
  /** Skip the browser layout pass. Faster; the caller must say so if it does. */
  skipLayoutRender?: boolean;
}

export interface GenerationOutput {
  candidates: Candidate[];
  provider: string;
  cached: boolean;
  promptHash: string;
  ms: number;
  /** True when the browser layout pass actually ran. */
  layoutRendered: boolean;
  screenshots: string[];
}

function geometryFrom(observed: Array<{ semantic_id: string | null; height_px: number }>): RegionGeometry[] {
  return observed
    .filter((block): block is { semantic_id: string; height_px: number } => typeof block.semantic_id === 'string')
    .map((block) => ({ region_id: block.semantic_id, height_px: Math.round(block.height_px) }));
}

export async function generateCandidates(input: GenerationInput): Promise<GenerationOutput> {
  const store = getStore();
  const diagnosis = input.diagnosis;
  const count = input.count ?? 12;

  const [regions, registry, constraints, contract, tree] = await Promise.all([
    store.regionsFor(input.tenantId, diagnosis.surface_id),
    store.registryFor(input.tenantId),
    store.constraintsFor(input.tenantId, diagnosis.surface_id),
    store.activeContract(input.tenantId),
    store.latestTree(input.tenantId, diagnosis.surface_id, 'mobile'),
  ]);

  if (regions.length === 0) {
    throw new Error(
      `no declared regions for ${diagnosis.surface_id} — the surface has to be observed or adopted before it can be generated against`,
    );
  }
  if (!contract) throw new Error('no active growth contract');

  const declaredOrder = [...regions].sort((a, b) => a.declared_index - b.declared_index).map((r) => r.region_id);
  const contentOwned = regions.filter((r) => r.content_owned).map((r) => r.region_id);
  const tierIndex = buildTierIndex(registry);

  // Real observed heights where we have them; a neutral default where we don't, so
  // the layout lint still runs rather than silently skipping.
  const geometry: RegionGeometry[] =
    tree && tree.observed_order.length > 0
      ? geometryFrom(tree.observed_order)
      : declaredOrder.map((region_id) => ({ region_id, height_px: 120 }));

  const axes = MECHANISM_AXES[diagnosis.mechanism];

  // The machine-readable half of the prompt. The fixture backend reads the same
  // block, so an offline run exercises the real inputs rather than a canned blob.
  const context = {
    surface_id: diagnosis.surface_id,
    capability: diagnosis.capability,
    declared_order: declaredOrder,
    content_owned: contentOwned,
    suspected_node: diagnosis.suspected_node,
    archetype: diagnosis.archetype ?? 'pooled',
    registry: declaredOrder.map((regionId) => ({
      semantic_id: regionId,
      tier: tierFor(tierIndex, regionId),
    })),
    brand_tokens: Object.keys(contract.brand_constraints.tokens),
    forbidden_claims: contract.brand_constraints.forbidden_claims,
    /**
     * The legal enum values, handed over explicitly.
     *
     * Without these a real model invents near-misses that are obviously what it
     * meant and still fail: it produced role `trust_badge` where the schema says
     * `trust_signal`, and `position: "sticky"` where the schema says
     * `sticky_bottom`. Enumerating them costs a few dozen tokens; a repair
     * round-trip costs a minute, and a rejected batch costs the whole generation.
     */
    node_roles: NodeRole.options,
    layout_positions: RegionPosition.options,
    count,
  };

  const userPrompt = [
    `Diagnosis: ${diagnosis.evidence}`,
    `Mechanism: ${diagnosis.mechanism} → capability: ${diagnosis.capability}`,
    `Permitted variation axes: ${axes.join(', ')}`,
    `Permitted patterns: ${Object.keys(PATTERN_AXIS)
      .filter((pattern) => axes.includes(PATTERN_AXIS[pattern as keyof typeof PATTERN_AXIS]))
      .join(', ')}`,
    `Brand tone: ${contract.brand_constraints.tone ?? 'unspecified'}`,
    `Produce ${count} candidates.`,
    '',
    `<context>${JSON.stringify(context, null, 2)}</context>`,
  ].join('\n');

  const provider = getProvider();
  const result = await provider.complete<GenerationEnvelope>({
    task: `generate:${diagnosis.capability}:${diagnosis.surface_id}:${diagnosis.mechanism}:${count}`,
    // Envelope only. Each candidate is validated individually below so that one
    // malformed idea is a rejection rather than a discarded batch.
    schema: GenerationEnvelope,
    repairOnSchemaFailure: true,
    temperature: 0,
    messages: [
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: userPrompt },
    ],
  });

  const ctx: ValidationContext = {
    declaredOrder,
    contentOwned,
    geometry,
    tierIndex,
    constraints,
    brand: contract.brand_constraints,
    // Would this go live without a human? That tightens the PROTECTED check.
    autonomous: contract.autonomy_level === 'AUTO_LIVE',
    ...(input.skipLayoutRender ? { skipLayoutRender: true } : {}),
  };

  const candidates: Candidate[] = [];
  const screenshots: string[] = [];
  let layoutRendered = false;
  const now = new Date().toISOString();

  for (const [index, raw] of result.value.candidates.entries()) {
    /**
     * Stage 1 of the chain: schema conformance, per candidate.
     *
     * A candidate the model got wrong is REJECTED and recorded, with the offending
     * field named, rather than throwing and taking its eleven well-formed siblings
     * with it. This is the step the docs always described; it simply never ran
     * until a real model started producing output.
     */
    const shape = GeneratedCandidate.safeParse(raw);
    if (!shape.success) {
      const issue = shape.error.issues[0];
      const loose = raw as { kind?: unknown; variation_axis?: unknown; pattern?: unknown };
      candidates.push({
        candidate_id: crypto.randomUUID(),
        diagnosis_id: diagnosis.diagnosis_id,
        // Fall back to a legal placeholder so the row is storable; the rejection is
        // what carries the meaning, and nothing downstream scores a rejected row.
        kind: loose.kind === 'content' ? 'content' : 'composition',
        variation_axis: axes[0]!,
        pattern: (Object.keys(PATTERN_AXIS) as Array<keyof typeof PATTERN_AXIS>).find(
          (p) => PATTERN_AXIS[p] === axes[0],
        )!,
        rationale: 'model output did not match the candidate schema',
        manifest: null,
        tree: null,
        region_id: null,
        status: 'rejected',
        rejections: [
          {
            stage: 'schema',
            code: issue?.code === 'unrecognized_keys' ? 'unexpected_keys' : 'schema_mismatch',
            message:
              `${issue?.message ?? 'did not match the candidate schema'}` +
              (issue?.path && issue.path.length > 0 ? ` (at ${issue.path.join('.')})` : ''),
            subject: issue?.path && issue.path.length > 0 ? String(issue.path.join('.')).slice(0, 120) : null,
          },
        ],
        touched: [],
        created_at: now,
      });
      continue;
    }

    const generated = shape.data;
    const outcome = await validateCandidate(generated, ctx, {
      screenshotLabel: `${diagnosis.diagnosis_id.slice(0, 8)}-${index}`,
    });
    if (outcome.layoutRendered) layoutRendered = true;
    screenshots.push(...outcome.screenshots);

    const manifest =
      generated.kind === 'composition'
        ? { ...generated.manifest, manifest_id: crypto.randomUUID(), arm_id: null }
        : null;
    const contentTree =
      generated.kind === 'content'
        ? {
            ...generated.tree,
            tree_id: crypto.randomUUID(),
            captured_at: now,
            observed_order: [],
            fingerprint: null,
          }
        : null;

    candidates.push({
      candidate_id: crypto.randomUUID(),
      diagnosis_id: diagnosis.diagnosis_id,
      kind: generated.kind,
      variation_axis: generated.variation_axis,
      pattern: generated.pattern,
      rationale: generated.rationale,
      manifest,
      tree: contentTree,
      region_id: generated.kind === 'content' ? generated.region_id : null,
      status: outcome.ok ? 'valid' : 'rejected',
      rejections: outcome.rejections,
      touched: outcome.touched,
      created_at: now,
    });
  }

  await store.saveCandidates(input.tenantId, candidates);

  return {
    candidates,
    provider: result.provider,
    cached: result.cached,
    promptHash: result.promptHash,
    ms: result.ms,
    layoutRendered,
    screenshots,
  };
}
