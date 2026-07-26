import { z } from 'zod';
import { OpportunityEstimate } from './diagnosis.js';
import { Capability, Iso, SurfaceType, Viewport } from './primitives.js';

/**
 * Path A: the cold-URL scan — ARCHITECTURE § Path A.
 *
 * No install, no instrumentation, no consent beyond a public URL. Crawl it,
 * screenshot it, derive component trees from the DOM, and let a model infer the
 * business model, the funnel, who it is for, and where it leaks.
 *
 * THE HONESTY PROBLEM THIS SCHEMA SOLVES
 *
 * Everything here is inference from one anonymous visit. There is no event stream,
 * no conversion data, no segment behaviour — so every quantitative claim is a
 * structural guess, and the schema refuses to let it be stated as anything else:
 *
 *  - `confidence` is required on every leak, and `basis` says what produced it.
 *  - `OpportunityEstimate` is an interval with listed assumptions, the same type
 *    the instrumented path uses, so a scan number and a measured number are
 *    visibly different things rather than two figures in the same font.
 *  - `authenticated_gap` is required, not optional. A crawler cannot log in, so
 *    checkout and account funnels are unseen — the single most important thing to
 *    say out loud about a cold scan, and a nullable field would let a UI forget it.
 */

/** How a claim was arrived at. Never omitted, so nothing reads as measured. */
export const InferenceBasis = z.enum([
  /** Read directly off the crawled DOM — element exists, geometry measured. */
  'observed_dom',
  /** Geometry plus a rule, e.g. "CTA below the fold on mobile". */
  'structural_heuristic',
  /** The Pattern Ledger has priors for this surface type and pattern. */
  'ledger_prior',
  /** The model's reading of copy and layout. The weakest basis; labelled as such. */
  'model_inference',
]);
export type InferenceBasis = z.infer<typeof InferenceBasis>;

export const Confidence = z.enum(['low', 'medium', 'high']);
export type Confidence = z.infer<typeof Confidence>;

/** One crawled page. */
export const CrawledPage = z
  .object({
    url: z.string().url(),
    /** Path only, for display — the full URL is above. */
    path: z.string().max(400),
    title: z.string().max(300),
    /** Our guess at what kind of surface this is, in ledger vocabulary. */
    surface_type: SurfaceType,
    surface_id: z.string().max(120),
    status: z.number().int(),
    /** The fold: relative paths under .cache/screenshots, one per viewport. */
    screenshots: z.record(Viewport, z.string()).default({}),
    /**
     * The whole document, one per viewport.
     *
     * Separate from `screenshots` rather than replacing it because the two are
     * evidence for different claims — the fold shot is what a visitor saw before
     * scrolling, the full shot is the argument for anything said about the rest of
     * the page.
     */
    screenshots_full: z.record(Viewport, z.string()).default({}),
    /** Full document height per viewport, so "below the fold" is arithmetic. */
    document_height: z.record(Viewport, z.number()).default({}),
    /** Region count from the DOM-derived tree. */
    region_count: z.number().int().nonnegative(),
    crawl_ms: z.number().nonnegative(),
    /**
     * How much of the page the tree actually covers.
     *
     * A depth-first walk under a node cap drops the BOTTOM of the document, which
     * is where below-fold findings live — and a truncated tree looks exactly like a
     * shorter page. Recording `deepest_node_px` against `document_px` makes the
     * difference between "nothing down there" and "we stopped looking" checkable,
     * and lets the UI say which one it is.
     */
    capture: z
      .object({
        nodes: z.number().int().nonnegative(),
        truncated: z.boolean(),
        deepest_node_px: z.number().nonnegative(),
        document_px: z.number().nonnegative(),
        /** `loaded/total` images after the scroll pass, or null if it did not run. */
        images_loaded: z.string().max(40).nullable().default(null),
        /**
         * Whether the page came to rest before it was measured.
         *
         * False means a smooth-scroll or transform-based scroller was still
         * animating, so positions in this page's tree may be offset. Recorded
         * because the failure is otherwise silent — the numbers are simply wrong.
         */
        scroll_settled: z.boolean().nullable().default(null),
      })
      .strict()
      .nullable()
      .default(null),
  })
  .strict();
export type CrawledPage = z.infer<typeof CrawledPage>;

/** A step the model believes exists in this site's funnel. */
export const FunnelStep = z
  .object({
    name: z.string().min(1).max(80),
    /** The crawled page this step maps to, when one was found. */
    surface_id: z.string().max(120).nullable(),
    /** Present in the crawl, or inferred to exist but never seen. */
    observed: z.boolean(),
    note: z.string().max(240).nullable().default(null),
  })
  .strict();
export type FunnelStep = z.infer<typeof FunnelStep>;

export const IdealCustomer = z
  .object({
    label: z.string().min(1).max(60),
    /** What on the page suggests this audience. Evidence, not assertion. */
    evidence: z.string().min(1).max(300),
    /** Which funnel step this audience is most likely to fall out of. */
    likely_drop: z.string().max(120).nullable().default(null),
  })
  .strict();
export type IdealCustomer = z.infer<typeof IdealCustomer>;

/**
 * A suspected leak, from structure rather than from behaviour.
 *
 * Deliberately the same vocabulary as an instrumented `Diagnosis` — `capability`,
 * `mechanism`-shaped reasoning, an `OpportunityEstimate` — so the cold path and
 * the instrumented path are comparable, and so a scan leak can be handed straight
 * to generation once a surface is adopted.
 */
export const SuspectedLeak = z
  .object({
    leak_id: z.string().uuid(),
    surface_id: z.string().max(120),
    /** Which capability could fix it: move something, or change what it says. */
    capability: Capability,
    title: z.string().min(1).max(120),
    /** What was actually seen. Quotes geometry where geometry is the evidence. */
    evidence: z.string().min(1).max(400),
    basis: InferenceBasis,
    confidence: Confidence,
    /** Always an interval, always with assumptions listed. */
    opportunity: OpportunityEstimate,
    /** Ranked by detectability × impact, as in the instrumented path. */
    priority: z.number(),
  })
  .strict();
export type SuspectedLeak = z.infer<typeof SuspectedLeak>;

/** What the model is asked to produce. Ids and geometry are added server-side. */
export const ScanInference = z
  .object({
    business_model: z.string().min(1).max(240),
    value_proposition: z.string().min(1).max(300),
    funnel: z.array(FunnelStep).min(1).max(10),
    ideal_customers: z.array(IdealCustomer).min(1).max(4),
    leaks: z
      .array(
        SuspectedLeak.omit({ leak_id: true, opportunity: true, priority: true }).extend({
          /** The model proposes a magnitude; the server turns it into an interval. */
          estimated_relative_lift: z.number().min(-1).max(3),
          assumptions: z.array(z.string().max(200)).max(6).default([]),
        }),
      )
      .min(1)
      .max(8),
  })
  .strict();
export type ScanInference = z.infer<typeof ScanInference>;

/** The permissive envelope, for the same reason generation has one. */
export const ScanInferenceEnvelope = z
  .object({
    business_model: z.unknown(),
    funnel: z.array(z.unknown()).optional(),
    leaks: z.array(z.unknown()).optional(),
  })
  .passthrough();

export const ScanReport = z
  .object({
    scan_id: z.string().uuid(),
    url: z.string().url(),
    /** Hostname, for display and for the crawl cache key. */
    origin: z.string().max(200),
    pages: z.array(CrawledPage).min(1),
    business_model: z.string().max(240),
    value_proposition: z.string().max(300),
    funnel: z.array(FunnelStep),
    ideal_customers: z.array(IdealCustomer),
    leaks: z.array(SuspectedLeak),
    /**
     * Required. A crawler cannot authenticate, so every logged-in surface is
     * unseen and any funnel claim past the login wall is inference. Making this a
     * required string means the UI cannot render a report without it.
     */
    authenticated_gap: z.string().min(1).max(400),
    /** Which provider produced the inference, and whether it came from cache. */
    provider: z.string().max(40),
    cached: z.boolean(),
    /** True when a real browser drove the crawl. False = fixtures or no Chrome. */
    crawled: z.boolean(),
    ms: z.number().nonnegative(),
    created_at: Iso,
  })
  .strict();
export type ScanReport = z.infer<typeof ScanReport>;

/**
 * Rank a scan leak the same way the instrumented path ranks a diagnosis:
 * detectability × impact, not impact alone.
 *
 * A cold scan has no baseline rates, so detectability is approximated from the
 * basis. Structural evidence you can measure off the DOM is worth more than a
 * model's reading of the copy, and that ordering is the whole reason `basis`
 * exists as a required field.
 */
export const BASIS_DETECTABILITY: Record<InferenceBasis, number> = {
  observed_dom: 0.9,
  structural_heuristic: 0.75,
  ledger_prior: 0.6,
  model_inference: 0.35,
};

export const CONFIDENCE_WEIGHT: Record<Confidence, number> = {
  high: 1,
  medium: 0.7,
  low: 0.4,
};

export function scanPriority(input: {
  basis: InferenceBasis;
  confidence: Confidence;
  opportunity: { point: number };
}): number {
  return Number(
    (
      BASIS_DETECTABILITY[input.basis] *
      CONFIDENCE_WEIGHT[input.confidence] *
      Math.max(input.opportunity.point, 0)
    ).toFixed(4),
  );
}
