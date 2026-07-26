import { getStore } from '@gradient/db';
import {
  CLUSTER_COUNT,
  type ClusterArchetype,
  type ClusterDefinition,
  REFINE_AFTER_INTERACTIONS,
  SESSION_FEATURES,
  type SessionFeatures,
  featureVector,
} from '@gradient/schema';
import { type SessionSummary, summarizeSessions } from './features.js';
import { kmeans } from './kmeans.js';

/**
 * Clustering — ARCHETYPE ASSIGNMENT AND LABELLING.
 *
 * Two cadences, deliberately separate (DECISIONS D-18):
 *
 *  - `recomputeClusters` recomputes DEFINITIONS. Nightly. Centroids drifting
 *    mid-experiment would silently redefine the population being measured.
 *  - assignment history is APPENDED, never replaced, so an experiment can analyse
 *    the cluster a session held at assignment time. Without that, reassignment
 *    leaks into results: a session that converts and is then reclassified would
 *    credit the wrong cluster.
 */

const CLUSTER_SEED = 20260726;

export interface ClusterRunResult {
  definitions: ClusterDefinition[];
  iterations: number;
  inertia: number;
  silhouette: number;
  sessionsClustered: number;
  refinedAssignments: number;
}

function uuid(): string {
  return crypto.randomUUID();
}

function toFeatures(vector: readonly number[]): SessionFeatures {
  const out: Record<string, number> = {};
  SESSION_FEATURES.forEach((name, index) => {
    out[name] = vector[index] ?? 0;
  });
  return out as unknown as SessionFeatures;
}

/**
 * Map unlabelled k-means clusters onto stable archetypes.
 *
 * This is the step that makes `cluster_archetype` usable as a ledger key. k-means
 * returns cluster 0/1/2 in an arbitrary order that can change with the data, so
 * the archetype has to be derived from what the centroid actually LOOKS like.
 *
 * Scored and assigned greedily, highest-confidence match first, so each archetype
 * is used exactly once even when two centroids resemble the same persona.
 */
function assignArchetypes(centroids: readonly SessionFeatures[]): ClusterArchetype[] {
  const scores: Array<{ index: number; archetype: ClusterArchetype; score: number }> = [];

  centroids.forEach((centroid, index) => {
    // Ready buyers are defined by intent signals: high-intent referral and a fast
    // time to add. The sentinel (600s) for "never added" makes this discriminating.
    const readyBuyer =
      centroid.referral_intent * 2 + Math.max(0, 1 - centroid.time_to_first_add_s / 600) * 2.5;

    // Comparison shoppers browse wide and long, on a desktop, and use the sort.
    const comparisonShopper =
      Math.min(centroid.product_views / 4, 1) * 2 +
      centroid.used_sort_or_filter * 2 +
      Math.min(centroid.duration_s / 300, 1) * 1.5 +
      centroid.device_score;

    // Quick browsers are the residual: mobile, short, shallow, one product.
    const quickBrowser =
      (1 - centroid.device_score) * 1.5 +
      Math.max(0, 1 - centroid.duration_s / 120) * 1.5 +
      Math.max(0, 1 - centroid.max_scroll_pct / 100) * 1.5 +
      Math.max(0, 1 - (centroid.product_views - 1)) * 1;

    scores.push(
      { index, archetype: 'ready_buyer', score: readyBuyer },
      { index, archetype: 'comparison_shopper', score: comparisonShopper },
      { index, archetype: 'quick_browser', score: quickBrowser },
    );
  });

  scores.sort((a, b) => b.score - a.score);

  const result = new Array<ClusterArchetype | null>(centroids.length).fill(null);
  const used = new Set<ClusterArchetype>();
  for (const candidate of scores) {
    if (result[candidate.index] !== null || used.has(candidate.archetype)) continue;
    result[candidate.index] = candidate.archetype;
    used.add(candidate.archetype);
  }

  const fallback: ClusterArchetype[] = ['quick_browser', 'comparison_shopper', 'ready_buyer'];
  return result.map((archetype, index) => archetype ?? fallback[index % fallback.length]!);
}

const LABELS: Record<ClusterArchetype, string> = {
  quick_browser: 'Quick Browsers',
  comparison_shopper: 'Comparison Shoppers',
  ready_buyer: 'Ready Buyers',
};

/**
 * Human-legible signature, generated FROM THE CENTROID rather than hardcoded.
 *
 * An unnamed cluster is not a finding, it's a number — and the approval gate asks
 * a human to authorise a change targeted at a segment, which they cannot judge
 * from "Cluster 2". A signature derived from the centroid is also our own cheapest
 * check that k-means found structure rather than a partition of noise.
 */
function describeCentroid(centroid: SessionFeatures, members: readonly SessionSummary[]): string[] {
  const signature: string[] = [];

  const mobileShare = members.filter((m) => m.device === 'mobile').length / Math.max(members.length, 1);
  if (mobileShare > 0.7) signature.push('mobile');
  else if (mobileShare < 0.3) signature.push('desktop');
  else signature.push(`${Math.round(mobileShare * 100)}% mobile`);

  const seconds = Math.round(centroid.duration_s);
  signature.push(
    seconds < 60 ? `session ~${seconds}s` : `session ~${(seconds / 60).toFixed(1)}min`,
  );

  const views = centroid.product_views;
  signature.push(views < 1.5 ? 'single product view' : `${views.toFixed(1)} product views`);

  if (centroid.used_sort_or_filter > 0.5) signature.push('price-sort used');

  // The dominant referral class, named rather than averaged — an average of an
  // ordinal encoding is not something a human can act on.
  const referralCounts = new Map<string, number>();
  for (const member of members) {
    referralCounts.set(member.referral, (referralCounts.get(member.referral) ?? 0) + 1);
  }
  const dominant = [...referralCounts.entries()].sort((a, b) => b[1] - a[1])[0];
  if (dominant && dominant[1] / Math.max(members.length, 1) > 0.4) {
    signature.push(`${dominant[0]} referral`);
  }

  signature.push(`reaches CTA ${Math.round(centroid.max_scroll_pct)}% scroll depth`);

  return signature;
}

export async function recomputeClusters(tenantId: string): Promise<ClusterRunResult> {
  const store = getStore();
  const [sessions, events] = await Promise.all([
    store.sessionsForTenant(tenantId),
    store.eventsForTenant(tenantId),
  ]);

  const summaries = summarizeSessions(sessions, events);
  const rows = [...summaries.values()];

  if (rows.length < CLUSTER_COUNT) {
    return {
      definitions: [],
      iterations: 0,
      inertia: 0,
      silhouette: 0,
      sessionsClustered: 0,
      refinedAssignments: 0,
    };
  }

  const vectors = rows.map((row) => featureVector(row.features));
  const result = kmeans(vectors, CLUSTER_COUNT, { seed: CLUSTER_SEED });

  const centroidFeatures = result.centroids.map(toFeatures);
  const archetypes = assignArchetypes(centroidFeatures);

  const membersByCluster = new Map<number, SessionSummary[]>();
  result.assignments.forEach((cluster, index) => {
    const list = membersByCluster.get(cluster);
    const row = rows[index]!;
    if (list) list.push(row);
    else membersByCluster.set(cluster, [row]);
  });

  const now = new Date().toISOString();
  const definitions: ClusterDefinition[] = centroidFeatures.map((centroid, index) => {
    const members = membersByCluster.get(index) ?? [];
    const archetype = archetypes[index]!;
    return {
      cluster_id: uuid(),
      archetype,
      label: LABELS[archetype],
      signature: describeCentroid(centroid, members),
      centroid,
      session_count: members.length,
      computed_at: now,
    };
  });

  await store.saveClusters(tenantId, definitions);

  // Refine assignments for sessions that have earned it. Appended with a
  // 'refined' stage so the earlier proxy assignment stays on the record — the
  // history is what lets an experiment be analysed honestly.
  let refined = 0;
  for (const [index, row] of rows.entries()) {
    if (row.interactions < REFINE_AFTER_INTERACTIONS) continue;
    const archetype = archetypes[result.assignments[index]!]!;
    const latest = await store.latestAssignment(tenantId, row.session_id);
    if (latest && latest.stage === 'refined' && latest.archetype === archetype) continue;
    await store.assignCluster(tenantId, {
      session_id: row.session_id,
      archetype,
      stage: 'refined',
      assigned_at: new Date(row.lastSeen).toISOString(),
    });
    refined += 1;
  }

  return {
    definitions,
    iterations: result.iterations,
    inertia: result.inertia,
    silhouette: result.silhouette,
    sessionsClustered: rows.length,
    refinedAssignments: refined,
  };
}
