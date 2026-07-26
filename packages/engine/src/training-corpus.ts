import { getStore } from '@gradient/db';
import {
  type ClusterArchetype,
  type LedgerCell,
  PATTERN_AXIS,
  type Pattern,
  type Prediction,
  type SurfaceType,
} from '@gradient/schema';
import { featurize, priorFor } from './predictor.js';

/**
 * A SIMULATED outcome corpus, so the Outcome Predictor can be trained and its
 * calibration curve shown before any real experiment has resolved.
 *
 * Why this is defensible rather than a fudge, and what it does and does not prove:
 *
 *  - Every row is stamped `source: 'simulated'` in the schema, and the calibration
 *    endpoint reports the split. A curve measured on these rows demonstrates that
 *    the MACHINERY works — features flow, residuals train, predictions are
 *    recorded and compared. It says nothing about real-world accuracy.
 *
 *  - The ground truth deliberately DIFFERS from the ledger prior. If observed lift
 *    were just the prior plus noise there would be no residual to learn and the
 *    GBM would be indistinguishable from prior-only — which would make a passing
 *    test meaningless. Instead the truth includes structural effects the ledger
 *    cannot see: how far the change moves the target toward the top, how much
 *    churn it introduces, how much it hides. That is exactly the gap the residual
 *    model is supposed to close.
 *
 *  - Features come from the real `featurize()`. A corpus built from a hand-written
 *    copy of the feature layout would train a model on inputs the scorer never
 *    produces.
 */

const GROUND_TRUTH_SEED = 987654321;

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * The hidden truth the predictor is meant to discover.
 *
 * Indices match FEATURE_NAMES:
 *   9  diagnosis_magnitude   11 moves_target_toward_top   12 target_index_delta
 *   13 hidden_region_count   14 has_sticky                15 order_churn
 */
function groundTruth(features: readonly number[], priorMean: number, noise: number): number {
  const magnitude = features[9] ?? 0;
  const movesUp = features[11] ?? 0;
  const indexDelta = features[12] ?? 0;
  const hiddenCount = features[13] ?? 0;
  const hasSticky = features[14] ?? 0;
  const churn = features[15] ?? 0;

  // Moving the suspected node up genuinely helps, and helps more when the leak is
  // larger — an interaction a flat prior cannot represent.
  const reachEffect = movesUp * (0.045 * indexDelta) * (0.5 + magnitude);
  const stickyEffect = hasSticky * 0.05;
  // Hiding content and churning the order both cost something.
  const hidingCost = hiddenCount * -0.03;
  const churnCost = churn * -0.008;

  return priorMean + reachEffect + stickyEffect + hidingCost + churnCost + noise;
}

export interface CorpusResult {
  written: number;
  cellsUsed: number;
  /** Mean |observed − prior|. The size of the gap the model has to close. */
  priorOnlyError: number;
}

export async function seedSimulatedOutcomes(input: {
  tenantId: string;
  surfaceId?: string;
  rowsPerCell?: number;
}): Promise<CorpusResult> {
  const store = getStore();
  const surfaceId = input.surfaceId ?? 'lumen.pdp';
  const rowsPerCell = input.rowsPerCell ?? 6;

  const [ledger, regions] = await Promise.all([
    store.ledgerCells(),
    store.regionsFor(input.tenantId, surfaceId),
  ]);
  const declaredOrder = [...regions].sort((a, b) => a.declared_index - b.declared_index).map((r) => r.region_id);
  if (declaredOrder.length === 0) {
    throw new Error(`no declared regions for ${surfaceId}; observe or declare the surface first`);
  }

  const target = declaredOrder.find((id) => id.includes('cta')) ?? declaredOrder[declaredOrder.length - 1]!;
  const surfaceType: SurfaceType = 'product_detail';
  const cells = ledger.filter((cell) => cell.surface_type === surfaceType);

  const next = rng(GROUND_TRUTH_SEED);
  const now = new Date().toISOString();
  const rows: Prediction[] = [];
  let priorErrorSum = 0;

  for (const cell of cells) {
    for (let i = 0; i < rowsPerCell; i++) {
      // A plausible variant of this pattern: move the target up by some amount,
      // maybe hide something, maybe pin it.
      const moveTo = Math.floor(next() * Math.min(4, declaredOrder.length));
      const hideCount = next() < 0.25 ? 1 : 0;
      const sticky = next() < 0.4;

      const rest = declaredOrder.filter((id) => id !== target);
      const hidden = hideCount > 0 ? [rest[rest.length - 1]!] : [];
      const order = [
        ...rest.slice(0, moveTo).filter((id) => !hidden.includes(id)),
        target,
        ...rest.slice(moveTo).filter((id) => !hidden.includes(id)),
      ];

      const { prior } = priorFor(ledger, {
        surface_type: surfaceType,
        cluster_archetype: cell.cluster_archetype as ClusterArchetype,
        variation_axis: PATTERN_AXIS[cell.pattern as Pattern],
        pattern: cell.pattern as Pattern,
      });

      const isComposition = PATTERN_AXIS[cell.pattern as Pattern] !== 'cta_copy';
      const features = featurize({
        prior,
        axis: PATTERN_AXIS[cell.pattern as Pattern],
        capability: isComposition ? 'composition' : 'content',
        diagnosisMagnitude: 0.3 + next() * 0.45,
        diagnosisDetectability: 0.5 + next() * 0.45,
        declaredOrder,
        targetNode: target,
        manifest: isComposition
          ? { order, hidden, layout: sticky ? { [target]: { position: 'sticky_bottom' } } : {} }
          : null,
        contentLabel: isComposition ? null : 'Add to cart — free shipping',
        styleTokenCount: isComposition ? 0 : 1,
      });

      // Gaussian-ish noise from two uniforms. Small relative to the effects, so the
      // signal is learnable but not trivially so.
      const noise = ((next() + next() - 1) / 2) * 0.05;
      const observed = groundTruth(features, prior.mean, noise);
      priorErrorSum += Math.abs(observed - prior.mean);

      rows.push({
        prediction_id: crypto.randomUUID(),
        candidate_id: crypto.randomUUID(),
        predicted_lift: prior.mean,
        predicted_low: prior.mean - prior.sd,
        predicted_high: prior.mean + prior.sd,
        prior_mean: prior.mean,
        prior_n: cell.n_experiments,
        features,
        observed_lift: Number(observed.toFixed(5)),
        observed_at: now,
        source: 'simulated',
        created_at: now,
      });
    }
  }

  await store.savePredictions(input.tenantId, rows);

  return {
    written: rows.length,
    cellsUsed: cells.length,
    priorOnlyError: Number((priorErrorSum / Math.max(rows.length, 1)).toFixed(5)),
  };
}

export function ledgerSummary(ledger: readonly LedgerCell[]): {
  total: number;
  simulated: number;
  observed: number;
  experiments: number;
} {
  return {
    total: ledger.length,
    simulated: ledger.filter((c) => c.source === 'simulated').length,
    observed: ledger.filter((c) => c.source === 'observed').length,
    experiments: ledger.reduce((sum, c) => sum + c.n_experiments, 0),
  };
}
