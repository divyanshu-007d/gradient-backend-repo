import { getStore } from '@gradient/db';
import { type CompositionConstraint, type RegistryEntry, inferTier } from '@gradient/schema';

/**
 * Demo tenant, registry, and composition constraints.
 *
 * Pre-wired so the safety story is visible on screen before anything is
 * generated: `checkout.cta.complete_purchase` is FROZEN, `pdp.cta.add_to_cart`
 * is FREE, and the checkout carries relational constraints that no manifest can
 * satisfy its way around.
 */

export const DEMO_TENANT_ID = '7f9c2b1e-4d3a-4c8f-9a2b-1e4d3a4c8f9a';
export const DEMO_CONTRACT_ID = '3b8e5a17-6c92-4f4d-8e71-2a5c9d0b6f38';
export const DEMO_KEY = process.env.NEXT_PUBLIC_GRADIENT_KEY ?? 'pk_lumen_demo';

/** Lumen PDP in declared order. Position 7 is what produces the planted leak. */
export const LUMEN_PDP_REGIONS = [
  'pdp.gallery',
  'pdp.title',
  'pdp.price',
  'pdp.description',
  'pdp.specs',
  'pdp.reviews',
  'pdp.cta.add_to_cart',
] as const;

export const LUMEN_CART_REGIONS = ['cart.items', 'cart.summary', 'cart.cta.begin_checkout'] as const;

export const LUMEN_CHECKOUT_REGIONS = [
  'checkout.contact',
  'checkout.shipping',
  'checkout.payment',
  'checkout.summary',
  'checkout.total',
  'checkout.cta.complete_purchase',
] as const;

export const SURFACE_TYPES: Record<string, string> = {
  'lumen.pdp': 'product_detail',
  'lumen.cart': 'cart',
  'lumen.checkout': 'checkout',
};

/**
 * Explicit overrides on top of inference. Inference already reaches the right
 * answer for both of these; stating them anyway means the demo's claim is a
 * configured fact rather than a lucky regex.
 */
const OVERRIDES: Array<{ semantic_id: string; surface_id: string; tier: 'FROZEN' | 'PROTECTED' | 'FREE' }> = [
  { semantic_id: 'checkout.cta.complete_purchase', surface_id: 'lumen.checkout', tier: 'FROZEN' },
  { semantic_id: 'pdp.cta.add_to_cart', surface_id: 'lumen.pdp', tier: 'FREE' },
];

const CHECKOUT_CONSTRAINTS: CompositionConstraint[] = [
  // A purchase button must never appear above the order summary or the total.
  // Neither rule is expressible as a tier on either region alone.
  { kind: 'precedes', region_id: 'checkout.summary', before: 'checkout.cta.complete_purchase' },
  { kind: 'precedes', region_id: 'checkout.total', before: 'checkout.cta.complete_purchase' },
  { kind: 'not_hideable', region_id: 'checkout.total' },
  { kind: 'not_hideable', region_id: 'checkout.summary' },
];

function entriesFor(surfaceId: string, regionIds: readonly string[]): RegistryEntry[] {
  return regionIds.map((regionId) => {
    const override = OVERRIDES.find((o) => o.semantic_id === regionId);
    return {
      semantic_id: regionId,
      surface_id: surfaceId,
      tier: override?.tier ?? inferTier(regionId),
      governs: 'both' as const,
      source: override ? ('override' as const) : ('inferred' as const),
    };
  });
}

let done: Promise<void> | null = null;

/** Clear the memoized bootstrap so a reset can rebuild the tenant and registry. */
export function resetBootstrap(): void {
  done = null;
}

export function bootstrap(): Promise<void> {
  done ??= (async () => {
    const store = getStore();

    // RECONCILE, don't just create.
    //
    // Config lives in code and env; the local store is a cache. Creating the
    // tenant only when absent means a stale store silently pins old settings —
    // which is exactly how a leftover rate-limit cap from a test run ends up
    // returning 429 to a demo. Overwrite the config fields on every boot.
    await store.upsertTenant({
      tenant_id: DEMO_TENANT_ID,
      name: 'Lumen',
      publishable_key: DEMO_KEY,
      // Lumen's origin, plus :3000 so the dashboard's own previews resolve.
      origin_allowlist: [
        process.env.LUMEN_ORIGIN ?? 'http://localhost:3001',
        process.env.GRADIENT_API_ORIGIN ?? 'http://localhost:3000',
      ],
      // High enough that the seeder's batched inserts don't trip it. Lower it
      // via env to exercise the limiter.
      rate_limit_per_min: Number(process.env.GRADIENT_RATE_LIMIT_PER_MIN ?? 6000),
    });

    // A default Growth Contract so the pipeline has something to read before the
    // onboarding chat has run. Everything downstream takes a contract_id, so
    // without one there is nothing to diagnose against.
    //
    // The guardrail is the point: goal is add-to-cart on the PDP, counter-metric
    // is checkout completion. Optimising the first by damaging the second is the
    // most obvious way for this system to look successful while doing harm.
    const contract = await store.activeContract(DEMO_TENANT_ID);
    if (!contract) {
      await store.saveContract({
        contract_id: DEMO_CONTRACT_ID,
        tenant_id: DEMO_TENANT_ID,
        goal_metric: { name: 'add_to_cart_rate', surface_id: 'lumen.pdp', direction: 'increase' },
        guardrail_metrics: [
          { name: 'checkout_completion_rate', direction: 'increase', rollback_threshold: 0.03 },
        ],
        registry_overrides: OVERRIDES.map((o) => ({
          semantic_id: o.semantic_id,
          tier: o.tier,
          governs: 'both' as const,
        })),
        brand_constraints: {
          tokens: {
            'brand.primary': 'btn-primary',
            'brand.secondary': 'btn-secondary',
            'brand.field': 'field',
            'brand.section_title': 'section-title',
          },
          tone: 'plain, specific, no hype — Lumen describes what a thing does',
          forbidden_claims: ['best', 'guaranteed', 'limited time only', 'act now'],
        },
        autonomy_level: 'APPROVE_TO_LIVE',
        autonomy_grants: [
          // Copy may iterate unsupervised on a FREE region; layout still needs a
          // human. A bad reorder is visible to every user immediately and the
          // layout lint checks geometry rather than taste.
          { target: 'pdp.cta.add_to_cart', capability: 'content', level: 'AUTO_LIVE' },
          { target: 'pdp.cta.add_to_cart', capability: 'composition', level: 'APPROVE_TO_LIVE' },
        ],
        horizon_days: 14,
        created_at: new Date().toISOString(),
      });
    }

    const registry = await store.registryFor(DEMO_TENANT_ID);
    if (registry.length === 0) {
      await store.upsertRegistryEntries(DEMO_TENANT_ID, [
        ...entriesFor('lumen.pdp', LUMEN_PDP_REGIONS),
        ...entriesFor('lumen.cart', LUMEN_CART_REGIONS),
        ...entriesFor('lumen.checkout', LUMEN_CHECKOUT_REGIONS),
      ]);
      await store.addConstraints(DEMO_TENANT_ID, 'lumen.checkout', CHECKOUT_CONSTRAINTS);
    }
  })();

  return done;
}
