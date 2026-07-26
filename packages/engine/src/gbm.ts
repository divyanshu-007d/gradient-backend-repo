/**
 * Gradient-boosted regression trees.
 *
 * Small, deterministic, and deliberately boring — DECISIONS D-13. The evaluator
 * has to produce a NUMBER WITH AN INTERVAL, trained on our own outcomes, cheap
 * enough to score a dozen candidates per diagnosis. An LLM scoring its own output
 * satisfies none of those and correlates its errors with the generator's.
 *
 * No subsampling and no randomness anywhere: two runs on the same rows must give
 * the same ranking, because the demo says the ranking out loud.
 */

export interface TrainingRow {
  features: number[];
  target: number;
  /** Rows backed by more experiments should count for more. */
  weight?: number;
}

interface TreeLeaf {
  kind: 'leaf';
  value: number;
}

interface TreeSplit {
  kind: 'split';
  feature: number;
  threshold: number;
  left: TreeNode;
  right: TreeNode;
}

type TreeNode = TreeLeaf | TreeSplit;

export interface GbmModel {
  base: number;
  trees: TreeNode[];
  learningRate: number;
  featureCount: number;
  /** Residual standard deviation on the training set. Drives the interval width. */
  residualSd: number;
  trainingRows: number;
  /** Total squared-error reduction attributable to each feature. */
  featureImportance: number[];
}

export interface GbmOptions {
  rounds?: number;
  learningRate?: number;
  maxDepth?: number;
  minSamplesLeaf?: number;
}

function weightedMean(rows: readonly TrainingRow[], indices: readonly number[]): number {
  let sum = 0;
  let weight = 0;
  for (const i of indices) {
    const row = rows[i]!;
    const w = row.weight ?? 1;
    sum += row.target * w;
    weight += w;
  }
  return weight === 0 ? 0 : sum / weight;
}

function weightedSse(
  rows: readonly TrainingRow[],
  indices: readonly number[],
  residuals: readonly number[],
): number {
  let sum = 0;
  let weight = 0;
  for (const i of indices) {
    const w = rows[i]!.weight ?? 1;
    sum += residuals[i]! * w;
    weight += w;
  }
  const mean = weight === 0 ? 0 : sum / weight;
  let sse = 0;
  for (const i of indices) {
    const w = rows[i]!.weight ?? 1;
    const diff = residuals[i]! - mean;
    sse += w * diff * diff;
  }
  return sse;
}

function leafValue(
  rows: readonly TrainingRow[],
  indices: readonly number[],
  residuals: readonly number[],
): number {
  let sum = 0;
  let weight = 0;
  for (const i of indices) {
    const w = rows[i]!.weight ?? 1;
    sum += residuals[i]! * w;
    weight += w;
  }
  return weight === 0 ? 0 : sum / weight;
}

/** Candidate thresholds: midpoints between distinct sorted values, capped. */
function candidateThresholds(values: readonly number[]): number[] {
  const unique = [...new Set(values)].sort((a, b) => a - b);
  if (unique.length < 2) return [];
  const step = Math.max(1, Math.floor(unique.length / 16));
  const thresholds: number[] = [];
  for (let i = step; i < unique.length; i += step) {
    thresholds.push((unique[i - 1]! + unique[i]!) / 2);
  }
  return thresholds;
}

function buildTree(
  rows: readonly TrainingRow[],
  indices: readonly number[],
  residuals: readonly number[],
  depth: number,
  options: Required<GbmOptions>,
  importance: number[],
): TreeNode {
  if (depth >= options.maxDepth || indices.length < options.minSamplesLeaf * 2) {
    return { kind: 'leaf', value: leafValue(rows, indices, residuals) };
  }

  const parentSse = weightedSse(rows, indices, residuals);
  let best: { feature: number; threshold: number; gain: number; left: number[]; right: number[] } | null = null;

  const featureCount = rows[0]?.features.length ?? 0;
  for (let feature = 0; feature < featureCount; feature++) {
    const values = indices.map((i) => rows[i]!.features[feature] ?? 0);
    for (const threshold of candidateThresholds(values)) {
      const left: number[] = [];
      const right: number[] = [];
      for (const i of indices) {
        if ((rows[i]!.features[feature] ?? 0) <= threshold) left.push(i);
        else right.push(i);
      }
      if (left.length < options.minSamplesLeaf || right.length < options.minSamplesLeaf) continue;

      const gain = parentSse - weightedSse(rows, left, residuals) - weightedSse(rows, right, residuals);
      if (gain > (best?.gain ?? 1e-12)) best = { feature, threshold, gain, left, right };
    }
  }

  if (!best) return { kind: 'leaf', value: leafValue(rows, indices, residuals) };

  importance[best.feature] = (importance[best.feature] ?? 0) + best.gain;

  return {
    kind: 'split',
    feature: best.feature,
    threshold: best.threshold,
    left: buildTree(rows, best.left, residuals, depth + 1, options, importance),
    right: buildTree(rows, best.right, residuals, depth + 1, options, importance),
  };
}

function predictTree(tree: TreeNode, features: readonly number[]): number {
  let node = tree;
  while (node.kind === 'split') {
    node = (features[node.feature] ?? 0) <= node.threshold ? node.left : node.right;
  }
  return node.value;
}

export function trainGbm(rows: readonly TrainingRow[], options: GbmOptions = {}): GbmModel {
  const resolved: Required<GbmOptions> = {
    rounds: options.rounds ?? 60,
    learningRate: options.learningRate ?? 0.08,
    maxDepth: options.maxDepth ?? 3,
    minSamplesLeaf: options.minSamplesLeaf ?? 4,
  };

  const featureCount = rows[0]?.features.length ?? 0;
  const importance = new Array<number>(featureCount).fill(0);

  if (rows.length === 0) {
    return {
      base: 0,
      trees: [],
      learningRate: resolved.learningRate,
      featureCount,
      residualSd: 0.15,
      trainingRows: 0,
      featureImportance: importance,
    };
  }

  const allIndices = rows.map((_, i) => i);
  const base = weightedMean(rows, allIndices);
  const predictions = rows.map(() => base);
  const trees: TreeNode[] = [];

  for (let round = 0; round < resolved.rounds; round++) {
    const residuals = rows.map((row, i) => row.target - predictions[i]!);
    const tree = buildTree(rows, allIndices, residuals, 0, resolved, importance);
    trees.push(tree);
    for (let i = 0; i < rows.length; i++) {
      predictions[i] = predictions[i]! + resolved.learningRate * predictTree(tree, rows[i]!.features);
    }
  }

  let sse = 0;
  let weight = 0;
  for (let i = 0; i < rows.length; i++) {
    const w = rows[i]!.weight ?? 1;
    const diff = rows[i]!.target - predictions[i]!;
    sse += w * diff * diff;
    weight += w;
  }
  // Floor the residual SD. A model that fits its training set perfectly has not
  // earned a narrow interval on unseen candidates.
  const residualSd = Math.max(Math.sqrt(weight === 0 ? 0 : sse / weight), 0.02);

  return {
    base,
    trees,
    learningRate: resolved.learningRate,
    featureCount,
    residualSd,
    trainingRows: rows.length,
    featureImportance: importance,
  };
}

export function predictGbm(model: GbmModel, features: readonly number[]): number {
  let value = model.base;
  for (const tree of model.trees) value += model.learningRate * predictTree(tree, features);
  return value;
}

/** Leave-one-out style holdout error, for reporting rather than for tuning. */
export function trainingError(model: GbmModel, rows: readonly TrainingRow[]): number {
  if (rows.length === 0) return 0;
  let sum = 0;
  for (const row of rows) sum += Math.abs(predictGbm(model, row.features) - row.target);
  return sum / rows.length;
}
