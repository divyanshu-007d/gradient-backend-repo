import { getStore } from '@gradient/db';
import {
  AXIS_CAPABILITY,
  type Candidate,
  type Diagnosis,
  type LedgerCell,
  type LedgerPrior,
  type Pattern,
  type Prediction,
  type SurfaceType,
  UNINFORMATIVE_PRIOR,
  type VariationAxis,
  shrinkToParent,
} from '@gradient/schema';
import { type GbmModel, type TrainingRow, predictGbm, trainGbm, trainingError } from './gbm.js';

/**
 * The Outcome Predictor — ARCHITECTURE § Moat, DECISIONS D-13.
 *
 * Three jobs, and only three:
 *   1. RANK    — cut N generated candidates to top-k, so traffic is never spent
 *                learning what the ledger already knows.
 *   2. SEED    — supply the bandit with informative priors, so a decision needs
 *                less traffic.
 *   3. CALIBRATE — log predicted vs actual for every shipped arm.
 *
 * THE CIRCULARITY TRAP, and how this avoids it.
 *
 * The obvious implementation trains a model on ledger cells with the ledger prior
 * as a feature — which teaches it the identity function and produces a confident,
 * useless number. So the GBM never predicts lift directly. It predicts the
 * RESIDUAL: what the prior gets wrong, from candidate-specific structural
 * features. Final prediction = prior + learned correction.
 *
 * That framing has a consequence worth stating plainly: with no observed outcomes,
 * there is no residual to learn and the predictor is HONESTLY prior-only. It says
 * so in its output (`mode: 'prior_only'`) rather than pretending to a model it
 * does not have.
 */

/** A pattern the ledger has clearly seen lose, with enough evidence to trust. */
export const EVALUATOR_VETO_THRESHOLD = -0.02;
export const EVALUATOR_VETO_MIN_EXPERIMENTS = 5;

/** Below this many observed outcomes the GBM is not trained at all. */
export const MIN_TRAINING_ROWS = 24;

export const FEATURE_NAMES = [
  'prior_mean',
  'prior_sd',
  'prior_n_experiments',
  'prior_shrinkage',
  'is_composition',
  'axis_cta_position',
  'axis_region_order',
  'axis_region_visibility',
  'axis_content',
  'diagnosis_magnitude',
  'diagnosis_detectability',
  'moves_target_toward_top',
  'target_index_delta',
  'hidden_region_count',
  'has_sticky',
  'order_churn',
  'label_length',
  'token_count',
] as const;

export interface PredictorFeatureInput {
  prior: LedgerPrior;
  axis: VariationAxis;
  capability: 'composition' | 'content';
  diagnosisMagnitude: number;
  diagnosisDetectability: number;
  declaredOrder: readonly string[];
  targetNode: string | null;
  manifest: { order: string[]; hidden: string[]; layout: Record<string, { position?: string }> } | null;
  contentLabel: string | null;
  styleTokenCount: number;
}

export function featurize(input: PredictorFeatureInput): number[] {
  const declaredIndex = input.targetNode ? input.declaredOrder.indexOf(input.targetNode) : -1;
  const newIndex = input.targetNode && input.manifest ? input.manifest.order.indexOf(input.targetNode) : -1;

  // Positive when the change moves the suspected node closer to the top, which for
  // a reach failure is the mechanism that would actually fix it.
  const indexDelta = declaredIndex >= 0 && newIndex >= 0 ? declaredIndex - newIndex : 0;

  let churn = 0;
  if (input.manifest) {
    input.declaredOrder.forEach((regionId, declared) => {
      const now = input.manifest!.order.indexOf(regionId);
      if (now !== declared) churn += 1;
    });
  }

  const hasSticky = input.manifest
    ? Object.values(input.manifest.layout).some((l) => (l.position ?? 'inline') !== 'inline')
    : false;

  return [
    input.prior.mean,
    input.prior.sd,
    Math.min(input.prior.n_experiments, 50),
    input.prior.shrinkage,
    input.capability === 'composition' ? 1 : 0,
    input.axis === 'cta_position' ? 1 : 0,
    input.axis === 'region_order' ? 1 : 0,
    input.axis === 'region_visibility' ? 1 : 0,
    AXIS_CAPABILITY[input.axis] === 'content' ? 1 : 0,
    input.diagnosisMagnitude,
    input.diagnosisDetectability,
    indexDelta > 0 ? 1 : 0,
    indexDelta,
    input.manifest ? input.manifest.hidden.length : 0,
    hasSticky ? 1 : 0,
    churn,
    input.contentLabel ? input.contentLabel.length : 0,
    input.styleTokenCount,
  ];
}

// ── priors ───────────────────────────────────────────────────────────────────

export function priorFor(
  ledger: readonly LedgerCell[],
  key: { surface_type: SurfaceType; cluster_archetype: string; variation_axis: VariationAxis; pattern: Pattern },
): { prior: LedgerPrior; cell: LedgerCell | null } {
  const cell =
    ledger.find(
      (c) =>
        c.surface_type === key.surface_type &&
        c.cluster_archetype === key.cluster_archetype &&
        c.variation_axis === key.variation_axis &&
        c.pattern === key.pattern,
    ) ?? null;

  // Parent = same axis and surface type, any archetype. Hierarchical shrinkage
  // lets a thin cell borrow strength, and `heterogeneity` decides how much.
  const parentPool = ledger.filter(
    (c) => c.surface_type === key.surface_type && c.variation_axis === key.variation_axis,
  );
  const parent =
    parentPool.length > 0
      ? {
          mean: parentPool.reduce((s, c) => s + c.posterior_mean, 0) / parentPool.length,
          sd: parentPool.reduce((s, c) => s + c.posterior_sd, 0) / parentPool.length,
          n_experiments: parentPool.reduce((s, c) => s + c.n_experiments, 0),
          heterogeneity: parentPool.reduce((s, c) => s + c.heterogeneity, 0) / parentPool.length,
        }
      : null;

  return { prior: cell || parent ? shrinkToParent(cell, parent) : UNINFORMATIVE_PRIOR, cell };
}

// ── training ─────────────────────────────────────────────────────────────────

export interface TrainedPredictor {
  model: GbmModel | null;
  mode: 'prior_only' | 'gbm';
  trainingRows: number;
  meanAbsoluteError: number;
  featureImportance: Array<{ feature: string; gain: number }>;
}

/**
 * Train on OBSERVED outcomes only.
 *
 * `predictions` rows carry the features that were used at scoring time and, once
 * an experiment resolves, the observed lift. The target is the RESIDUAL against
 * the prior that was recorded then — so the model learns what the ledger missed,
 * not the ledger itself.
 */
export function trainFromObservations(
  observations: ReadonlyArray<{ features: number[]; observedLift: number; priorMean: number; weight?: number }>,
): TrainedPredictor {
  if (observations.length < MIN_TRAINING_ROWS) {
    return {
      model: null,
      mode: 'prior_only',
      trainingRows: observations.length,
      meanAbsoluteError: 0,
      featureImportance: [],
    };
  }

  const rows: TrainingRow[] = observations.map((o) => ({
    features: o.features,
    target: o.observedLift - o.priorMean,
    ...(o.weight !== undefined ? { weight: o.weight } : {}),
  }));

  const model = trainGbm(rows);
  const importance = model.featureImportance
    .map((gain, index) => ({ feature: FEATURE_NAMES[index] ?? `f${index}`, gain: Number(gain.toFixed(6)) }))
    .filter((entry) => entry.gain > 0)
    .sort((a, b) => b.gain - a.gain)
    .slice(0, 8);

  return {
    model,
    mode: 'gbm',
    trainingRows: rows.length,
    meanAbsoluteError: Number(trainingError(model, rows).toFixed(5)),
    featureImportance: importance,
  };
}

// ── scoring ──────────────────────────────────────────────────────────────────

export interface ScoredCandidate {
  candidate: Candidate;
  features: number[];
  prior: LedgerPrior;
  predicted: number;
  low: number;
  high: number;
  /** Set when the evaluator vetoed it despite the chain passing. */
  veto: { reason: string; cell: LedgerCell } | null;
  rank: number | null;
}

export interface RankResult {
  scored: ScoredCandidate[];
  topK: ScoredCandidate[];
  vetoed: ScoredCandidate[];
  predictor: TrainedPredictor;
  /** How many were cut purely by ranking rather than rejected. */
  cutByRanking: number;
}

const Z_80 = 1.2816; // 80% interval. Deliberately not 95%: we act on these.

export async function rankCandidates(input: {
  tenantId: string;
  diagnosis: Diagnosis;
  candidates: readonly Candidate[];
  topK?: number;
}): Promise<RankResult> {
  const store = getStore();
  const topK = input.topK ?? 3;

  const [ledger, regions, predictionsHistory] = await Promise.all([
    store.ledgerCells(),
    store.regionsFor(input.tenantId, input.diagnosis.surface_id),
    store.predictionsFor(input.tenantId),
  ]);

  const declaredOrder = [...regions].sort((a, b) => a.declared_index - b.declared_index).map((r) => r.region_id);

  const surfaceType: SurfaceType =
    input.diagnosis.surface_id === 'lumen.checkout'
      ? 'checkout'
      : input.diagnosis.surface_id === 'lumen.cart'
        ? 'cart'
        : 'product_detail';

  // Train on resolved predictions. Empty on a cold start, which is reported.
  const observations = predictionsHistory.flatMap((p) =>
    p.observed_lift === null || p.features.length === 0
      ? []
      : [
          {
            features: p.features,
            observedLift: p.observed_lift,
            priorMean: p.prior_mean ?? 0,
            weight: Math.max(1, p.prior_n),
          },
        ],
  );
  const predictor = trainFromObservations(observations);

  const scored: ScoredCandidate[] = [];

  for (const candidate of input.candidates) {
    // Only candidates that survived the validation chain are worth scoring.
    if (candidate.status !== 'valid') continue;

    const { prior, cell } = priorFor(ledger, {
      surface_type: surfaceType,
      cluster_archetype: input.diagnosis.archetype ?? 'quick_browser',
      variation_axis: candidate.variation_axis,
      pattern: candidate.pattern,
    });

    const features = featurize({
      prior,
      axis: candidate.variation_axis,
      capability: candidate.kind,
      diagnosisMagnitude: input.diagnosis.magnitude,
      diagnosisDetectability: input.diagnosis.detectability,
      declaredOrder,
      targetNode: input.diagnosis.suspected_node,
      manifest: candidate.manifest
        ? {
            order: candidate.manifest.order,
            hidden: candidate.manifest.hidden,
            layout: candidate.manifest.layout as Record<string, { position?: string }>,
          }
        : null,
      contentLabel: candidate.tree
        ? ((candidate.tree.root.props as { label?: string }).label ?? null)
        : null,
      styleTokenCount: candidate.tree ? candidate.tree.root.style_tokens.length : 0,
    });

    const correction = predictor.model ? predictGbm(predictor.model, features) : 0;
    const predicted = prior.mean + correction;

    // Interval width combines what the prior does not know with what the model
    // does not know. A thin prior and an untrained model produce a wide band, and
    // that is the correct signal to a bandit.
    const modelSd = predictor.model?.residualSd ?? 0;
    const sd = Math.sqrt(prior.sd ** 2 + modelSd ** 2);

    /**
     * The EVALUATOR VETO.
     *
     * This candidate is schema-valid, registry-legal, constraint-clean and
     * brand-safe — the whole validation chain passed it. It is refused because the
     * ledger has already watched this pattern lose in this exact cell, with enough
     * experiments behind it to believe. No syntactic check can catch that; only an
     * outcome corpus can.
     */
    const veto =
      cell &&
      cell.posterior_mean <= EVALUATOR_VETO_THRESHOLD &&
      cell.n_experiments >= EVALUATOR_VETO_MIN_EXPERIMENTS
        ? {
            reason:
              `the ledger has seen "${cell.pattern}" lose ${(Math.abs(cell.posterior_mean) * 100).toFixed(1)}% ` +
              `on ${cell.surface_type} × ${cell.cluster_archetype} across ${cell.n_experiments} experiments`,
            cell,
          }
        : null;

    scored.push({
      candidate,
      features,
      prior,
      predicted: Number(predicted.toFixed(4)),
      low: Number((predicted - Z_80 * sd).toFixed(4)),
      high: Number((predicted + Z_80 * sd).toFixed(4)),
      veto,
      rank: null,
    });
  }

  const vetoed = scored.filter((s) => s.veto !== null);
  const eligible = scored.filter((s) => s.veto === null).sort((a, b) => b.predicted - a.predicted);
  eligible.forEach((entry, index) => {
    entry.rank = index + 1;
  });

  const selected = eligible.slice(0, topK);

  // Record predictions for every SELECTED candidate. That is what makes the
  // calibration curve possible later — an unrecorded prediction cannot be checked.
  const now = new Date().toISOString();
  const rows: Prediction[] = selected.map((entry) => ({
    prediction_id: crypto.randomUUID(),
    candidate_id: entry.candidate.candidate_id,
    predicted_lift: entry.predicted,
    predicted_low: entry.low,
    predicted_high: entry.high,
    prior_mean: entry.prior.mean,
    prior_n: entry.prior.n_experiments,
    // Features travel with the row so the model can be retrained against exactly
    // what was scored.
    features: entry.features,
    observed_lift: null,
    observed_at: null,
    // A real prediction on a real candidate. Only the training corpus writes
    // 'simulated', and the calibration report keeps the two apart.
    source: 'observed',
    created_at: now,
  }));
  if (rows.length > 0) await store.savePredictions(input.tenantId, rows);

  return {
    scored,
    topK: selected,
    vetoed,
    predictor,
    cutByRanking: Math.max(0, eligible.length - selected.length),
  };
}

// ── calibration ──────────────────────────────────────────────────────────────

export interface CalibrationPoint {
  predicted: number;
  observed: number;
  candidate_id: string;
}

export interface CalibrationCurve {
  points: CalibrationPoint[];
  /** Bucketed, so the curve is readable rather than a scatter. */
  buckets: Array<{ predicted_mid: number; mean_predicted: number; mean_observed: number; n: number }>;
  meanAbsoluteError: number;
  /** >1 means the predictor is optimistic; <1 means conservative. */
  optimismRatio: number;
  n: number;
}

export async function calibrationCurve(tenantId: string): Promise<CalibrationCurve> {
  const predictions = await getStore().predictionsFor(tenantId);
  const resolved = predictions.filter((p) => p.observed_lift !== null);

  const points: CalibrationPoint[] = resolved.map((p) => ({
    predicted: p.predicted_lift,
    observed: p.observed_lift!,
    candidate_id: p.candidate_id,
  }));

  const width = 0.05;
  const grouped = new Map<number, CalibrationPoint[]>();
  for (const point of points) {
    const bucket = Math.round(point.predicted / width) * width;
    const list = grouped.get(bucket);
    if (list) list.push(point);
    else grouped.set(bucket, [point]);
  }

  const buckets = [...grouped.entries()]
    .map(([mid, list]) => ({
      predicted_mid: Number(mid.toFixed(3)),
      mean_predicted: Number((list.reduce((s, p) => s + p.predicted, 0) / list.length).toFixed(4)),
      mean_observed: Number((list.reduce((s, p) => s + p.observed, 0) / list.length).toFixed(4)),
      n: list.length,
    }))
    .sort((a, b) => a.predicted_mid - b.predicted_mid);

  const mae =
    points.length === 0
      ? 0
      : points.reduce((s, p) => s + Math.abs(p.predicted - p.observed), 0) / points.length;

  const totalPredicted = points.reduce((s, p) => s + p.predicted, 0);
  const totalObserved = points.reduce((s, p) => s + p.observed, 0);

  return {
    points,
    buckets,
    meanAbsoluteError: Number(mae.toFixed(5)),
    optimismRatio: totalObserved === 0 ? 0 : Number((totalPredicted / totalObserved).toFixed(3)),
    n: points.length,
  };
}
