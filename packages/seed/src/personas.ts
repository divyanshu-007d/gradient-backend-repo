import type { ClusterArchetype, DeviceClass, ReferralClass } from '@gradient/schema';

/**
 * The three Lumen personas.
 *
 * Engineered so k-means genuinely separates them: SEPARABLE IN FEATURE SPACE,
 * OVERLAPPING IN OUTCOME. If the clusters were separable by conversion rate
 * alone the clustering would be a tautology — it would be rediscovering the
 * metric we already sorted on. Here device, referral, session duration, product
 * views, and sort usage do the separating, and the outcome differences fall out
 * of behaviour rather than being encoded directly.
 */

export interface Persona {
  archetype: ClusterArchetype;
  label: string;
  sessions: number;
  /** Overall add-to-cart rate across ALL sessions of this persona. */
  addToCartRate: number;
  /** Fraction of this persona's sessions that are mobile. */
  mobileShare: number;
  referrals: ReferralClass[];
  /** Real session span. Event timestamps are rescaled onto this range. */
  durationRangeS: [number, number];
  productViewsRange: [number, number];
  usesSort: boolean;
  /** Of the sessions that DO reach the CTA, how many are mobile-fold-limited. */
  reachRate: { mobile: number; desktop: number };
  signature: string[];
}

export const PERSONAS: Persona[] = [
  {
    archetype: 'quick_browser',
    label: 'Quick Browsers',
    sessions: 4120,
    addToCartRate: 0.062,
    // Entirely mobile. This is the persona the planted leak lands on.
    mobileShare: 1,
    referrals: ['social', 'social', 'social', 'paid', 'search'],
    durationRangeS: [8, 45],
    productViewsRange: [1, 1],
    usesSort: false,
    // 18.7% of these sessions ever scroll far enough to see the CTA. That is the
    // leak, and it is concentrated here on purpose — the pooled view partly masks
    // it, so the cluster view is what makes it obvious.
    reachRate: { mobile: 0.187, desktop: 0.9 },
    signature: ['mobile', 'session < 45s', 'single product view', 'social referral'],
  },
  {
    archetype: 'comparison_shopper',
    label: 'Comparison Shoppers',
    sessions: 2840,
    addToCartRate: 0.141,
    mobileShare: 0,
    referrals: ['search', 'search', 'paid', 'other'],
    durationRangeS: [245, 780],
    productViewsRange: [3, 6],
    usesSort: true,
    reachRate: { mobile: 0.6, desktop: 0.93 },
    signature: ['desktop', '3+ product views', 'price-sort used', 'session > 4min'],
  },
  {
    archetype: 'ready_buyer',
    label: 'Ready Buyers',
    sessions: 1610,
    addToCartRate: 0.314,
    mobileShare: 0.4,
    referrals: ['direct', 'direct', 'email', 'email'],
    durationRangeS: [30, 180],
    productViewsRange: [1, 2],
    usesSort: false,
    // They arrive intending to buy and scroll straight to the button.
    reachRate: { mobile: 0.95, desktop: 0.98 },
    signature: ['direct/email referral', 'adds within 60s', '1–2 product views'],
  },
];

export const TOTAL_SESSIONS = PERSONAS.reduce((sum, p) => sum + p.sessions, 0); // 8570

/**
 * Lumen PDP geometry, mirroring apps/lumen/lib/catalog.ts.
 *
 * A region is "reached" when the session's deepest scroll position passes its
 * offset. The CTA at 1240px on an 844px viewport is why reach and conversion are
 * different questions on mobile.
 */
export const PDP_REGION_OFFSETS_MOBILE: Array<{ region: string; offset: number }> = [
  { region: 'pdp.gallery', offset: 85 },
  { region: 'pdp.title', offset: 475 },
  { region: 'pdp.price', offset: 565 },
  { region: 'pdp.description', offset: 625 },
  { region: 'pdp.specs', offset: 840 },
  { region: 'pdp.reviews', offset: 1080 },
  { region: 'pdp.cta.add_to_cart', offset: 1240 },
];

export const PDP_REGION_OFFSETS_DESKTOP: Array<{ region: string; offset: number }> = [
  { region: 'pdp.gallery', offset: 85 },
  { region: 'pdp.title', offset: 505 },
  { region: 'pdp.price', offset: 595 },
  { region: 'pdp.description', offset: 655 },
  { region: 'pdp.specs', offset: 900 },
  { region: 'pdp.reviews', offset: 1140 },
  { region: 'pdp.cta.add_to_cart', offset: 1311 },
];

export const VIEWPORT_HEIGHT: Record<DeviceClass, number> = {
  mobile: 844,
  tablet: 1112,
  desktop: 900,
};

export const PDP_DOC_HEIGHT: Record<DeviceClass, number> = {
  mobile: 1341,
  tablet: 1400,
  desktop: 1412,
};

/** Of sessions that add to cart, how many go on to check out and to purchase. */
export const FUNNEL = {
  addToBeginCheckout: 0.62,
  beginCheckoutToPurchase: 0.58,
} as const;

export const PRODUCT_PRICES_CENTS = [18900, 32900];
