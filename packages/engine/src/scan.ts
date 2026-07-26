import { getStore } from '@gradient/db';
import {
  BASIS_DETECTABILITY,
  type Confidence,
  type InferenceBasis,
  type OpportunityEstimate,
  PATTERN_AXIS,
  type Pattern,
  type ScanInference,
  ScanInferenceEnvelope,
  type ScanReport,
  type SuspectedLeak,
  type SurfaceType,
  scanPriority,
  shrinkToParent,
} from '@gradient/schema';
import { type CrawlResult, crawlSite } from './crawl.js';
import { getProvider } from './llm/index.js';

/**
 * Path A inference — ARCHITECTURE § Path A.
 *
 * The crawl produced structure. This turns structure into a growth model: what the
 * business is, what its funnel looks like, who it is for, and where it leaks.
 *
 * THE DIVISION OF LABOUR IS THE WHOLE DESIGN
 *
 * The model is asked only for things that require reading a page like a person:
 * business model, value proposition, funnel names, audiences, and which structural
 * facts amount to a problem. It is NOT asked for numbers. Every quantity —
 * opportunity size, its interval, the ranking — is computed here from measured
 * geometry blended with ledger priors, using the same `estimateOpportunity` shape
 * the instrumented path uses.
 *
 * That split exists because a model asked "how much would this lift conversion?"
 * will always answer, fluently, with a number it cannot possibly know. Asking it
 * instead to say *what is wrong* and computing the magnitude ourselves keeps the
 * fluent part where fluency helps and the arithmetic where arithmetic belongs.
 */

const SYSTEM_PROMPT = `You are a growth engineer reading a website you have never seen, from crawled structure alone.

Return JSON of exactly this shape and nothing else:

{
  "business_model": "one sentence: how this site makes money",
  "value_proposition": "one sentence, in the site's own terms",
  "funnel": [
    { "name": "Landing", "surface_id": "<a surface_id from context, or null>", "observed": true, "note": null }
  ],
  "ideal_customers": [
    { "label": "short name", "evidence": "what on the page suggests this audience", "likely_drop": "<funnel step name or null>" }
  ],
  "leaks": [
    {
      "surface_id": "<a surface_id from context>",
      "capability": "composition",
      "title": "short, specific",
      "evidence": "what was actually observed, written for a person: quote numbers with units like \\"1261px on an 844px viewport\\" — never echo context field names such as primary_cta_top_px",
      "basis": "structural_heuristic",
      "confidence": "medium",
      "estimated_relative_lift": 0.15,
      "assumptions": ["what has to be true for that estimate to hold"]
    }
  ]
}

Hard requirements:
- NO top-level keys other than those four.
- "surface_id" values MUST be copied verbatim from context.pages[].surface_id. Never invent one.
- "capability" is "composition" (move/hide/reorder something) or "content" (change what it says).
- "basis" is ONE OF: "observed_dom", "structural_heuristic", "ledger_prior", "model_inference".
  Use "observed_dom" or "structural_heuristic" ONLY when context gives you the measurement
  that supports it — a fold position, a document height, a missing element. Use
  "model_inference" when you are reading copy or intent. Do not inflate this field:
  it drives how much the estimate is trusted and how it is ranked.
- "confidence" is ONE OF: "low", "medium", "high". One anonymous visit with no
  conversion data rarely justifies "high".
- "estimated_relative_lift" is a RELATIVE change, e.g. 0.15 for +15%. Be conservative.
  It is treated as a hypothesis and widened into an interval, never shown as a promise.
- Mark a funnel step "observed": false when you are inferring it exists but it was not
  crawled — anything behind a login always falls in this category.
- Prefer few specific leaks over many vague ones. Every leak must name something concrete.
- Write every string for a prospective customer reading a report about their own site.
  Quote measurements with units. Do not mention JSON field names, context keys, or
  the crawl's internal vocabulary — "the Add to cart button renders 1261px down a
  844px screen" is right; "primary_cta_top_px is 1261" is not.`;

/** Recoverability by capability, mirroring the instrumented estimator's logic. */
const RECOVERABLE: Record<'composition' | 'content', number> = {
  // A reach problem is the most recoverable kind: the element works, it is simply
  // not seen. Rewriting what something says is a smaller, less certain lever.
  composition: 0.5,
  content: 0.28,
};

/**
 * Turn the model's hypothesis into an interval, using ledger priors where they exist.
 *
 * Same three-part structure as the instrumented path: a structural component, a
 * blend toward any prior with weight proportional to its evidence, and a width
 * floor so a narrow confident-looking band is never manufactured from one visit.
 */
function scanOpportunity(input: {
  modelLift: number;
  capability: 'composition' | 'content';
  basis: InferenceBasis;
  confidence: Confidence;
  priorMean: number | null;
  priorSd: number;
  priorN: number;
  modelAssumptions: readonly string[];
  geometry: { ctaTop: number; viewportHeight: number } | null;
}): OpportunityEstimate {
  const assumptions: string[] = [...input.modelAssumptions];

  if (input.geometry) {
    const folds = input.geometry.ctaTop / input.geometry.viewportHeight;
    assumptions.push(
      `primary action renders at ${input.geometry.ctaTop}px, ${folds.toFixed(1)} viewport heights down on a ${input.geometry.viewportHeight}px screen`,
    );
  }

  // Discount the model's own number by how well-grounded its basis is. A claim
  // read off measured geometry keeps most of its magnitude; a claim from reading
  // copy keeps a third of it.
  const grounding = BASIS_DETECTABILITY[input.basis];
  const structural = Math.max(0, input.modelLift) * RECOVERABLE[input.capability] * grounding;
  assumptions.push(
    `discounted a model estimate of ${(input.modelLift * 100).toFixed(0)}% by recoverability for a ${input.capability} change and by the strength of a "${input.basis}" basis`,
  );

  let point = structural;
  let basis: OpportunityEstimate['basis'] = 'structural_heuristic';

  if (input.priorMean !== null && input.priorN > 0) {
    // Capped at 0.4 rather than the instrumented path's 0.6: this prior is pooled
    // across archetypes and across other sites, so it should inform the estimate
    // without dominating a measurement taken from this page.
    const weight = Math.min(0.4, input.priorN / (input.priorN + 12));
    point = structural * (1 - weight) + input.priorMean * weight;
    basis = 'blended';
    assumptions.push(
      `blended ${Math.round(weight * 100)}% toward a ledger prior of ${(input.priorMean * 100).toFixed(1)}% pooled from ${input.priorN} experiments on comparable surfaces elsewhere`,
    );
  } else {
    assumptions.push('no ledger prior for this surface type and pattern — estimate is structural only, and correspondingly wide');
  }

  /**
   * Cold-scan intervals are wider than instrumented ones, deliberately.
   *
   * The instrumented estimator floors width at 35% of the point estimate because it
   * has a measured funnel behind it. Here there is no funnel, no baseline and no
   * segment behaviour, so the floor is 60% and low confidence widens it further.
   * A scan number that looked as tight as a measured one would be the single most
   * misleading thing this product could render.
   */
  const confidencePenalty = input.confidence === 'high' ? 1 : input.confidence === 'medium' ? 1.25 : 1.6;
  const width = Math.max(0.6 * Math.abs(point) * confidencePenalty, input.priorSd, 0.05);

  return {
    point: Number(point.toFixed(4)),
    low: Number(Math.max(0, point - width).toFixed(4)),
    high: Number((point + width).toFixed(4)),
    basis,
    assumptions: assumptions.slice(0, 8),
  };
}

/**
 * Which ledger pattern a leak most plausibly maps to.
 *
 * Needed because the ledger is keyed by pattern, so borrowing a prior requires
 * guessing the pattern from the leak's shape. A wrong guess costs a weak prior,
 * not a wrong number, because the blend weight is driven by the prior's own
 * evidence count.
 */
function patternFor(capability: 'composition' | 'content', title: string, evidence: string): Pattern {
  const text = `${title} ${evidence}`.toLowerCase();
  if (capability === 'composition') {
    if (/sticky|pin|float|fixed/.test(text)) return 'sticky_mobile_cta';
    if (/fold|above|scroll|reach|position|order/.test(text)) return 'cta_above_fold';
    if (/review|testimonial|defer|below/.test(text)) return 'defer_reviews';
    if (/spec|collapse|accordion|hide/.test(text)) return 'collapse_specs';
    return 'cta_above_fold';
  }
  if (/trust|badge|secure|guarantee|return|shipping/.test(text)) return 'inline_trust_badges';
  if (/price|cost|per |unit|instal/.test(text)) return 'unit_price_framing';
  if (/urgen|scarcit|stock|hurry|limited/.test(text)) return 'urgency_copy';
  return 'benefit_led_copy';
}

export interface ScanInput {
  url: string;
  maxPages?: number;
  fresh?: boolean;
}

export async function scanUrl(input: ScanInput): Promise<ScanReport> {
  const started = Date.now();

  const crawl = await crawlSite({
    url: input.url,
    ...(input.maxPages !== undefined ? { maxPages: input.maxPages } : {}),
    ...(input.fresh ? { fresh: true } : {}),
  });

  const ledger = await getStore().ledgerCells();

  /**
   * The machine-readable context.
   *
   * Measurements are handed over explicitly — fold positions, document heights,
   * region headings — so the model reasons about facts rather than guessing at
   * them, and so its `basis` claim can be checked against what it was actually
   * given. The fixture backend reads the same block, which means an offline run
   * exercises the real inputs rather than a canned blob.
   */
  const context = {
    entry_url: input.url,
    origin: crawl.origin,
    pages: crawl.evidence.map((page) => ({
      surface_id: page.surface_id,
      url: page.url,
      title: page.title,
      description: page.description,
      surface_type: page.surface_type,
      region_count: page.regions.length,
      regions: page.regions.slice(0, 14).map((region) => ({
        heading: region.heading,
        cta_text: region.cta_text,
        top_px: region.top,
        height_px: region.height,
      })),
      fold: page.fold.map((f) => ({
        viewport: f.viewport,
        viewport_height_px: f.viewport_height,
        primary_cta: f.cta_label,
        primary_cta_top_px: f.cta_top,
        primary_cta_below_fold: f.cta_below_fold,
        /** False means the CTA was a best-guess, not an intent match. Say so. */
        primary_cta_confident: f.cta_matched_intent,
        regions_below_fold: f.below_fold.length,
      })),
      signals: page.signals,
    })),
    /** What the ledger already knows, so a leak can borrow real evidence. */
    ledger_surface_types: [...new Set(ledger.map((cell) => cell.surface_type))],
  };

  const provider = getProvider();
  const result = await provider.complete<Record<string, unknown>>({
    task: `scan:${crawl.origin}:${crawl.pages.length}`,
    schema: ScanInferenceEnvelope,
    repairOnSchemaFailure: true,
    temperature: 0,
    maxTokens: 4000,
    messages: [
      { role: 'system', content: SYSTEM_PROMPT },
      {
        role: 'user',
        content: [
          `Site: ${input.url}`,
          `Pages crawled: ${crawl.pages.map((p) => `${p.path} (${p.surface_type})`).join(', ')}`,
          '',
          `<context>${JSON.stringify(context, null, 2)}</context>`,
        ].join('\n'),
      },
    ],
  });

  const inference = coerceInference(result.value, crawl);

  // Every quantity is computed here, never taken from the model.
  const leaks: SuspectedLeak[] = inference.leaks.map((leak) => {
    const page = crawl.evidence.find((e) => e.surface_id === leak.surface_id) ?? crawl.evidence[0]!;
    const surfaceType: SurfaceType = page.surface_type;
    const pattern = patternFor(leak.capability, leak.title, leak.evidence);

    // Borrow a prior from the ledger for this surface type and pattern, pooled
    // across archetypes — a cold scan has no segments to key on.
    const pool = ledger.filter(
      (cell) => cell.surface_type === surfaceType && cell.pattern === pattern,
    );
    const parent =
      pool.length > 0
        ? {
            mean: pool.reduce((s, c) => s + c.posterior_mean, 0) / pool.length,
            sd: pool.reduce((s, c) => s + c.posterior_sd, 0) / pool.length,
            n_experiments: pool.reduce((s, c) => s + c.n_experiments, 0),
            heterogeneity: pool.reduce((s, c) => s + c.heterogeneity, 0) / pool.length,
          }
        : null;
    /**
     * A cold scan has no own ledger cell, so the evidence weight is the PARENT's.
     *
     * `shrinkToParent(null, parent)` correctly reports `n_experiments: 0` — that
     * field counts *own* evidence, and a site we have never run an experiment on
     * has none. Passing that straight through meant the blend never fired and every
     * scan estimate was structural-only, silently discarding the one piece of real
     * evidence a cold scan can legitimately borrow.
     *
     * So the weight comes from the pooled parent count, and it is capped harder
     * than the instrumented path's: these priors are pooled across archetypes and
     * across other tenants' sites, which is weaker evidence than a cell measured on
     * this surface.
     */
    const prior = parent ? shrinkToParent(null, parent) : null;
    const borrowedN = parent ? Math.min(parent.n_experiments, 40) : 0;

    const mobileFold = page.fold.find((f) => f.viewport === 'mobile');
    const geometry =
      mobileFold && mobileFold.cta_top !== null
        ? { ctaTop: mobileFold.cta_top, viewportHeight: mobileFold.viewport_height }
        : null;

    const opportunity = scanOpportunity({
      modelLift: leak.estimated_relative_lift,
      capability: leak.capability,
      basis: leak.basis,
      confidence: leak.confidence,
      priorMean: prior ? prior.mean : null,
      priorSd: prior ? prior.sd : 0,
      priorN: borrowedN,
      modelAssumptions: leak.assumptions,
      geometry: leak.capability === 'composition' ? geometry : null,
    });

    return {
      leak_id: crypto.randomUUID(),
      surface_id: leak.surface_id,
      capability: leak.capability,
      title: leak.title,
      evidence: leak.evidence,
      basis: leak.basis,
      confidence: leak.confidence,
      opportunity,
      priority: scanPriority({ basis: leak.basis, confidence: leak.confidence, opportunity }),
    };
  });

  leaks.sort((a, b) => b.priority - a.priority);

  const report: ScanReport = {
    scan_id: crypto.randomUUID(),
    url: input.url,
    origin: crawl.origin,
    pages: crawl.pages,
    business_model: inference.business_model,
    value_proposition: inference.value_proposition,
    funnel: inference.funnel,
    ideal_customers: inference.ideal_customers,
    leaks,
    authenticated_gap: authenticatedGap(crawl),
    provider: result.provider,
    cached: crawl.cached && result.cached,
    crawled: crawl.crawled,
    ms: Date.now() - started,
    created_at: new Date().toISOString(),
  };

  // Persisted so a report has a shareable URL and survives a restart. Not
  // tenant-scoped: this happens before anyone is a customer.
  await getStore().saveScan(report);
  return report;
}

/**
 * State the login-wall gap from what the crawl actually saw.
 *
 * Assembled from evidence rather than boilerplate, because a generic sentence gets
 * skimmed past while a specific one ("checkout was linked but never crawled") is
 * the thing a buyer needs to hear before believing any funnel number.
 */
function authenticatedGap(crawl: CrawlResult): string {
  const parts: string[] = [];
  const sawPassword = crawl.evidence.some((e) => e.signals.has_password_field);
  const linkedCheckout = crawl.evidence.some((e) => e.signals.has_checkout_link);
  const crawledCheckout = crawl.evidence.some((e) => e.surface_type === 'checkout');

  parts.push(
    'This scan is one anonymous visit with no analytics access, so every number here is a structural estimate rather than a measurement.',
  );
  if (sawPassword) parts.push('A login form was found, and nothing behind it was crawled.');
  if (linkedCheckout && !crawledCheckout) {
    parts.push('Checkout was linked from the pages crawled but never reached, so the payment step is unseen.');
  } else if (!crawledCheckout) {
    parts.push('No checkout page was reached, so the final purchase step is unseen.');
  }
  parts.push('Installing the SDK replaces all of this with measured behaviour.');
  return parts.join(' ').slice(0, 400);
}

/**
 * Coerce a permissive envelope into a usable inference.
 *
 * Same reasoning as generation's per-candidate schema stage: a real model gets most
 * of a large object right and one field wrong, and discarding the whole scan for
 * that is the wrong trade. Anything unusable is dropped and the rest is kept, with
 * a floor so a report is never empty. Invented `surface_id`s are remapped onto a
 * real crawled page rather than silently rendering a broken link.
 */
function coerceInference(raw: unknown, crawl: CrawlResult): ScanInference {
  const value = (raw ?? {}) as Record<string, unknown>;
  const knownSurfaces = new Set(crawl.evidence.map((e) => e.surface_id));
  const fallbackSurface = crawl.evidence[0]!.surface_id;

  const text = (input: unknown, fallback: string, max = 300): string => {
    const s = typeof input === 'string' ? input.trim() : '';
    return (s || fallback).slice(0, max);
  };

  const funnelRaw = Array.isArray(value.funnel) ? value.funnel : [];
  const funnel = funnelRaw
    .map((step) => {
      const s = (step ?? {}) as Record<string, unknown>;
      const name = text(s.name, '', 80);
      if (!name) return null;
      const surfaceId = typeof s.surface_id === 'string' && knownSurfaces.has(s.surface_id) ? s.surface_id : null;
      return {
        name,
        surface_id: surfaceId,
        observed: s.observed === true,
        note: typeof s.note === 'string' ? s.note.slice(0, 240) : null,
      };
    })
    .filter((s): s is NonNullable<typeof s> => s !== null)
    .slice(0, 10);

  const icpRaw = Array.isArray(value.ideal_customers) ? value.ideal_customers : [];
  const ideal_customers = icpRaw
    .map((icp) => {
      const c = (icp ?? {}) as Record<string, unknown>;
      const label = text(c.label, '', 60);
      const evidence = text(c.evidence, '', 300);
      if (!label || !evidence) return null;
      return {
        label,
        evidence,
        likely_drop: typeof c.likely_drop === 'string' ? c.likely_drop.slice(0, 120) : null,
      };
    })
    .filter((c): c is NonNullable<typeof c> => c !== null)
    .slice(0, 4);

  const basisValues: InferenceBasis[] = ['observed_dom', 'structural_heuristic', 'ledger_prior', 'model_inference'];
  const confidenceValues: Confidence[] = ['low', 'medium', 'high'];

  const leaksRaw = Array.isArray(value.leaks) ? value.leaks : [];
  const leaks = leaksRaw
    .map((leak) => {
      const l = (leak ?? {}) as Record<string, unknown>;
      const title = text(l.title, '', 120);
      const evidence = text(l.evidence, '', 400);
      if (!title || !evidence) return null;
      const capability: 'composition' | 'content' = l.capability === 'content' ? 'content' : 'composition';
      const basis = basisValues.includes(l.basis as InferenceBasis)
        ? (l.basis as InferenceBasis)
        : // An unrecognised basis is treated as the WEAKEST one, never the strongest.
          // Guessing upward here would inflate both the estimate and the ranking.
          'model_inference';
      const confidence = confidenceValues.includes(l.confidence as Confidence)
        ? (l.confidence as Confidence)
        : 'low';
      const lift = typeof l.estimated_relative_lift === 'number' ? l.estimated_relative_lift : 0.08;
      return {
        surface_id:
          typeof l.surface_id === 'string' && knownSurfaces.has(l.surface_id) ? l.surface_id : fallbackSurface,
        capability,
        title,
        evidence,
        basis,
        confidence,
        estimated_relative_lift: Math.max(-1, Math.min(3, lift)),
        assumptions: Array.isArray(l.assumptions)
          ? l.assumptions.filter((a): a is string => typeof a === 'string').map((a) => a.slice(0, 200)).slice(0, 6)
          : [],
      };
    })
    .filter((l): l is NonNullable<typeof l> => l !== null)
    .slice(0, 8);

  return {
    business_model: text(value.business_model, 'Could not determine the business model from the crawled pages.', 240),
    value_proposition: text(value.value_proposition, 'No clear value proposition was stated on the crawled pages.', 300),
    funnel:
      funnel.length > 0
        ? funnel
        : crawl.evidence.map((e) => ({
            name: e.surface_type.replace(/_/g, ' '),
            surface_id: e.surface_id,
            observed: true,
            note: null,
          })),
    ideal_customers:
      ideal_customers.length > 0
        ? ideal_customers
        : [
            {
              label: 'Unclassified visitor',
              evidence: 'The crawl did not surface enough audience signal to segment visitors.',
              likely_drop: null,
            },
          ],
    leaks,
  };
}

/** Exposed for the fixture backend and for tests. */
export { patternFor, scanOpportunity };
export const SCAN_SYSTEM_PROMPT = SYSTEM_PROMPT;
export const SCAN_PATTERN_AXIS = PATTERN_AXIS;
