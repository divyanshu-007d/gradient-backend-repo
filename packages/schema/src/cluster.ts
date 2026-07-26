import { z } from 'zod';
import { ClusterArchetype, DeviceClass, Iso, ReferralClass, SurfaceId } from './primitives.js';

/**
 * Clustering — ARCHITECTURE § Clustering, DECISIONS D-14 through D-18.
 *
 * Segment-level, explicitly not per-user. k=3, fixed and tunable. Definitions
 * recompute nightly; a session's assignment re-evaluates per session. Both
 * cadences matter and they are not the same cadence.
 */

/** Feature vector for k-means. Order is fixed — it is the vector layout. */
export const SESSION_FEATURES = [
  'device_score',
  'referral_intent',
  'duration_s',
  'product_views',
  'used_sort_or_filter',
  'max_scroll_pct',
  'time_to_first_add_s',
] as const;
export type SessionFeatureName = (typeof SESSION_FEATURES)[number];

export const SessionFeatures = z
  .object({
    device_score: z.number(),
    referral_intent: z.number(),
    duration_s: z.number().nonnegative(),
    product_views: z.number().int().nonnegative(),
    used_sort_or_filter: z.number().min(0).max(1),
    max_scroll_pct: z.number().min(0).max(100),
    /** Sentinel for "never added": a large value, not null, so k-means works. */
    time_to_first_add_s: z.number().nonnegative(),
  })
  .strict();
export type SessionFeatures = z.infer<typeof SessionFeatures>;

export const ClusterDefinition = z
  .object({
    cluster_id: z.string().uuid(),
    archetype: ClusterArchetype,
    /** Human-legible. An unnamed cluster is not a finding, it's a number. */
    label: z.string().min(1).max(60),
    /** Rendered in the dashboard beside the label. */
    signature: z.array(z.string().max(120)).min(1),
    centroid: SessionFeatures,
    session_count: z.number().int().nonnegative(),
    computed_at: Iso,
  })
  .strict();
export type ClusterDefinition = z.infer<typeof ClusterDefinition>;

/** Cold-start evidence stage. Proxies first, behaviour later. */
export const EvidenceStage = z.enum(['proxy', 'refined']);
export type EvidenceStage = z.infer<typeof EvidenceStage>;

export const ClusterAssignment = z
  .object({
    session_id: z.string().uuid(),
    archetype: ClusterArchetype,
    stage: EvidenceStage,
    assigned_at: Iso,
  })
  .strict();
export type ClusterAssignment = z.infer<typeof ClusterAssignment>;

/** Interactions before we stop trusting the cheap proxy and refine. */
export const REFINE_AFTER_INTERACTIONS = 5;

const DEVICE_SCORE: Record<z.infer<typeof DeviceClass>, number> = {
  mobile: 0,
  tablet: 0.5,
  desktop: 1,
};

/** Referral classes ordered by purchase intent, which is what they proxy for. */
const REFERRAL_INTENT: Record<z.infer<typeof ReferralClass>, number> = {
  social: 0,
  search: 0.4,
  paid: 0.4,
  other: 0.5,
  direct: 0.9,
  email: 1,
};

/**
 * Cold start from cheap proxies — device, referral, landing page — because the
 * decision has to be made on the first render. Waiting for behaviour means the
 * first pageview gets no treatment, and for a Quick Browser whose entire
 * session is under 45 seconds that is the whole session.
 */
export function coldStartArchetype(input: {
  device: z.infer<typeof DeviceClass>;
  referral: z.infer<typeof ReferralClass>;
  landing_surface: z.infer<typeof SurfaceId>;
}): z.infer<typeof ClusterArchetype> {
  const intent = REFERRAL_INTENT[input.referral];
  if (intent >= 0.9) return 'ready_buyer';
  if (input.device === 'mobile' && intent <= 0.4) return 'quick_browser';
  if (input.device === 'desktop') return 'comparison_shopper';
  return 'quick_browser';
}

export function featureVector(f: SessionFeatures): number[] {
  return SESSION_FEATURES.map((name) => f[name]);
}

export function deviceScore(d: z.infer<typeof DeviceClass>): number {
  return DEVICE_SCORE[d];
}

export function referralIntent(r: z.infer<typeof ReferralClass>): number {
  return REFERRAL_INTENT[r];
}
