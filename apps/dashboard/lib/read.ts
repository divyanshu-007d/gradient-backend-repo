import { getStore } from '@gradient/db';
import { calibrationCurve, gateStateFor } from '@gradient/engine';
import { MIN_SESSIONS_PER_CELL, decidability, requiredSamplePerCell } from '@gradient/schema';
import { DEMO_TENANT_ID, bootstrap } from './bootstrap';

/**
 * The dashboard's read layer.
 *
 * Every page reads through here rather than calling the admin API over HTTP. The
 * pages are server components in the same process as the store, so a fetch to
 * localhost would add a serialisation hop and a second failure mode for no benefit.
 *
 * More importantly: derived numbers are computed ONCE, here, using the same
 * functions the engine uses — `requiredSamplePerCell`, `decidability`,
 * `calibrationCurve`. A dashboard that recomputes a metric its own way is a second
 * implementation of that metric, and the two drift silently until someone reads a
 * chart out loud on stage.
 *
 * Every view takes a `tenantId`. It defaults to the demo tenant so the admin scripts
 * and any single-site caller keep working, but the panel always passes one
 * explicitly — these pages are per-site now, and a read layer that silently answered
 * for Lumen while the URL said something else would be the worst possible bug here:
 * one customer's numbers rendered under another customer's name.
 */

export async function overview(tenantId: string = DEMO_TENANT_ID) {
  await bootstrap();
  const store = getStore();

  const [tenant, sessions, events, contract, clusters, diagnoses, ledger, experiments] = await Promise.all([
    // By id, not by the demo publishable key: these views are now per-site, and
    // looking a tenant up by a hardcoded key would return Lumen no matter which
    // site the page is actually rendering.
    store.tenants().then((all) => all.find((candidate) => candidate.tenant_id === tenantId) ?? null),
    store.sessionsForTenant(tenantId),
    store.eventsForTenant(tenantId),
    store.activeContract(tenantId),
    store.clustersFor(tenantId),
    store.diagnosesFor(tenantId),
    store.ledgerCells(),
    store.experimentsFor(tenantId),
  ]);

  const registry = await store.registryFor(tenantId);
  const candidates = (
    await Promise.all(diagnoses.map((d) => store.candidatesFor(tenantId, d.diagnosis_id)))
  ).flat();

  return {
    store: store.kind,
    tenant,
    sessions: sessions.length,
    events: events.length,
    contract,
    clusters,
    diagnoses,
    registry,
    candidates,
    ledger,
    experiments,
  };
}

export async function clustersView(tenantId: string = DEMO_TENANT_ID) {
  await bootstrap();
  const store = getStore();
  const [clusters, sessions] = await Promise.all([
    store.clustersFor(tenantId),
    store.sessionsForTenant(tenantId),
  ]);

  // Assignment counts come from the ASSIGNMENT rows, not from the cluster's own
  // recorded size, so the page can disagree with a stale definition rather than
  // repeating it.
  const counts = new Map<string, number>();
  for (const session of sessions) {
    const assignment = await store.latestAssignment(tenantId, session.session_id);
    if (!assignment) continue;
    counts.set(assignment.archetype, (counts.get(assignment.archetype) ?? 0) + 1);
  }

  return { clusters, assigned: counts, totalSessions: sessions.length };
}

export async function diagnosesView(tenantId: string = DEMO_TENANT_ID) {
  await bootstrap();
  const store = getStore();
  const diagnoses = await store.diagnosesFor(tenantId);
  const withCandidates = await Promise.all(
    diagnoses.map(async (diagnosis) => ({
      diagnosis,
      candidates: await store.candidatesFor(tenantId, diagnosis.diagnosis_id),
    })),
  );
  return withCandidates;
}

export async function candidatesView(diagnosisId?: string, tenantId: string = DEMO_TENANT_ID) {
  await bootstrap();
  const store = getStore();
  const diagnoses = await store.diagnosesFor(tenantId);
  const diagnosis = diagnosisId
    ? (diagnoses.find((d) => d.diagnosis_id === diagnosisId) ?? null)
    : (diagnoses[0] ?? null);
  if (!diagnosis) return { diagnosis: null, rows: [], diagnoses };

  const [candidates, predictions, registry] = await Promise.all([
    store.candidatesFor(tenantId, diagnosis.diagnosis_id),
    store.predictionsFor(tenantId),
    store.registryFor(tenantId),
  ]);

  const rows = await Promise.all(
    candidates.map(async (candidate) => ({
      candidate,
      gateState: await gateStateFor(tenantId, candidate.candidate_id),
      prediction: predictions.find((p) => p.candidate_id === candidate.candidate_id) ?? null,
      transitions: await store.transitionsFor(tenantId, candidate.candidate_id),
    })),
  );

  // Valid candidates first and highest predicted lift at the top; rejections still
  // listed, because the rejections are the interesting half.
  rows.sort((a, b) => {
    if (a.candidate.status !== b.candidate.status) return a.candidate.status === 'valid' ? -1 : 1;
    return (b.prediction?.predicted_lift ?? -Infinity) - (a.prediction?.predicted_lift ?? -Infinity);
  });

  return { diagnosis, rows, diagnoses, registry };
}

export async function experimentsView(tenantId: string = DEMO_TENANT_ID) {
  await bootstrap();
  const store = getStore();
  const [experiments, diagnoses, contract] = await Promise.all([
    store.experimentsFor(tenantId),
    store.diagnosesFor(tenantId),
    store.activeContract(tenantId),
  ]);

  const rows = await Promise.all(
    experiments.map(async (entry) => {
      const diagnosis = diagnoses.find((d) => d.diagnosis_id === entry.experiment.diagnosis_id) ?? null;
      const baseline = diagnosis ? Math.max(0.01, 1 - diagnosis.magnitude) : 0.05;
      const requiredN = requiredSamplePerCell(baseline, 0.1);

      const [stats, history] = await Promise.all([
        store.cellStatsFor(entry.experiment.experiment_id),
        store.allocationHistoryFor(entry.experiment.experiment_id),
      ]);

      const arms = await Promise.all(
        entry.arms.map(async (arm) => {
          const armStats = stats.filter((s) => s.arm_id === arm.arm_id);
          const sessions = armStats.reduce((s, r) => s + r.sessions, 0);
          const conversions = armStats.reduce((s, r) => s + r.conversions, 0);
          const guardrailSessions = armStats.reduce((s, r) => s + r.guardrail_sessions, 0);
          const guardrailConversions = armStats.reduce((s, r) => s + r.guardrail_conversions, 0);
          return {
            ...arm,
            sessions,
            conversions,
            rate: sessions === 0 ? 0 : conversions / sessions,
            guardrailSessions,
            guardrailRate: guardrailSessions === 0 ? 0 : guardrailConversions / guardrailSessions,
            // Per-cell decidability, using the same function the engine uses to
            // refuse a resolution.
            status: decidability(sessions, requiredN),
            gateState: arm.candidate_id ? await gateStateFor(tenantId, arm.candidate_id) : null,
          };
        }),
      );

      return {
        experiment: entry.experiment,
        diagnosis,
        arms,
        requiredN,
        floor: MIN_SESSIONS_PER_CELL,
        decidable: arms.length > 0 && arms.every((a) => a.status !== 'not_yet_decidable'),
        history,
      };
    }),
  );

  // Newest first: the live one is what anyone opening this page wants.
  rows.reverse();
  return { rows, contract };
}

export async function ledgerView(tenantId: string = DEMO_TENANT_ID) {
  await bootstrap();
  const store = getStore();
  const [ledger, calibration, predictions] = await Promise.all([
    store.ledgerCells(),
    calibrationCurve(tenantId),
    store.predictionsFor(tenantId),
  ]);

  const resolved = predictions.filter((p) => p.observed_lift !== null);
  const bySource = {
    observed: resolved.filter((p) => p.source === 'observed').length,
    simulated: resolved.filter((p) => p.source === 'simulated').length,
  };

  const cells = [...ledger].sort((a, b) => b.n_experiments - a.n_experiments);

  return {
    cells,
    calibration,
    bySource,
    // Volume triggers from ROADMAP § Ledger maturation, so the page can say what
    // the ledger is not yet big enough to do.
    totals: {
      cells: ledger.length,
      experiments: ledger.reduce((s, c) => s + c.n_experiments, 0),
      observed: ledger.filter((c) => c.source === 'observed').length,
      mixed: ledger.filter((c) => c.source === 'mixed').length,
      simulated: ledger.filter((c) => c.source === 'simulated').length,
    },
  };
}

/**
 * What the SDK is actually serving on the site right now.
 *
 * This is the difference an install makes, in the most literal available form: not
 * "here is a proposal" but "here is the region order a visitor to this surface is
 * being sent, and which arm decided it".
 *
 * The declared order comes from the region rows the SDK itself registered on its last
 * resolve call, so the comparison is against what the site says its own layout is —
 * not against anything Gradient inferred.
 */
export async function liveOnSite(tenantId: string = DEMO_TENANT_ID) {
  await bootstrap();
  const store = getStore();

  const surfaces = await store.surfacesFor(tenantId);
  const live: Array<{
    surfaceId: string;
    experiment: Awaited<ReturnType<typeof store.experimentsFor>>[number]['experiment'];
    holdbackPct: number;
    declaredOrder: string[];
    arms: Array<{
      armId: string;
      label: string;
      isControl: boolean;
      allocation: number;
      gateState: string | null;
      /** Null for control and for any arm serving declared order. */
      servedOrder: string[] | null;
      hidden: string[];
      /** Region ids whose position differs from the declared order. */
      moved: string[];
      /**
       * Per-region layout overrides — sticky, full-bleed.
       *
       * Reported alongside order because a manifest can change a page WITHOUT
       * reordering anything: `sticky_mobile_cta`, the pattern this demo actually
       * ships, pins the CTA to the bottom of the viewport and leaves the order
       * untouched. A card that only diffed order showed that arm as identical to
       * control, which made a real change look like no change.
       */
      layout: Array<{ region_id: string; position?: string; span?: string }>;
    }>;
  }> = [];

  for (const surface of surfaces) {
    const entry = await store.liveExperimentForSurface(tenantId, surface.surface_id);
    if (!entry) continue;

    const regions = await store.regionsFor(tenantId, surface.surface_id);
    const declaredOrder = [...regions]
      .sort((a, b) => a.declared_index - b.declared_index)
      .map((region) => region.region_id);

    const arms = await Promise.all(
      entry.arms.map(async (arm) => {
        const manifest = arm.candidate_id
          ? await store.manifestForArm(tenantId, surface.surface_id, 'mobile', arm.arm_id)
          : null;
        const servedOrder = manifest?.order.length ? manifest.order : null;
        const moved = servedOrder
          ? declaredOrder.filter((regionId, index) => servedOrder.indexOf(regionId) !== index)
          : [];
        return {
          armId: arm.arm_id,
          label: arm.label,
          isControl: arm.is_control,
          allocation: arm.allocation,
          gateState: arm.candidate_id ? await gateStateFor(tenantId, arm.candidate_id) : null,
          servedOrder,
          hidden: manifest?.hidden ?? [],
          moved,
          /**
           * Only the values that differ from the default.
           *
           * A manifest spells out `position: 'inline'` and `span: 'auto'` for every
           * region it mentions, and rendering those reads as a change when it is the
           * absence of one — "sticky_bottom · auto" invites the question of what
           * `auto` did.
           */
          layout: Object.entries(manifest?.layout ?? {})
            .map(([regionId, value]) => ({
              region_id: regionId,
              ...(value?.position && value.position !== 'inline' ? { position: value.position } : {}),
              ...(value?.span && value.span !== 'auto' ? { span: value.span } : {}),
            }))
            .filter((entry) => entry.position !== undefined || entry.span !== undefined),
        };
      }),
    );

    live.push({
      surfaceId: surface.surface_id,
      experiment: entry.experiment,
      holdbackPct: entry.experiment.holdback_pct,
      declaredOrder,
      arms,
    });
  }

  return live;
}

export async function gateLog(tenantId: string = DEMO_TENANT_ID) {
  await bootstrap();
  const store = getStore();
  const transitions = await store.allTransitions(tenantId);
  return [...transitions].sort((a, b) => b.created_at.localeCompare(a.created_at));
}
