import { z } from 'zod';

/**
 * Vocabulary shared across every layer. If a name appears in ARCHITECTURE.md,
 * it is defined here exactly once and imported everywhere else.
 */

export const Viewport = z.enum(['mobile', 'tablet', 'desktop']);
export type Viewport = z.infer<typeof Viewport>;

/** Pixel widths used for server-side rendering and the layout lint. */
export const VIEWPORT_WIDTHS: Record<Viewport, number> = {
  mobile: 390,
  tablet: 834,
  desktop: 1440,
};

/** Heights matter for the demo's planted leak: CTA at 1240px on an 844px viewport. */
export const VIEWPORT_HEIGHTS: Record<Viewport, number> = {
  mobile: 844,
  tablet: 1112,
  desktop: 900,
};

export const DeviceClass = z.enum(['mobile', 'tablet', 'desktop']);
export type DeviceClass = z.infer<typeof DeviceClass>;

export const ReferralClass = z.enum(['direct', 'email', 'social', 'search', 'paid', 'other']);
export type ReferralClass = z.infer<typeof ReferralClass>;

/** Registry tiers. Govern BOTH content and composition — see DECISIONS D-19. */
export const RegistryTier = z.enum(['FROZEN', 'PROTECTED', 'FREE']);
export type RegistryTier = z.infer<typeof RegistryTier>;

/** Which of the two orthogonal capabilities something applies to — DECISIONS D-33. */
export const Capability = z.enum(['composition', 'content']);
export type Capability = z.infer<typeof Capability>;

export const Provenance = z.enum(['dom_derived', 'gradient_owned']);
export type Provenance = z.infer<typeof Provenance>;

/** Surface types are ledger keys, so the set is closed and stable. */
export const SurfaceType = z.enum([
  'product_detail',
  'cart',
  'checkout',
  'listing',
  'landing',
  'other',
]);
export type SurfaceType = z.infer<typeof SurfaceType>;

/**
 * Cluster archetypes are ledger keys. Stable identity across tenants is what
 * makes cross-tenant pooling meaningful, so this set is closed too and k is
 * fixed at 3 (DECISIONS D-15).
 */
export const ClusterArchetype = z.enum(['quick_browser', 'comparison_shopper', 'ready_buyer']);
export type ClusterArchetype = z.infer<typeof ClusterArchetype>;

export const CLUSTER_COUNT = 3;

/** Composition axes move things. Content axes change what things say. */
export const VariationAxis = z.enum([
  // composition
  'region_order',
  'cta_position',
  'region_visibility',
  // content
  'cta_copy',
  'social_proof_placement',
  'price_framing',
]);
export type VariationAxis = z.infer<typeof VariationAxis>;

export const AXIS_CAPABILITY: Record<VariationAxis, Capability> = {
  region_order: 'composition',
  cta_position: 'composition',
  region_visibility: 'composition',
  cta_copy: 'content',
  social_proof_placement: 'content',
  price_framing: 'content',
};

/** Ledger patterns. Open-ended in principle, enumerated here for v1 legibility. */
export const Pattern = z.enum([
  // composition patterns
  'sticky_mobile_cta',
  'cta_above_fold',
  'defer_reviews',
  'collapse_specs',
  'hide_promo_badge',
  // content patterns
  'urgency_copy',
  'benefit_led_copy',
  'inline_trust_badges',
  'unit_price_framing',
]);
export type Pattern = z.infer<typeof Pattern>;

export const PATTERN_AXIS: Record<Pattern, VariationAxis> = {
  sticky_mobile_cta: 'cta_position',
  cta_above_fold: 'region_order',
  defer_reviews: 'region_order',
  collapse_specs: 'region_visibility',
  hide_promo_badge: 'region_visibility',
  urgency_copy: 'cta_copy',
  benefit_led_copy: 'cta_copy',
  inline_trust_badges: 'social_proof_placement',
  unit_price_framing: 'price_framing',
};

/**
 * Character-count buckets for form events. We record completion and a bucket,
 * never a value. There is no code path from the SDK to a form's `value`.
 */
export const CharBucket = z.enum(['0', '1-3', '4-10', '11-30', '31+']);
export type CharBucket = z.infer<typeof CharBucket>;

export function charBucket(length: number): z.infer<typeof CharBucket> {
  if (length <= 0) return '0';
  if (length <= 3) return '1-3';
  if (length <= 10) return '4-10';
  if (length <= 30) return '11-30';
  return '31+';
}

/** Stable ids. Loose enough for hand-written region ids, tight enough to lint. */
export const SemanticId = z
  .string()
  .min(1)
  .max(120)
  .regex(/^[a-z0-9]+(?:[._][a-z0-9]+)*$/, 'lowercase dot/underscore separated, e.g. pdp.cta.add_to_cart');
export type SemanticId = z.infer<typeof SemanticId>;

export const SurfaceId = z
  .string()
  .min(1)
  .max(120)
  .regex(/^[a-z0-9]+(?:[._][a-z0-9]+)*$/, 'lowercase dot separated, e.g. lumen.pdp');
export type SurfaceId = z.infer<typeof SurfaceId>;

export const Iso = z.string().datetime({ offset: true });
