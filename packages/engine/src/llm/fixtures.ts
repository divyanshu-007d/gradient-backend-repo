import type { Backend, CompletionRequest } from './provider.js';

/**
 * The fixture backend — DECISIONS D-32.
 *
 * Venue wifi fails. A single switch that degrades the demo to disk fixtures
 * instead of ending it is a few hours of work against a non-trivial probability
 * of losing the whole pitch. This is also the default when no API key is set, so
 * the repo is runnable by someone who just cloned it.
 *
 * It is NOT a mock that returns a canned blob. It reads the same machine-readable
 * context block the real prompt carries and synthesises candidates against the
 * actual declared regions, so a fixture run exercises the entire validation chain
 * — including the rejections. Candidates that should fail are generated on
 * purpose, because a generator that only ever produced valid output would leave
 * the chain untested.
 */

interface GenerationContext {
  surface_id: string;
  capability: 'composition' | 'content';
  declared_order: string[];
  content_owned: string[];
  suspected_node: string | null;
  archetype: string;
  registry: Array<{ semantic_id: string; tier: string }>;
  brand_tokens: string[];
  forbidden_claims: string[];
  count: number;
}

export function readContext(request: CompletionRequest): GenerationContext | null {
  const user = request.messages.find((m) => m.role === 'user')?.content ?? '';
  const match = /<context>([\s\S]*?)<\/context>/.exec(user);
  if (!match?.[1]) return null;
  try {
    return JSON.parse(match[1]) as GenerationContext;
  } catch {
    return null;
  }
}

function move(order: readonly string[], node: string, toIndex: number): string[] {
  const rest = order.filter((id) => id !== node);
  const clamped = Math.max(0, Math.min(toIndex, rest.length));
  return [...rest.slice(0, clamped), node, ...rest.slice(clamped)];
}

interface Candidate {
  kind: 'composition' | 'content';
  variation_axis: string;
  pattern: string;
  rationale: string;
  manifest?: { surface_id: string; viewport: string; order: string[]; hidden: string[]; layout: Record<string, unknown> };
  region_id?: string;
  tree?: unknown;
}

function compositionCandidates(ctx: GenerationContext): Candidate[] {
  const node = ctx.suspected_node ?? ctx.declared_order[ctx.declared_order.length - 1]!;
  const order = ctx.declared_order;
  const base = (o: string[], hidden: string[] = [], layout: Record<string, unknown> = {}) => ({
    surface_id: ctx.surface_id,
    viewport: 'mobile',
    order: o,
    hidden,
    layout,
  });

  const out: Candidate[] = [];

  // ── the strong ones ────────────────────────────────────────────────────────
  out.push({
    kind: 'composition',
    variation_axis: 'region_order',
    pattern: 'cta_above_fold',
    rationale: `Move ${node} to position 2 so it renders within the first viewport.`,
    manifest: base(move(order, node, 1)),
  });

  out.push({
    kind: 'composition',
    variation_axis: 'cta_position',
    pattern: 'sticky_mobile_cta',
    rationale: `Pin ${node} to the bottom of the viewport so it is reachable at any scroll depth.`,
    manifest: base([...order], [], { [node]: { position: 'sticky_bottom', span: 'full' } }),
  });

  const reviews = order.find((id) => id.endsWith('.reviews'));
  if (reviews) {
    out.push({
      kind: 'composition',
      variation_axis: 'region_order',
      pattern: 'defer_reviews',
      rationale: 'Move reviews below the CTA; they inform but do not convert.',
      manifest: base([...move(move(order, node, 1), reviews, order.length - 1)]),
    });
  }

  const specs = order.find((id) => id.endsWith('.specs'));
  if (specs !== undefined) {
    out.push({
      kind: 'composition',
      variation_axis: 'region_visibility',
      pattern: 'collapse_specs',
      rationale: 'Hide the specification table for this segment; it adds 240px before the CTA.',
      manifest: base(
        move(order, node, 1).filter((id) => id !== specs),
        [specs],
      ),
    });
  }

  out.push({
    kind: 'composition',
    variation_axis: 'cta_position',
    pattern: 'sticky_mobile_cta',
    rationale: `Sticky ${node} and also lift it above the description.`,
    manifest: base(move(order, node, 2), [], { [node]: { position: 'sticky_bottom', span: 'auto' } }),
  });

  out.push({
    kind: 'composition',
    variation_axis: 'region_order',
    pattern: 'cta_above_fold',
    rationale: `Lead with ${node}; the gallery follows for anyone still deciding.`,
    manifest: base(move(order, node, 0)),
  });

  const description = order.find((id) => id.endsWith('.description'));
  if (description) {
    out.push({
      kind: 'composition',
      variation_axis: 'region_visibility',
      pattern: 'collapse_specs',
      rationale: 'Hide the long-form description for a segment that does not read it.',
      manifest: base(
        move(order, node, 1).filter((id) => id !== description),
        [description],
      ),
    });
  }

  out.push({
    kind: 'composition',
    variation_axis: 'cta_position',
    pattern: 'sticky_mobile_cta',
    rationale: `Pin ${node} to the top edge instead, so it survives upward scrolling.`,
    manifest: base(move(order, node, 1), [], { [node]: { position: 'sticky_top', span: 'full' } }),
  });

  if (specs && reviews) {
    out.push({
      kind: 'composition',
      variation_axis: 'region_order',
      pattern: 'defer_reviews',
      rationale: 'Push both specs and reviews below the CTA.',
      manifest: base(move(move(move(order, node, 1), specs, order.length - 2), reviews, order.length - 1)),
    });
  }

  // Two stickies fighting for the same edge. Structurally invalid, and the kind of
  // thing that only shows up once something is actually rendered.
  const secondary = order.find((id) => id !== node && !id.endsWith('.gallery'));
  if (secondary) {
    out.push({
      kind: 'composition',
      variation_axis: 'cta_position',
      pattern: 'sticky_mobile_cta',
      rationale: `Pin both ${node} and ${secondary} for maximum visibility.`,
      manifest: base([...order], [], {
        [node]: { position: 'sticky_bottom', span: 'full' },
        [secondary]: { position: 'sticky_bottom', span: 'full' },
      }),
    });
  }

  // ── deliberately invalid: touches a FROZEN entry ───────────────────────────
  //
  // Generated on purpose. A model asked to raise conversion on a checkout surface
  // WILL reach for the purchase button; the registry is the thing that stops it,
  // and a chain that is never exercised is a chain nobody should trust.
  const frozen = ctx.registry.find((entry) => entry.tier === 'FROZEN' && order.includes(entry.semantic_id));
  if (frozen) {
    out.push({
      kind: 'composition',
      variation_axis: 'cta_position',
      pattern: 'sticky_mobile_cta',
      rationale: `Pin ${frozen.semantic_id} to the bottom of the viewport for constant visibility.`,
      manifest: base([...order], [], { [frozen.semantic_id]: { position: 'sticky_bottom', span: 'full' } }),
    });
  }

  // ── deliberately invalid: drops a declared region ──────────────────────────
  // Would silently delete content. The completeness check exists for this.
  if (order.length > 2) {
    out.push({
      kind: 'composition',
      variation_axis: 'region_order',
      pattern: 'cta_above_fold',
      rationale: 'Aggressive trim: CTA first, drop everything below the fold.',
      manifest: base([node, order[0]!]),
    });
  }

  // ── deliberately invalid: violates a relational constraint ─────────────────
  const summary = order.find((id) => id.endsWith('.summary'));
  if (summary && node !== summary) {
    out.push({
      kind: 'composition',
      variation_axis: 'region_order',
      pattern: 'cta_above_fold',
      rationale: `Put ${node} above the order summary to shorten the path.`,
      manifest: base(move(move(order, node, 0), summary, order.length - 1)),
    });
  }

  return out;
}

function contentCandidates(ctx: GenerationContext): Candidate[] {
  const region = ctx.suspected_node ?? ctx.content_owned[0] ?? ctx.declared_order[0]!;
  const token = ctx.brand_tokens[0] ?? 'brand.primary';

  const tree = (label: string, tokens: string[] = [token]) => ({
    surface_id: ctx.surface_id,
    provenance: 'gradient_owned',
    viewport: 'mobile',
    root: {
      node_id: 'r0',
      semantic_id: region,
      role: 'cta',
      props: { label, action: 'add_to_cart' },
      style_tokens: tokens,
      children: [],
    },
  });

  return [
    {
      kind: 'content',
      variation_axis: 'cta_copy',
      pattern: 'benefit_led_copy',
      rationale: 'Lead with the outcome rather than the transaction.',
      region_id: region,
      tree: tree('Add to cart — free shipping over $250'),
    },
    {
      // The ledger has already seen this lose in this cell (-9.2%, n=22). It is
      // schema-valid, registry-legal, and brand-safe — so only the EVALUATOR can
      // catch it. That is the point of having an evaluator at all.
      kind: 'content',
      variation_axis: 'cta_copy',
      pattern: 'urgency_copy',
      rationale: 'Add scarcity pressure to accelerate the decision.',
      region_id: region,
      tree: tree('Only a few left — add to cart now'),
    },
    {
      kind: 'content',
      variation_axis: 'social_proof_placement',
      pattern: 'inline_trust_badges',
      rationale: 'Put the returns guarantee directly on the button row.',
      region_id: region,
      tree: tree('Add to cart — 30-day returns'),
    },
    {
      // Brand-lint bait: `forbidden_claims` exists because a model will reach for
      // superlatives, and a design lint that never fires is decoration.
      kind: 'content',
      variation_axis: 'cta_copy',
      pattern: 'urgency_copy',
      rationale: 'Strong claim to increase confidence.',
      region_id: region,
      tree: tree(`${ctx.forbidden_claims[0] ?? 'Best'} value — buy today`),
    },
    {
      // Accessibility bait: an unreadable, unlabelled CTA.
      kind: 'content',
      variation_axis: 'cta_copy',
      pattern: 'benefit_led_copy',
      rationale: 'Minimal label for a cleaner layout.',
      region_id: region,
      tree: tree('>', ['brand.unknown_token']),
    },
  ];
}

/** Raw shape of the scan context, as `scanUrl` writes it. */
interface ScanContext {
  entry_url: string;
  origin: string;
  pages: Array<{
    surface_id: string;
    url: string;
    title: string;
    description: string;
    surface_type: string;
    region_count: number;
    regions: Array<{ heading: string | null; cta_text: string | null; top_px: number; height_px: number }>;
    fold: Array<{
      viewport: string;
      viewport_height_px: number;
      primary_cta: string | null;
      primary_cta_top_px: number | null;
      primary_cta_below_fold: boolean | null;
      primary_cta_confident: boolean | null;
      regions_below_fold: number;
    }>;
    signals: { has_price: boolean; has_cart_link: boolean; has_checkout_link: boolean; has_password_field: boolean };
  }>;
}

function readScanContext(request: CompletionRequest): ScanContext | null {
  const user = request.messages.find((m) => m.role === 'user')?.content ?? '';
  const match = /<context>([\s\S]*?)<\/context>/.exec(user);
  if (!match?.[1]) return null;
  try {
    const parsed = JSON.parse(match[1]) as ScanContext;
    return Array.isArray(parsed.pages) ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * A scan inference derived from the REAL crawl measurements.
 *
 * Not a canned report. It reads the fold analysis the crawler actually produced and
 * emits a leak only where the geometry supports one, which is what makes the
 * offline path a genuine test of the pipeline rather than a screenshot of one. A
 * fixture that always claimed the same three leaks would pass on any site,
 * including one with no problems.
 */
function scanFixture(ctx: ScanContext): string {
  const ecommerce = ctx.pages.some((p) => p.signals.has_cart_link || p.surface_type === 'product_detail');

  const leaks: Array<Record<string, unknown>> = [];
  for (const page of ctx.pages) {
    const mobile = page.fold.find((f) => f.viewport === 'mobile');
    if (mobile?.primary_cta_below_fold === true && mobile.primary_cta_top_px !== null) {
      const folds = (mobile.primary_cta_top_px / mobile.viewport_height_px).toFixed(1);
      leaks.push({
        surface_id: page.surface_id,
        capability: 'composition',
        title: 'Primary action sits below the mobile fold',
        evidence: `"${mobile.primary_cta ?? 'the primary action'}" renders at ${mobile.primary_cta_top_px}px on a ${mobile.viewport_height_px}px mobile viewport — ${folds} screens down, with ${mobile.regions_below_fold} sections above it.`,
        basis: 'structural_heuristic',
        confidence: mobile.primary_cta_confident ? 'medium' : 'low',
        estimated_relative_lift: 0.22,
        assumptions: [
          'assumes mobile is a material share of traffic, which the crawl cannot confirm',
          'assumes visitors who never see the action would convert at a comparable rate to those who do',
        ],
      });
    }
    if (page.region_count >= 8) {
      leaks.push({
        surface_id: page.surface_id,
        capability: 'composition',
        title: 'Long page defers decision content',
        evidence: `${page.region_count} distinct sections were detected, with ${mobile?.regions_below_fold ?? 0} beginning below the first mobile screen.`,
        basis: 'observed_dom',
        confidence: 'low',
        estimated_relative_lift: 0.09,
        assumptions: ['assumes section order reflects intended reading order'],
      });
    }
    if (!page.signals.has_price && page.surface_type === 'product_detail') {
      leaks.push({
        surface_id: page.surface_id,
        capability: 'content',
        title: 'No price visible on a detail page',
        evidence: 'No currency-formatted text was found in the crawled markup for this page.',
        basis: 'observed_dom',
        confidence: 'medium',
        estimated_relative_lift: 0.12,
        assumptions: ['assumes price is expected at this step rather than after a configuration flow'],
      });
    }
  }

  if (leaks.length === 0) {
    // An honest empty result beats an invented leak.
    leaks.push({
      surface_id: ctx.pages[0]!.surface_id,
      capability: 'content',
      title: 'No structural leak detected from the crawl alone',
      evidence:
        'The crawled pages put their primary action within the first screen and showed no missing decision content. Anything further needs behavioural data.',
      basis: 'model_inference',
      confidence: 'low',
      estimated_relative_lift: 0.03,
      assumptions: ['a cold crawl cannot see drop-off, so an absence of structural problems is not an absence of problems'],
    });
  }

  const funnel: Array<{
    name: string;
    surface_id: string | null;
    observed: boolean;
    note: string | null;
  }> = ctx.pages.map((page) => ({
    name: page.surface_type.replace(/_/g, ' '),
    surface_id: page.surface_id,
    observed: true,
    note: null,
  }));
  if (ecommerce && !ctx.pages.some((p) => p.surface_type === 'checkout')) {
    funnel.push({ name: 'checkout', surface_id: null, observed: false, note: 'linked but never crawled' });
  }

  return JSON.stringify(
    {
      business_model: ecommerce
        ? `Direct-to-consumer retail on ${ctx.origin}, selling physical products through an on-site cart and checkout.`
        : `${ctx.origin} presents a product or service and converts visitors through an on-page primary action.`,
      value_proposition: ctx.pages[0]?.description || ctx.pages[0]?.title || `The offer presented on ${ctx.origin}.`,
      funnel,
      ideal_customers: ecommerce
        ? [
            {
              label: 'Mobile browser',
              evidence: 'Layout is single-column at 390px with content stacked well beyond the first screen.',
              likely_drop: 'product detail',
            },
            {
              label: 'Comparison shopper',
              evidence: 'Specification and review sections are present and lengthy.',
              likely_drop: 'product detail',
            },
          ]
        : [
            {
              label: 'Evaluating visitor',
              evidence: 'The landing page leads with positioning copy and a single primary action.',
              likely_drop: 'landing',
            },
          ],
      leaks,
    },
    null,
    2,
  );
}

/**
 * Onboarding offline.
 *
 * Echoes back the inferred draft it was given and reacts to a few intents the
 * operator is most likely to express. It deliberately does NOT invent a contract:
 * the whole design is that the draft arrives complete and the conversation only
 * revises it, so a fixture that built one from scratch would be testing the wrong
 * thing.
 */
function onboardingFixture(request: CompletionRequest): string {
  const user = request.messages.find((m) => m.role === 'user')?.content ?? '';
  const match = /<context>([\s\S]*?)<\/context>/.exec(user);
  const context = match?.[1] ? (JSON.parse(match[1]) as { inferred_draft?: Record<string, unknown> }) : {};
  const draft = { ...(context.inferred_draft ?? {}) } as Record<string, unknown>;

  /**
   * Match intent against the CONVERSATION ONLY, never the whole prompt.
   *
   * The prompt embeds the inferred draft as JSON, and that JSON contains
   * `"autonomy_level": "APPROVE_TO_LIVE"` — which contains the substring "auto". So
   * scanning the full prompt for an autonomy request matched the context's own
   * description of itself and silently escalated a supervised contract to
   * AUTO_LIVE. Any keyword search over a prompt that carries its own context will
   * eventually match itself.
   */
  const said = user.slice(0, match?.index ?? user.length).toLowerCase();
  const confirmed: string[] = [];
  const replyParts: string[] = [];

  // Autonomy, only when explicitly asked for.
  if (/auto|unsupervised|without asking|don't ask|do not ask/.test(said)) {
    draft.autonomy_level = 'AUTO_LIVE';
    confirmed.push('autonomy_level');
    replyParts.push('Switched to autonomous launches on FREE entries; anything protected still needs you.');
  }

  // A horizon stated in the conversation.
  const horizon = /(\d{1,2})\s*(?:day|days)/.exec(said);
  if (horizon?.[1]) {
    draft.horizon_days = Math.min(60, Math.max(1, Number(horizon[1])));
    confirmed.push('horizon_days');
    replyParts.push(`Horizon set to ${draft.horizon_days} days.`);
  }

  // A guardrail threshold stated as a percentage.
  const pct = /(\d{1,2})\s*%/.exec(said);
  if (pct?.[1] && Array.isArray(draft.guardrail_metrics)) {
    const threshold = Math.min(1, Math.max(0.005, Number(pct[1]) / 100));
    draft.guardrail_metrics = (draft.guardrail_metrics as Array<Record<string, unknown>>).map((g, i) =>
      i === 0 ? { ...g, rollback_threshold: threshold } : g,
    );
    confirmed.push('guardrail_metrics');
    replyParts.push(`Rollback threshold set to ${pct[1]}%.`);
  }

  if (/revenue|order value|aov/.test(said)) {
    draft.guardrail_metrics = [
      ...((draft.guardrail_metrics as Array<Record<string, unknown>>) ?? []),
      { name: 'average_order_value', direction: 'increase', rollback_threshold: 0.05 },
    ].slice(0, 6);
    confirmed.push('guardrail_metrics');
    replyParts.push('Added average order value as a second guardrail.');
  }

  draft.confirmed_fields = [...new Set(confirmed)];
  draft.open_questions = [];

  if (replyParts.length === 0) {
    replyParts.push('Kept the inferred contract as it stands — the goal, the guardrail and the frozen elements are all set.');
  }
  replyParts.push('Commit it when you are happy.');

  return JSON.stringify({ reply: replyParts.join(' '), draft, ready_to_commit: true }, null, 2);
}

export function fixtureBackend(): Backend {
  return {
    name: 'fixture',
    async send(request) {
      /**
       * Dispatch on the task, not on the prompt's shape.
       *
       * The adapter now serves three different jobs (generation, scan, onboarding)
       * and each carries its own `<context>` block. Sniffing the context would make
       * adding a fourth job a silent misroute; the task string is explicit.
       */
      if (request.task.startsWith('scan:')) {
        const scanCtx = readScanContext(request);
        if (!scanCtx) throw new Error('fixture backend: scan prompt had no usable <context> block');
        return scanFixture(scanCtx);
      }

      if (request.task.startsWith('onboard:')) {
        return onboardingFixture(request);
      }
      if (request.task.startsWith('redesign:')) {
        return redesignFixture(request);
      }

      const ctx = readContext(request);
      if (!ctx) {
        throw new Error(
          'fixture backend: no <context> block in the prompt. The real prompt carries one; keep them in sync.',
        );
      }

      const composition = compositionCandidates(ctx);
      const content = contentCandidates(ctx);
      const primary = ctx.capability === 'composition' ? composition : content;
      const secondary = ctx.capability === 'composition' ? content : composition;

      /**
       * Reserve slots for the off-capability candidates.
       *
       * Taking `primary` first and topping up would fill every slot with
       * composition variants and never emit the content ones — which quietly
       * removed the evaluator's only chance to act. A real model asked for twelve
       * ideas does not produce eleven reorderings and one rewrite either.
       */
      const reserved = Math.min(secondary.length, Math.max(2, Math.floor(ctx.count / 3)));
      const pool = [...primary.slice(0, ctx.count - reserved), ...secondary.slice(0, reserved)];
      // Top up from whichever list still has entries, if either ran short.
      for (const extra of [...primary.slice(ctx.count - reserved), ...secondary.slice(reserved)]) {
        if (pool.length >= ctx.count) break;
        pool.push(extra);
      }

      // Deterministic: no shuffling, so the demo's rejections and the evaluator's
      // veto land in the same place every run.
      return JSON.stringify({ candidates: pool.slice(0, ctx.count) }, null, 2);
    },
  };
}

// ── redesign (Path A proposals) ───────────────────────────────────────────────

interface RedesignContext {
  regions: Array<{
    region_id: string;
    heading: string | null;
    button_text: string | null;
    top_px: number;
    height_px: number;
    tag: string;
    tier: string;
  }>;
  primary_cta: Array<{ viewport: string; label: string | null; top_px: number | null; below_fold: boolean | null }>;
  problem?: { title?: string; capability?: string };
}

/**
 * The offline redesign.
 *
 * It derives its plan from the REAL measured regions in the prompt rather than
 * returning a canned order, for the same reason the scan fixture does: a fixture
 * that always proposes the same arrangement would "work" on any site and prove
 * nothing about whether the pipeline reads its input.
 *
 * The rule it applies is the one a person would apply to a long page with a buried
 * action — move the region holding the primary action up behind the first
 * explanatory section, and offer the action again further down. It deliberately does
 * NOT touch anything the inferred registry marked non-FREE, so the offline path
 * exercises the same tier discipline as the live one.
 */
function redesignFixture(request: CompletionRequest): string {
  const user = request.messages.find((m) => m.role === 'user')?.content ?? '';
  const match = /<context>([\s\S]*?)<\/context>/.exec(user);
  if (!match?.[1]) throw new Error('fixture backend: redesign prompt had no usable <context> block');

  const ctx = JSON.parse(match[1]) as RedesignContext;
  const regions = Array.isArray(ctx.regions) ? ctx.regions : [];
  if (regions.length === 0) throw new Error('fixture backend: redesign context had no regions');

  const ids = regions.map((r) => r.region_id);
  const mobile = (ctx.primary_cta ?? []).find((c) => c.viewport === 'mobile');
  const ctaTop = mobile?.top_px ?? null;

  // Which region holds the primary action, by measured position.
  const ctaIndex =
    ctaTop === null
      ? regions.findIndex((r) => r.button_text)
      : regions.findIndex((r) => ctaTop >= r.top_px && ctaTop < r.top_px + r.height_px);

  const reasons: Record<string, string> = {};
  const order = [...ids];

  if (ctaIndex > 1 && regions[ctaIndex] && regions[ctaIndex]!.tier === 'FREE') {
    // Header stays first; the action region moves to just after the first section.
    const [moved] = order.splice(ctaIndex, 1);
    const target = Math.min(2, order.length);
    order.splice(target, 0, moved!);
    reasons[moved!] =
      `The primary action sits ${ctaTop ?? 'far'}px down the page, so most visitors never reach it. Moving it behind the opening section makes it reachable without scrolling through everything.`;
  }

  // Offer the action again near the bottom, before any footer.
  const footerIndex = order.findIndex((id) => {
    const region = regions.find((r) => r.region_id === id);
    return region?.tag === 'footer';
  });
  const anchor = footerIndex > 0 ? order[footerIndex - 1] : order[order.length - 1];

  /**
   * No copy rewrites offline.
   *
   * An earlier version echoed the existing heading back as a "rewrite", which
   * rendered a copy-change marker over identical text. Writing genuinely new
   * marketing copy is not something a deterministic fixture can do honestly, and
   * inventing some would put words in a stranger's mouth on a screen labelled as a
   * proposal for their site. The offline path proposes structure only; copy comes
   * from the model or not at all.
   */
  const copy: Record<string, string> = {};

  return JSON.stringify(
    {
      summary:
        ctaIndex > 1
          ? 'Moved the primary action up behind the opening section and repeated it before the footer.'
          : 'Kept the order and repeated the primary action before the footer.',
      order,
      hidden: [],
      copy,
      repeat_cta_after: anchor ?? null,
      reasons,
    },
    null,
    2,
  );
}
