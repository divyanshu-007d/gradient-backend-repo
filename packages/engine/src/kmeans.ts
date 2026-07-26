/**
 * k-means, k fixed at 3.
 *
 * Deliberately plain. The interesting decisions are upstream (which features) and
 * downstream (what a cluster is allowed to change), not in the optimiser.
 *
 * Two properties this implementation must have:
 *
 *  - DETERMINISM. Cluster archetypes are Pattern Ledger keys, so a run that
 *    partitions differently would fragment a tenant's own history. Seeded
 *    k-means++ init, no Math.random anywhere.
 *  - SCALE INVARIANCE. `duration_s` spans hundreds while `used_sort_or_filter` is
 *    0 or 1. Without z-scoring, duration alone would decide every assignment and
 *    the other six features would be decoration.
 */

export interface KMeansResult {
  /** Cluster index per input row, aligned to the input order. */
  assignments: number[];
  /** Centroids in ORIGINAL feature units, not z-scores. */
  centroids: number[][];
  iterations: number;
  /** Within-cluster sum of squares, in normalised space. Lower is tighter. */
  inertia: number;
  /** Mean silhouette in normalised space. Reported, not used to pick k. */
  silhouette: number;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function squaredDistance(a: readonly number[], b: readonly number[]): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    sum += d * d;
  }
  return sum;
}

/** z-score per dimension. Zero-variance dimensions collapse to 0, not NaN. */
function normalize(rows: readonly number[][]): {
  normalized: number[][];
  mean: number[];
  sd: number[];
} {
  const dims = rows[0]?.length ?? 0;
  const mean = new Array<number>(dims).fill(0);
  const sd = new Array<number>(dims).fill(0);

  for (const row of rows) for (let d = 0; d < dims; d++) mean[d]! += row[d] ?? 0;
  for (let d = 0; d < dims; d++) mean[d]! /= Math.max(rows.length, 1);

  for (const row of rows) {
    for (let d = 0; d < dims; d++) {
      const diff = (row[d] ?? 0) - mean[d]!;
      sd[d]! += diff * diff;
    }
  }
  for (let d = 0; d < dims; d++) {
    sd[d] = Math.sqrt(sd[d]! / Math.max(rows.length, 1));
    if (sd[d]! < 1e-9) sd[d] = 1;
  }

  const normalized = rows.map((row) => row.map((value, d) => (value - mean[d]!) / sd[d]!));
  return { normalized, mean, sd };
}

/** k-means++ seeding. Random init on this data lands in local minima often enough to matter. */
function seedCentroids(rows: readonly number[][], k: number, rand: () => number): number[][] {
  const centroids: number[][] = [];
  const firstIndex = Math.floor(rand() * rows.length);
  centroids.push([...(rows[firstIndex] ?? [])]);

  while (centroids.length < k) {
    const distances = rows.map((row) => Math.min(...centroids.map((c) => squaredDistance(row, c))));
    const total = distances.reduce((a, b) => a + b, 0);
    if (total <= 0) {
      centroids.push([...(rows[Math.floor(rand() * rows.length)] ?? [])]);
      continue;
    }
    let target = rand() * total;
    let chosen = rows.length - 1;
    for (let i = 0; i < distances.length; i++) {
      target -= distances[i]!;
      if (target <= 0) {
        chosen = i;
        break;
      }
    }
    centroids.push([...(rows[chosen] ?? [])]);
  }
  return centroids;
}

/**
 * Mean silhouette, sampled.
 *
 * Reported for legibility — a cluster set with a poor silhouette is a warning
 * worth surfacing — but NOT used to choose k. k stays fixed at 3 because
 * cluster_archetype is a ledger key and letting it drift would fragment history.
 * Sampled because the exact computation is O(n²) and n is ~8,600.
 */
function meanSilhouette(
  rows: readonly number[][],
  assignments: readonly number[],
  k: number,
  rand: () => number,
  sampleSize = 600,
): number {
  if (rows.length <= k) return 0;
  const indices: number[] = [];
  const step = Math.max(1, Math.floor(rows.length / sampleSize));
  for (let i = 0; i < rows.length; i += step) indices.push(i);
  void rand;

  let total = 0;
  let counted = 0;

  for (const i of indices) {
    const own = assignments[i]!;
    const sums = new Array<number>(k).fill(0);
    const counts = new Array<number>(k).fill(0);
    for (let j = 0; j < rows.length; j += step) {
      if (j === i) continue;
      const cluster = assignments[j]!;
      sums[cluster]! += Math.sqrt(squaredDistance(rows[i]!, rows[j]!));
      counts[cluster]! += 1;
    }
    if ((counts[own] ?? 0) === 0) continue;
    const a = sums[own]! / counts[own]!;
    let b = Number.POSITIVE_INFINITY;
    for (let c = 0; c < k; c++) {
      if (c === own || (counts[c] ?? 0) === 0) continue;
      b = Math.min(b, sums[c]! / counts[c]!);
    }
    if (!Number.isFinite(b)) continue;
    total += (b - a) / Math.max(a, b);
    counted += 1;
  }

  return counted === 0 ? 0 : total / counted;
}

export function kmeans(
  rows: readonly number[][],
  k: number,
  options: { seed?: number; maxIterations?: number } = {},
): KMeansResult {
  const rand = mulberry32(options.seed ?? 42);
  const maxIterations = options.maxIterations ?? 100;

  if (rows.length === 0) {
    return { assignments: [], centroids: [], iterations: 0, inertia: 0, silhouette: 0 };
  }

  const { normalized, mean, sd } = normalize(rows);
  let centroids = seedCentroids(normalized, k, rand);
  let assignments = new Array<number>(normalized.length).fill(0);
  let iterations = 0;

  for (; iterations < maxIterations; iterations++) {
    let moved = false;

    for (let i = 0; i < normalized.length; i++) {
      let best = 0;
      let bestDistance = Number.POSITIVE_INFINITY;
      for (let c = 0; c < centroids.length; c++) {
        const distance = squaredDistance(normalized[i]!, centroids[c]!);
        if (distance < bestDistance) {
          bestDistance = distance;
          best = c;
        }
      }
      if (assignments[i] !== best) {
        assignments[i] = best;
        moved = true;
      }
    }

    const dims = normalized[0]!.length;
    const sums = Array.from({ length: k }, () => new Array<number>(dims).fill(0));
    const counts = new Array<number>(k).fill(0);
    for (let i = 0; i < normalized.length; i++) {
      const cluster = assignments[i]!;
      counts[cluster]! += 1;
      for (let d = 0; d < dims; d++) sums[cluster]![d]! += normalized[i]![d]!;
    }

    centroids = centroids.map((current, c) => {
      // An empty cluster would collapse k. Reseed it on the point furthest from
      // its centroid rather than silently returning fewer than k clusters.
      if ((counts[c] ?? 0) === 0) {
        let worst = 0;
        let worstDistance = -1;
        for (let i = 0; i < normalized.length; i++) {
          const distance = squaredDistance(normalized[i]!, centroids[assignments[i]!]!);
          if (distance > worstDistance) {
            worstDistance = distance;
            worst = i;
          }
        }
        moved = true;
        return [...normalized[worst]!];
      }
      return sums[c]!.map((sum) => sum / counts[c]!);
    });

    if (!moved) break;
  }

  let inertia = 0;
  for (let i = 0; i < normalized.length; i++) {
    inertia += squaredDistance(normalized[i]!, centroids[assignments[i]!]!);
  }

  // Return centroids in original units so a human can read them.
  const denormalized = centroids.map((centroid) => centroid.map((value, d) => value * sd[d]! + mean[d]!));

  return {
    assignments,
    centroids: denormalized,
    iterations,
    inertia,
    silhouette: meanSilhouette(normalized, assignments, k, rand),
  };
}
