import type { ComponentTree, ObservedBlock, SessionContext, Viewport } from '@gradient/schema';
import { PDP_REGION_OFFSETS_DESKTOP, PDP_REGION_OFFSETS_MOBILE } from './personas.js';

/**
 * Seed Tier 0 observations.
 *
 * Real traffic uploads a `dom_derived` tree on every pageview, and diagnosis
 * depends on it: the observed geometry is what turns "68% never reach the CTA"
 * into "the CTA renders at 1,240px on an 844px viewport". Without an observation,
 * the diagnosis still fires but loses the mechanism — which is the half that makes
 * it a work order rather than a statistic.
 *
 * Offsets mirror the real measured page (verified in Chrome), so seeded geometry
 * and live geometry agree.
 */

const REGION_HEIGHTS: Record<string, number> = {
  'pdp.gallery': 390,
  'pdp.title': 90,
  'pdp.price': 60,
  'pdp.description': 215,
  'pdp.specs': 240,
  'pdp.reviews': 160,
  'pdp.cta.add_to_cart': 101,
};

function blocksFor(viewport: Viewport): ObservedBlock[] {
  const offsets = viewport === 'mobile' ? PDP_REGION_OFFSETS_MOBILE : PDP_REGION_OFFSETS_DESKTOP;
  return offsets.map((entry, index) => ({
    node_id: `b${index}`,
    semantic_id: entry.region,
    index,
    offset_px: entry.offset,
    height_px: REGION_HEIGHTS[entry.region] ?? 100,
  }));
}

function treeFor(viewport: Viewport): ComponentTree {
  const blocks = blocksFor(viewport);
  return {
    tree_id: crypto.randomUUID(),
    surface_id: 'lumen.pdp',
    provenance: 'dom_derived',
    viewport,
    root: {
      node_id: 'n0',
      semantic_id: null,
      role: 'container',
      props: {},
      style_tokens: [],
      children: blocks.map((block, index) => ({
        node_id: `n${index + 1}`,
        semantic_id: block.semantic_id,
        role: block.semantic_id?.includes('cta') ? ('cta' as const) : ('container' as const),
        props: block.semantic_id?.includes('cta') ? { label: 'Add to cart', action: 'add_to_cart' } : {},
        style_tokens: [],
        children: [],
      })),
    },
    observed_order: blocks,
    fingerprint: `lumen-pdp-${viewport}`,
    captured_at: new Date().toISOString(),
  };
}

/**
 * Lumen's declared region sets, mirroring the `GradientSurface` markup.
 *
 * The seeder announces these through the real `/api/resolve` endpoint, exactly as
 * the SDK does on a Tier 1 pageview. Observation alone cannot supply
 * `content_owned` — a DOM walk sees that a region exists but not that the
 * developer handed its interior over — so without this the pipeline would treat
 * every region as composition-only and silently refuse content candidates.
 */
const DECLARED: Array<{ surface_id: string; declared_order: string[]; content_owned: string[] }> = [
  {
    surface_id: 'lumen.pdp',
    declared_order: [
      'pdp.gallery',
      'pdp.title',
      'pdp.price',
      'pdp.description',
      'pdp.specs',
      'pdp.reviews',
      'pdp.cta.add_to_cart',
    ],
    content_owned: ['pdp.cta.add_to_cart'],
  },
  {
    surface_id: 'lumen.cart',
    declared_order: ['cart.items', 'cart.summary', 'cart.cta.begin_checkout'],
    content_owned: [],
  },
  {
    surface_id: 'lumen.checkout',
    declared_order: [
      'checkout.contact',
      'checkout.shipping',
      'checkout.payment',
      'checkout.summary',
      'checkout.total',
      'checkout.cta.complete_purchase',
    ],
    content_owned: [],
  },
];

export async function declareSurfaces(input: {
  api: string;
  key: string;
  session: SessionContext;
}): Promise<number> {
  let sent = 0;
  for (const surface of DECLARED) {
    for (const viewport of ['mobile', 'desktop'] as Viewport[]) {
      const res = await fetch(`${input.api}/api/resolve?key=${encodeURIComponent(input.key)}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          key: input.key,
          session: input.session,
          surface: { ...surface, viewport },
        }),
      });
      if (!res.ok) {
        console.error(`[seed] resolve returned ${res.status}: ${(await res.text()).slice(0, 300)}`);
        process.exit(1);
      }
      sent += 1;
    }
  }
  return sent;
}

export async function seedObservations(input: {
  api: string;
  key: string;
  session: SessionContext;
}): Promise<number> {
  let sent = 0;
  for (const viewport of ['mobile', 'desktop'] as Viewport[]) {
    const res = await fetch(`${input.api}/api/observe?key=${encodeURIComponent(input.key)}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ key: input.key, session: input.session, tree: treeFor(viewport) }),
    });
    if (!res.ok) {
      console.error(`[seed] observe returned ${res.status}: ${(await res.text()).slice(0, 300)}`);
      process.exit(1);
    }
    sent += 1;
  }
  return sent;
}
