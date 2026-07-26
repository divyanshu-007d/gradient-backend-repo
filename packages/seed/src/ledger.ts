import {
  type ClusterArchetype,
  type LedgerCell,
  type Pattern,
  PATTERN_AXIS,
  type SurfaceType,
} from '@gradient/schema';
import { createRng } from './rng.js';

/**
 * Seed the Pattern Ledger from a SIMULATED experiment corpus.
 *
 * Why this exists: an empty ledger makes the moat invisible. Prior-seeded ranking
 * and the calibration curve are the closing argument of the demo and neither
 * renders without data.
 *
 * Why every row is labelled `source: 'simulated'`: getting caught presenting
 * simulated learning as real would retroactively discredit every other claim,
 * including the true ones. The label is a schema column rather than a UI note so
 * the distinction survives contact with future code, and the dashboard reads it.
 *
 * Note what a cell cannot contain: there is no tenant_id and no free-text field
 * on `LedgerCell`. Even this operator-level writer cannot put a customer's tree or
 * copy into the ledger, because the schema gives it nowhere to go. That is the
 * cross-tenant pooling boundary being structural rather than a promise.
 */

const API = process.env.GRADIENT_API_ORIGIN ?? 'http://localhost:3000';
const ADMIN_TOKEN = process.env.GRADIENT_ADMIN_TOKEN ?? 'dev-admin-token';
const SEED = Number(process.env.GRADIENT_LEDGER_SEED ?? 314159);

const rng = createRng(SEED);

const SURFACES: SurfaceType[] = ['product_detail', 'cart', 'checkout', 'listing', 'landing'];
const ARCHETYPES: ClusterArchetype[] = ['quick_browser', 'comparison_shopper', 'ready_buyer'];

/**
 * Prior beliefs the corpus encodes, as effect size on the goal metric.
 *
 * These are not arbitrary. Two of them are load-bearing for the demo:
 *
 *  - `sticky_mobile_cta` and `cta_above_fold` win strongly for quick browsers on
 *    product detail. That is what lets the Outcome Predictor rank the right
 *    candidate first for the planted leak, from a prior rather than from traffic.
 *  - `urgency_copy` LOSES for quick browsers. That is the pattern the evaluator
 *    rejects on stage — a candidate the ledger has already seen fail in this cell.
 */
const EFFECTS: Record<Pattern, { base: number; byArchetype: Partial<Record<ClusterArchetype, number>> }> = {
  sticky_mobile_cta: { base: 0.09, byArchetype: { quick_browser: 0.26, ready_buyer: 0.04 } },
  cta_above_fold: { base: 0.11, byArchetype: { quick_browser: 0.22, comparison_shopper: 0.05 } },
  defer_reviews: { base: 0.04, byArchetype: { quick_browser: 0.09, comparison_shopper: -0.06 } },
  collapse_specs: { base: 0.02, byArchetype: { quick_browser: 0.07, comparison_shopper: -0.09 } },
  hide_promo_badge: { base: -0.01, byArchetype: { ready_buyer: 0.03 } },
  urgency_copy: { base: -0.03, byArchetype: { quick_browser: -0.11, ready_buyer: 0.02 } },
  benefit_led_copy: { base: 0.05, byArchetype: { comparison_shopper: 0.09 } },
  inline_trust_badges: { base: 0.06, byArchetype: { comparison_shopper: 0.08, ready_buyer: 0.01 } },
  unit_price_framing: { base: 0.03, byArchetype: { comparison_shopper: 0.11, quick_browser: -0.02 } },
};

/** Composition patterns don't apply to every surface type. Keep it plausible. */
const PATTERN_SURFACES: Partial<Record<Pattern, SurfaceType[]>> = {
  sticky_mobile_cta: ['product_detail', 'cart', 'listing'],
  cta_above_fold: ['product_detail', 'landing', 'listing'],
  defer_reviews: ['product_detail'],
  collapse_specs: ['product_detail'],
  hide_promo_badge: ['product_detail', 'cart', 'checkout'],
  urgency_copy: ['product_detail', 'cart', 'landing'],
  benefit_led_copy: ['product_detail', 'landing'],
  inline_trust_badges: ['product_detail', 'cart', 'checkout'],
  unit_price_framing: ['product_detail', 'listing'],
};

/**
 * Cells the demo narrative depends on. Two winners the predictor must rank first
 * for the planted leak, and one loser the evaluator must reject.
 */
const LOAD_BEARING: Array<{ surface: SurfaceType; archetype: ClusterArchetype; pattern: Pattern }> = [
  { surface: 'product_detail', archetype: 'quick_browser', pattern: 'sticky_mobile_cta' },
  { surface: 'product_detail', archetype: 'quick_browser', pattern: 'cta_above_fold' },
  { surface: 'product_detail', archetype: 'quick_browser', pattern: 'urgency_copy' },
];

function isLoadBearing(surface: SurfaceType, archetype: ClusterArchetype, pattern: Pattern): boolean {
  return LOAD_BEARING.some(
    (cell) => cell.surface === surface && cell.archetype === archetype && cell.pattern === pattern,
  );
}

function buildCorpus(): LedgerCell[] {
  const cells: LedgerCell[] = [];
  const now = new Date().toISOString();

  for (const pattern of Object.keys(EFFECTS) as Pattern[]) {
    const effect = EFFECTS[pattern];
    const surfaces = PATTERN_SURFACES[pattern] ?? SURFACES;

    for (const surfaceType of surfaces) {
      for (const archetype of ARCHETYPES) {
        // Thin cells are the realistic case, and they matter: hierarchical
        // shrinkage only earns its keep when some cells are sparse.
        const nExperiments = rng.int(1, 24);
        const loadBearing = isLoadBearing(surfaceType, archetype, pattern);
        // Some cells are simply unseen — except the ones the demo depends on. A
        // randomly-absent prior would silently change what the evaluator ranks
        // first, which is a beat we say out loud.
        if (!loadBearing && nExperiments <= 2 && rng.next() < 0.35) continue;

        const mean = (effect.byArchetype[archetype] ?? effect.base) + rng.float(-0.02, 0.02);

        // More experiments ⇒ tighter posterior. Floor keeps it honest: no cell
        // ever claims more precision than a couple of dozen experiments support.
        const sd = Math.max(0.018, 0.14 / Math.sqrt(nExperiments));

        // Heterogeneity is the between-tenant spread. High values tell the
        // predictor the pooled prior is weak evidence for any one tenant, which
        // is the entire reason the number is carried.
        const heterogeneity = Math.abs(mean) > 0.15 ? rng.float(0.05, 0.22) : rng.float(0.12, 0.55);

        cells.push({
          surface_type: surfaceType,
          cluster_archetype: archetype,
          variation_axis: PATTERN_AXIS[pattern],
          pattern,
          posterior_mean: Number(mean.toFixed(4)),
          posterior_sd: Number(sd.toFixed(4)),
          n_experiments: nExperiments,
          n_sessions: nExperiments * rng.int(900, 4200),
          heterogeneity: Number(heterogeneity.toFixed(4)),
          source: 'simulated',
          updated_at: now,
        });
      }
    }
  }

  return cells;
}

async function main(): Promise<void> {
  const cells = buildCorpus();

  console.log(`seeding ${cells.length} Pattern Ledger cells (all labelled source="simulated")`);

  const res = await fetch(`${API}/api/admin/ledger`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-gradient-admin-token': ADMIN_TOKEN },
    body: JSON.stringify({ cells }),
  });

  if (!res.ok) {
    console.error(`\n[seed] ledger write returned ${res.status}`);
    console.error((await res.text()).slice(0, 600));
    if (res.status === 401) {
      console.error('\nSet GRADIENT_ADMIN_TOKEN to the same value the dashboard uses.');
    }
    process.exit(1);
  }

  const summary = (await res.json()) as { total: number; simulated: number; observed: number };
  console.log(`\nledger now holds ${summary.total} cells: ${summary.simulated} simulated, ${summary.observed} observed`);

  const totalExperiments = cells.reduce((sum, c) => sum + c.n_experiments, 0);
  console.log(`corpus represents ${totalExperiments} simulated experiments`);

  // Ledger maturation is gated on volume, so say where this corpus sits against
  // the triggers rather than implying it has cleared them.
  console.log('\nagainst the ROADMAP volume triggers:');
  console.log(`  RAG retrieval  (needs ~200 completed experiments): ${totalExperiments >= 200 ? 'reached — but on SIMULATED data, which does not count' : 'not reached'}`);
  console.log(`  distillation   (needs ~2,000):                     not reached`);
  console.log('\nSay "seeded" out loud during the demo. These are priors, not learning.');

  const cell = cells.filter(
    (c) => c.surface_type === 'product_detail' && c.cluster_archetype === 'quick_browser',
  );
  const strong = [...cell].sort((a, b) => b.posterior_mean - a.posterior_mean);

  console.log('\npriors for product_detail × quick_browser (the leak cell):');
  for (const row of strong) {
    console.log(
      `  ${row.pattern.padEnd(20)} ${(row.posterior_mean * 100).toFixed(1).padStart(6)}%  ` +
        `sd ${row.posterior_sd.toFixed(3)}  n=${String(row.n_experiments).padStart(2)}  het ${row.heterogeneity.toFixed(2)}`,
    );
  }

  // Assert the narrative-critical cells exist. A missing prior would silently
  // change what the predictor ranks first, and that is a beat we say out loud.
  const missing = LOAD_BEARING.filter(
    (want) =>
      !cells.some(
        (c) =>
          c.surface_type === want.surface &&
          c.cluster_archetype === want.archetype &&
          c.pattern === want.pattern,
      ),
  );
  if (missing.length > 0) {
    console.error('\n[seed] load-bearing ledger cells missing:', missing.map((m) => m.pattern).join(', '));
    process.exit(1);
  }
  console.log('\nload-bearing cells present: sticky_mobile_cta, cta_above_fold, urgency_copy (the rejection)');
}

void main();
