/**
 * Lumen's catalog. A small DTC lighting store.
 *
 * The region HEIGHTS declared in the PDP are load-bearing for the demo, not
 * decoration: they are what put `pdp.cta.add_to_cart` at 1,240px on a 390×844
 * mobile viewport. See REGION_HEIGHTS_MOBILE below.
 */

export interface Product {
  slug: string;
  name: string;
  tagline: string;
  priceCents: number;
  compareAtCents: number | null;
  swatch: string;
  material: string;
  description: string[];
  specs: Array<{ label: string; value: string }>;
  reviews: Array<{ author: string; stars: number; body: string }>;
}

export const PRODUCTS: Product[] = [
  {
    slug: 'aurora-table-lamp',
    name: 'Aurora Table Lamp',
    tagline: 'Warm, dimmable brass with a linen shade',
    priceCents: 18900,
    compareAtCents: 22900,
    swatch: 'linear-gradient(160deg,#d9b382,#8a5a2b 60%,#4a2f16)',
    material: 'Solid brass, linen',
    description: [
      'A low, generous pool of light. Aurora is machined from solid brass and left unlacquered, so it darkens along the edges you touch most.',
      'The linen shade is sewn on a rolled edge and diffuses without flattening. Stepless dimming runs from a candle-low 40 lumens up to 620.',
      'Assembled in three parts with no visible fasteners. Bulb included and rated for 25,000 hours.',
    ],
    specs: [
      { label: 'Height', value: '46 cm' },
      { label: 'Shade diameter', value: '28 cm' },
      { label: 'Weight', value: '2.4 kg' },
      { label: 'Finish', value: 'Unlacquered brass' },
      { label: 'Dimming', value: 'Stepless, 40–620 lm' },
      { label: 'Cable', value: '2 m braided, cloth' },
      { label: 'Bulb', value: 'E27 LED, included' },
      { label: 'Warranty', value: '5 years' },
    ],
    reviews: [
      { author: 'Priya R.', stars: 5, body: 'The dimming range is the whole point. Genuinely usable at its lowest setting.' },
      { author: 'Tom H.', stars: 4, body: 'Heavier than expected in a good way. Shade seam is visible if you look for it.' },
      { author: 'Mara L.', stars: 5, body: 'Bought a second one. The brass has started to patina exactly as described.' },
    ],
  },
  {
    slug: 'halden-floor-lamp',
    name: 'Halden Floor Lamp',
    tagline: 'A tall, quiet reading light',
    priceCents: 32900,
    compareAtCents: null,
    swatch: 'linear-gradient(160deg,#cdd3cc,#2f6f4f 65%,#1d4230)',
    material: 'Powder-coated steel, oak',
    description: [
      'Halden puts light where a book is and nowhere else. The head tilts through 40 degrees and holds position without a knob.',
      'A weighted oak base keeps the whole thing stable at full reach, which is the failure point on most floor lamps this thin.',
      'Cable exits at the rear of the base so it sits flush to a wall.',
    ],
    specs: [
      { label: 'Height', value: '148 cm' },
      { label: 'Reach', value: '62 cm' },
      { label: 'Weight', value: '6.1 kg' },
      { label: 'Finish', value: 'Matte powder coat' },
      { label: 'Dimming', value: 'Three-step' },
      { label: 'Cable', value: '2.5 m braided' },
      { label: 'Bulb', value: 'E27 LED, included' },
      { label: 'Warranty', value: '5 years' },
    ],
    reviews: [
      { author: 'Nils B.', stars: 5, body: 'Holds its angle. That is rarer than it should be.' },
      { author: 'Ada W.', stars: 4, body: 'Assembly took ten minutes. Base is properly heavy.' },
    ],
  },
];

export function productBySlug(slug: string): Product | undefined {
  return PRODUCTS.find((product) => product.slug === slug);
}

export function formatPrice(cents: number): string {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(cents / 100);
}

/**
 * The planted leak, expressed as geometry.
 *
 * Declared PDP order and the mobile height of each region. These sum to exactly
 * 1,240px before the CTA, on an 844px viewport — so 71% of mobile sessions
 * never scroll far enough to see it. The heights are pinned with min-height
 * utilities in the components rather than left to content, so the diagnosis is
 * reproducible instead of incidental.
 */
export const REGION_HEIGHTS_MOBILE = {
  'pdp.gallery': 390,
  'pdp.title': 90,
  'pdp.price': 60,
  'pdp.description': 215,
  'pdp.specs': 240,
  'pdp.reviews': 160,
} as const;

/** Site header plus the surface's top padding, above the first region. */
export const CHROME_HEIGHT_MOBILE = 85;

/** 85 + 390 + 90 + 60 + 215 + 240 + 160 = 1240 */
export const CTA_OFFSET_MOBILE =
  CHROME_HEIGHT_MOBILE + Object.values(REGION_HEIGHTS_MOBILE).reduce((a, b) => a + b, 0);

export const MOBILE_VIEWPORT_HEIGHT = 844;
