import { getStore } from '@gradient/db';
import {
  type AutonomyLevel,
  type ContractDraft,
  GrowthContract,
  HORIZON_DAYS_MAX,
  OnboardingEnvelope as OnboardingEnvelopeSchema,
  type OnboardingResult,
  type OnboardingTurn,
  type RegistryTier,
  type ScanReport,
} from '@gradient/schema';
import { getProvider } from './llm/index.js';

/**
 * The permissive envelope's runtime shape.
 *
 * `reply` and `draft` are `unknown` on purpose: the schema only guarantees the keys
 * exist, and `mergeDraft` is what turns whatever arrived into something valid.
 */
type EnvelopeShape = { reply?: unknown; draft?: unknown };

/**
 * Onboarding — ARCHITECTURE § Onboarding, DECISIONS D-10.
 *
 * The conversation's output is a typed `GrowthContract`. Everything downstream reads
 * the contract and never the transcript, which is what makes "why did it do that?"
 * answerable by reading one row instead of re-reading a chat.
 *
 * "INFER FIRST, CONFIRM SECOND, ASK LAST" IS IMPLEMENTED, NOT ASPIRED TO
 *
 * The ordering is enforced by construction rather than by prompt wording:
 *
 *  1. `inferDefaults()` builds a COMPLETE, VALID draft before the model is called
 *     at all, from observed surfaces, the registry, and any scan report. If the
 *     operator says nothing, there is still a contract.
 *  2. The model's job is to REVISE that draft from what the operator said, and to
 *     say which fields it changed. It cannot produce an empty contract.
 *  3. Questions are capped at three by the schema, and anything inferable is
 *     forbidden from being asked. A model with unlimited questions writes a form.
 *
 * Guardrails are the specific case that motivated this. A user who is never asked
 * will not name a counter-metric, and `guardrail_metrics` has `min(1)` in the
 * schema — so one is always proposed, and the operator accepts or replaces it
 * rather than omitting their way out of a safety mechanism.
 */

const SYSTEM_PROMPT = `You are Gradient's onboarding. You turn a short conversation into a typed growth contract.

You are given a COMPLETE draft contract inferred from the customer's actual site. Your job
is to revise it from what the operator says — not to start from nothing.

Return JSON of exactly this shape and nothing else:

{
  "reply": "what to say to the operator: 2-4 sentences, plain and specific",
  "draft": {
    "goal_metric": { "name": "add_to_cart_rate", "surface_id": "lumen.pdp", "direction": "increase" },
    "guardrail_metrics": [
      { "name": "checkout_completion_rate", "direction": "increase", "rollback_threshold": 0.03 }
    ],
    "registry_overrides": [{ "semantic_id": "checkout.cta.complete_purchase", "tier": "FROZEN", "governs": "both" }],
    "brand_constraints": { "tokens": {}, "tone": "plain and specific", "forbidden_claims": ["guaranteed"] },
    "autonomy_level": "APPROVE_TO_LIVE",
    "autonomy_grants": [{ "target": "pdp.cta.add_to_cart", "capability": "content", "level": "AUTO_LIVE" }],
    "horizon_days": 14,
    "inferred_fields": ["goal_metric", "brand_constraints"],
    "confirmed_fields": ["horizon_days"],
    "open_questions": ["at most three, and only for things you could not infer"]
  },
  "ready_to_commit": false
}

Hard requirements:
- NO top-level keys other than "reply", "draft", "ready_to_commit".
- Keep every field of the draft you were given unless the operator's words change it.
  Never drop a field, and never empty guardrail_metrics — at least one is mandatory.
- "surface_id" and "semantic_id" values MUST come from the context. Never invent one.
- "direction" is "increase" or "decrease". "tier" is "FROZEN", "PROTECTED" or "FREE".
- "autonomy_level" is "PROPOSE_ONLY", "APPROVE_TO_LIVE" or "AUTO_LIVE". Default to
  APPROVE_TO_LIVE. Only go to AUTO_LIVE if the operator explicitly asks for it.
- "rollback_threshold" is a RELATIVE degradation, e.g. 0.03 for 3%.
- "horizon_days" is 1..60.
- "inferred_fields" lists what you derived rather than were told. "confirmed_fields"
  lists what the operator explicitly agreed to — not merely failed to object to.
- "open_questions": AT MOST THREE, and only for what you genuinely cannot infer.
  Never ask about something already present in the draft or derivable from context.
  Prefer stating an inference and inviting correction over asking a question.
- Set "ready_to_commit": true only when open_questions is empty and the operator has
  agreed, or has given you enough to proceed without further input.
- Never mention JSON field names or internal vocabulary in "reply". Talk about the
  customer's metrics and pages in their own terms.`;

/** Metric names we can propose from a surface type, in event vocabulary. */
const GOAL_BY_SURFACE: Record<string, { name: string; guardrail: string }> = {
  product_detail: { name: 'add_to_cart_rate', guardrail: 'checkout_completion_rate' },
  listing: { name: 'product_view_rate', guardrail: 'add_to_cart_rate' },
  cart: { name: 'checkout_start_rate', guardrail: 'checkout_completion_rate' },
  checkout: { name: 'checkout_completion_rate', guardrail: 'average_order_value' },
  landing: { name: 'signup_rate', guardrail: 'bounce_rate' },
  other: { name: 'conversion_rate', guardrail: 'bounce_rate' },
};

export interface InferenceSources {
  surfaces: Array<{ surface_id: string; surface_type: string }>;
  registry: Array<{ semantic_id: string; tier: RegistryTier }>;
  scan: ScanReport | null;
}

/**
 * Build a complete, valid draft with no operator input at all.
 *
 * This is the "infer first" half, and it runs before the model is consulted. The
 * point is that onboarding has a working answer from the moment it starts — the
 * conversation refines a contract rather than assembling one.
 */
export function inferDefaults(sources: InferenceSources): ContractDraft {
  const inferred: string[] = [];

  /**
   * Pick the goal surface: the earliest funnel step we can actually change.
   *
   * Optimising checkout completion sounds more valuable and is the wrong first
   * choice — it is the step most likely to be FROZEN, and the smallest population.
   */
  const priority = ['product_detail', 'listing', 'landing', 'cart', 'checkout', 'other'];
  const goalSurface =
    priority
      .map((type) => sources.surfaces.find((s) => s.surface_type === type))
      .find((s): s is { surface_id: string; surface_type: string } => Boolean(s)) ?? null;

  const template = GOAL_BY_SURFACE[goalSurface?.surface_type ?? 'other'] ?? GOAL_BY_SURFACE.other!;
  inferred.push('goal_metric');
  inferred.push('guardrail_metrics');

  /**
   * Registry overrides come from the scan or the observed registry, and default to
   * FREEZING anything that looks like a payment or purchase-completion control.
   *
   * Erring toward FROZEN is the only safe default: a wrongly frozen button costs an
   * experiment, a wrongly free one costs a checkout.
   */
  const overrides = sources.registry
    .filter((entry) => /payment|complete_purchase|place_order|pay\b|total/.test(entry.semantic_id))
    .map((entry) => ({ semantic_id: entry.semantic_id, tier: 'FROZEN' as RegistryTier, governs: 'both' as const }));
  if (overrides.length > 0) inferred.push('registry_overrides');

  // Brand tone from the scan's own reading of the site, when there is one.
  const tone = sources.scan
    ? `match the site's existing voice: ${sources.scan.value_proposition}`.slice(0, 200)
    : null;
  if (tone) inferred.push('brand_constraints');

  return {
    goal_metric: {
      name: template.name,
      surface_id: goalSurface ? goalSurface.surface_id : null,
      direction: 'increase',
    },
    // Always exactly one proposed guardrail. Never zero — see the schema's min(1).
    guardrail_metrics: [{ name: template.guardrail, direction: 'increase', rollback_threshold: 0.03 }],
    registry_overrides: overrides,
    brand_constraints: {
      tokens: {},
      tone,
      // Claims that are legally or factually risky by default, not stylistic taste.
      forbidden_claims: ['guaranteed', 'best', 'risk free', 'act now'],
    },
    // Supervised until earned. Autonomy is opt-in per surface and per capability.
    autonomy_level: 'APPROVE_TO_LIVE' as AutonomyLevel,
    autonomy_grants: [],
    horizon_days: 14,
    inferred_fields: inferred,
    confirmed_fields: [],
    open_questions: [],
  };
}

export interface OnboardInput {
  tenantId: string;
  turns: OnboardingTurn[];
  /** A scan report to infer from, when the operator arrived through Path A. */
  scan?: ScanReport | null;
}

export async function onboard(input: OnboardInput): Promise<OnboardingResult & { provider: string }> {
  const store = getStore();
  const [surfaces, registry] = await Promise.all([
    store.surfacesFor(input.tenantId),
    store.registryFor(input.tenantId),
  ]);

  const baseline = inferDefaults({
    surfaces,
    registry: registry.map((entry) => ({ semantic_id: entry.semantic_id, tier: entry.tier })),
    scan: input.scan ?? null,
  });

  // No conversation yet: return the inferred draft directly. Calling a model to
  // restate an inference it did not make would add latency and a failure mode for
  // nothing, and it is the moment where showing the contract already populated is
  // the whole point.
  if (input.turns.length === 0) {
    return {
      reply: openingLine(baseline, surfaces, input.scan ?? null),
      draft: baseline,
      ready_to_commit: baseline.open_questions.length === 0,
      provider: 'inferred',
    };
  }

  const context = {
    surfaces: surfaces.map((s) => ({ surface_id: s.surface_id, surface_type: s.surface_type })),
    /** Ids the model may reference. Anything else is invented. */
    semantic_ids: registry.map((entry) => entry.semantic_id),
    current_tiers: registry.map((entry) => ({ semantic_id: entry.semantic_id, tier: entry.tier })),
    horizon_days_max: HORIZON_DAYS_MAX,
    scan: input.scan
      ? {
          business_model: input.scan.business_model,
          value_proposition: input.scan.value_proposition,
          funnel: input.scan.funnel.map((step) => step.name),
          top_leaks: input.scan.leaks.slice(0, 3).map((leak) => ({ title: leak.title, capability: leak.capability })),
        }
      : null,
    inferred_draft: baseline,
  };

  const provider = getProvider();
  const result = await provider.complete<EnvelopeShape>({
    task: `onboard:${input.tenantId}:${input.turns.length}`,
    schema: OnboardingEnvelopeSchema,
    repairOnSchemaFailure: true,
    temperature: 0.2,
    maxTokens: 2500,
    messages: [
      { role: 'system', content: SYSTEM_PROMPT },
      {
        role: 'user',
        content: [
          'Conversation so far:',
          ...input.turns.map((turn) => `${turn.role === 'operator' ? 'Operator' : 'Gradient'}: ${turn.content}`),
          '',
          `<context>${JSON.stringify(context, null, 2)}</context>`,
        ].join('\n'),
      },
    ],
  });

  const merged = mergeDraft(baseline, result.value, surfaces, registry);

  return {
    reply: typeof result.value.reply === 'string' && result.value.reply.trim()
      ? result.value.reply.trim().slice(0, 2000)
      : openingLine(merged, surfaces, input.scan ?? null),
    draft: merged,
    ready_to_commit: merged.open_questions.length === 0,
    provider: result.provider,
  };
}

/** The first thing Gradient says: an inference, not a question. */
function openingLine(
  draft: ContractDraft,
  surfaces: Array<{ surface_id: string; surface_type: string }>,
  scan: ScanReport | null,
): string {
  const where = draft.goal_metric.surface_id ?? 'your main conversion page';
  const parts = [
    scan
      ? `From the scan, this reads as ${scan.business_model.replace(/\.$/, '')}.`
      : `I can see ${surfaces.length} instrumented ${surfaces.length === 1 ? 'surface' : 'surfaces'}.`,
    `I've set the goal to ${draft.goal_metric.name.replace(/_/g, ' ')} on ${where}, with ${draft.guardrail_metrics[0]!.name.replace(/_/g, ' ')} as the guardrail — if it drops more than ${(draft.guardrail_metrics[0]!.rollback_threshold * 100).toFixed(0)}%, changes roll back automatically.`,
    draft.registry_overrides.length > 0
      ? `I've frozen ${draft.registry_overrides.length} payment-critical ${draft.registry_overrides.length === 1 ? 'element' : 'elements'} so nothing can touch them.`
      : '',
    'Everything stays behind human approval until you say otherwise. Tell me what to change.',
  ];
  return parts.filter(Boolean).join(' ');
}

/**
 * Merge the model's revision onto the inferred baseline.
 *
 * Field-by-field, keeping the baseline wherever the model's value is missing or
 * invalid. The model can only ever REVISE — it cannot delete a guardrail, blank a
 * goal, invent a surface id, or grant itself autonomy by omission. That property
 * lives here rather than in the prompt, because a prompt is a request and this is a
 * guarantee.
 */
function mergeDraft(
  baseline: ContractDraft,
  raw: EnvelopeShape,
  surfaces: Array<{ surface_id: string; surface_type: string }>,
  registry: Array<{ semantic_id: string; tier: RegistryTier }>,
): ContractDraft {
  const proposed = (raw.draft ?? {}) as Record<string, unknown>;
  const knownSurfaces = new Set(surfaces.map((s) => s.surface_id));
  const knownIds = new Set(registry.map((entry) => entry.semantic_id));
  const tiers: RegistryTier[] = ['FROZEN', 'PROTECTED', 'FREE'];
  const levels: AutonomyLevel[] = ['PROPOSE_ONLY', 'APPROVE_TO_LIVE', 'AUTO_LIVE'];

  const goal = (proposed.goal_metric ?? {}) as Record<string, unknown>;
  const goalName = typeof goal.name === 'string' && goal.name.trim() ? goal.name.trim().slice(0, 80) : baseline.goal_metric.name;
  const goalSurface =
    typeof goal.surface_id === 'string' && knownSurfaces.has(goal.surface_id)
      ? goal.surface_id
      : baseline.goal_metric.surface_id;

  const guardrailsRaw = Array.isArray(proposed.guardrail_metrics) ? proposed.guardrail_metrics : [];
  const guardrails = guardrailsRaw
    .map((entry) => {
      const g = (entry ?? {}) as Record<string, unknown>;
      const name = typeof g.name === 'string' ? g.name.trim().slice(0, 80) : '';
      if (!name) return null;
      const threshold = typeof g.rollback_threshold === 'number' ? g.rollback_threshold : 0.03;
      return {
        name,
        direction: g.direction === 'decrease' ? ('decrease' as const) : ('increase' as const),
        // Clamped into the schema's range rather than rejected, and floored so a
        // model cannot propose a threshold so small it never trips.
        rollback_threshold: Math.min(1, Math.max(0.005, threshold)),
      };
    })
    .filter((g): g is NonNullable<typeof g> => g !== null)
    .slice(0, 6);

  const overridesRaw = Array.isArray(proposed.registry_overrides) ? proposed.registry_overrides : [];
  const overrides = overridesRaw
    .map((entry) => {
      const o = (entry ?? {}) as Record<string, unknown>;
      if (typeof o.semantic_id !== 'string' || !knownIds.has(o.semantic_id)) return null;
      const tier = tiers.includes(o.tier as RegistryTier) ? (o.tier as RegistryTier) : 'PROTECTED';
      const governs: 'composition' | 'content' | 'both' =
        o.governs === 'composition' || o.governs === 'content' ? o.governs : 'both';
      return { semantic_id: o.semantic_id, tier, governs };
    })
    .filter((o): o is NonNullable<typeof o> => o !== null)
    .slice(0, 40);

  const brand = (proposed.brand_constraints ?? {}) as Record<string, unknown>;
  const grantsRaw = Array.isArray(proposed.autonomy_grants) ? proposed.autonomy_grants : [];
  const grants = grantsRaw
    .map((entry) => {
      const g = (entry ?? {}) as Record<string, unknown>;
      if (typeof g.target !== 'string' || !knownIds.has(g.target)) return null;
      if (g.capability !== 'composition' && g.capability !== 'content') return null;
      if (!levels.includes(g.level as AutonomyLevel)) return null;
      /**
       * A grant may never be attached to a non-FREE entry.
       *
       * Autonomy is checked again at launch, so this is defence in depth — but a
       * draft that shows AUTO_LIVE on a FROZEN button would be a lie on screen even
       * if the gate later refused it, and the operator is approving what they see.
       */
      const entryTier = registry.find((r) => r.semantic_id === g.target)?.tier;
      if (g.level === 'AUTO_LIVE' && entryTier !== 'FREE') return null;
      const capability: 'composition' | 'content' = g.capability;
      return { target: g.target, capability, level: g.level as AutonomyLevel };
    })
    .filter((g): g is NonNullable<typeof g> => g !== null)
    .slice(0, 20);

  const horizon =
    typeof proposed.horizon_days === 'number' && Number.isFinite(proposed.horizon_days)
      ? Math.min(HORIZON_DAYS_MAX, Math.max(1, Math.round(proposed.horizon_days)))
      : baseline.horizon_days;

  const stringList = (value: unknown, max: number): string[] =>
    Array.isArray(value)
      ? value.filter((v): v is string => typeof v === 'string').map((v) => v.slice(0, 200)).slice(0, max)
      : [];

  return {
    goal_metric: { name: goalName, surface_id: goalSurface, direction: goal.direction === 'decrease' ? 'decrease' : 'increase' },
    // Never zero guardrails: fall back to the inferred one.
    guardrail_metrics: guardrails.length > 0 ? guardrails : baseline.guardrail_metrics,
    registry_overrides: overrides.length > 0 ? overrides : baseline.registry_overrides,
    brand_constraints: {
      tokens:
        brand.tokens && typeof brand.tokens === 'object'
          ? Object.fromEntries(
              Object.entries(brand.tokens as Record<string, unknown>)
                .filter(([, v]) => typeof v === 'string')
                .map(([k, v]) => [k, v as string]),
            )
          : baseline.brand_constraints.tokens,
      tone: typeof brand.tone === 'string' ? brand.tone.slice(0, 200) : baseline.brand_constraints.tone,
      forbidden_claims:
        stringList(brand.forbidden_claims, 20).length > 0
          ? stringList(brand.forbidden_claims, 20).map((c) => c.slice(0, 120))
          : baseline.brand_constraints.forbidden_claims,
    },
    autonomy_level: levels.includes(proposed.autonomy_level as AutonomyLevel)
      ? (proposed.autonomy_level as AutonomyLevel)
      : baseline.autonomy_level,
    autonomy_grants: grants,
    horizon_days: horizon,
    inferred_fields: stringList(proposed.inferred_fields, 12),
    confirmed_fields: stringList(proposed.confirmed_fields, 12),
    // The cap is enforced here too, not just requested in the prompt.
    open_questions: stringList(proposed.open_questions, 3),
  };
}

/**
 * Compile a draft into a persisted contract.
 *
 * Validated through `GrowthContract` rather than trusted: the draft came from a
 * model, and this is the last point before every downstream job starts reading it.
 */
export async function commitContract(input: {
  tenantId: string;
  draft: ContractDraft;
}): Promise<GrowthContract> {
  const contract = GrowthContract.parse({
    contract_id: crypto.randomUUID(),
    tenant_id: input.tenantId,
    goal_metric: input.draft.goal_metric,
    guardrail_metrics: input.draft.guardrail_metrics,
    registry_overrides: input.draft.registry_overrides,
    brand_constraints: input.draft.brand_constraints,
    autonomy_level: input.draft.autonomy_level,
    autonomy_grants: input.draft.autonomy_grants,
    horizon_days: input.draft.horizon_days,
    created_at: new Date().toISOString(),
  });

  const store = getStore();
  await store.saveContract(contract);

  /**
   * Registry overrides are applied on commit, not merely recorded.
   *
   * A contract that says `checkout.cta.complete_purchase` is FROZEN while the
   * registry still says FREE would be a contract nobody enforces. The registry is
   * what the validation chain actually consults.
   */
  if (contract.registry_overrides.length > 0) {
    const registry = await store.registryFor(input.tenantId);
    const updated = contract.registry_overrides
      .map((override) => {
        const existing = registry.find((entry) => entry.semantic_id === override.semantic_id);
        if (!existing) return null;
        return { ...existing, tier: override.tier, source: 'override' as const };
      })
      .filter((entry): entry is NonNullable<typeof entry> => entry !== null);
    if (updated.length > 0) await store.upsertRegistryEntries(input.tenantId, updated);
  }

  return contract;
}

export const ONBOARDING_SYSTEM_PROMPT = SYSTEM_PROMPT;
