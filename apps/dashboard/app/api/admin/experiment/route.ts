import { getStore } from '@gradient/db';
import {
  cellReadout,
  evaluateGuardrails,
  gateStateFor,
  launchExperiment,
  reallocate,
  recomputeCellStats,
  resolveExperiment,
} from '@gradient/engine';
import { z } from 'zod';
import { forbidden, isAdmin } from '@/lib/admin';
import { DEMO_TENANT_ID, bootstrap } from '@/lib/bootstrap';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/**
 * The experiment lifecycle, as one endpoint with an explicit action.
 *
 *   launch  — create the experiment, seed the bandit from the predictor
 *   tick    — recompute cell stats, reallocate, evaluate guardrails
 *   resolve — pick a winner, resolve predictions, fold into the ledger
 *   status  — read the current state without changing anything
 */
const Body = z
  .object({
    action: z.enum(['launch', 'tick', 'resolve', 'status']),
    diagnosis_id: z.string().uuid().optional(),
    experiment_id: z.string().uuid().optional(),
    top_k: z.number().int().min(1).max(5).optional(),
    analysis_unit: z.enum(['pooled', 'clustered']).optional(),
    force: z.boolean().optional(),
    replace_live: z.boolean().optional(),
  })
  .strict();

/** Priors are recomputed from the arms' recorded predictions on every tick. */
async function priorsFor(experimentId: string): Promise<Array<{ arm_id: string; alpha: number; beta: number }>> {
  const store = getStore();
  const experiments = await store.experimentsFor(DEMO_TENANT_ID);
  const entry = experiments.find((e) => e.experiment.experiment_id === experimentId);
  if (!entry) return [];

  const predictions = await store.predictionsFor(DEMO_TENANT_ID);
  const diagnoses = await store.diagnosesFor(DEMO_TENANT_ID);
  const diagnosis = diagnoses.find((d) => d.diagnosis_id === entry.experiment.diagnosis_id);
  const baseline = diagnosis ? Math.max(0.01, 1 - diagnosis.magnitude) : 0.05;
  const strength = 60;

  return entry.arms.map((arm) => {
    const prediction = arm.candidate_id
      ? predictions.find((p) => p.candidate_id === arm.candidate_id)
      : undefined;
    const rate = arm.is_control ? baseline : baseline * (1 + (prediction?.predicted_lift ?? 0));
    const clamped = Math.min(Math.max(rate, 0.005), 0.95);
    return { arm_id: arm.arm_id, alpha: clamped * strength, beta: (1 - clamped) * strength };
  });
}

export async function POST(request: Request): Promise<Response> {
  if (!isAdmin(request)) return forbidden();
  await bootstrap();

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return Response.json({ error: 'invalid_json' }, { status: 400 });
  }
  const parsed = Body.safeParse(raw);
  if (!parsed.success) {
    return Response.json({ error: 'validation_failed', issues: parsed.error.issues }, { status: 422 });
  }
  const body = parsed.data;
  const store = getStore();

  if (body.action === 'launch') {
    const diagnoses = await store.diagnosesFor(DEMO_TENANT_ID);
    const diagnosis = body.diagnosis_id
      ? diagnoses.find((d) => d.diagnosis_id === body.diagnosis_id)
      : diagnoses[0];
    if (!diagnosis) return Response.json({ error: 'no_diagnosis' }, { status: 409 });

    let result: Awaited<ReturnType<typeof launchExperiment>>;
    try {
      result = await launchExperiment({
        tenantId: DEMO_TENANT_ID,
        diagnosis,
        ...(body.top_k !== undefined ? { topK: body.top_k } : {}),
        ...(body.analysis_unit !== undefined ? { analysisUnit: body.analysis_unit } : {}),
        ...(body.replace_live ? { replaceLive: true } : {}),
      });
    } catch (error) {
      // A refusal, not a crash: already live on this surface, or nothing survived
      // validation and ranking.
      return Response.json({ error: (error as Error).message }, { status: 409 });
    }

    // Every treatment arm starts at PROPOSED. There is no path from launch to LIVE
    // that does not pass through the gate.
    const armStates = await Promise.all(
      result.arms.map(async (arm) => ({
        arm_id: arm.arm_id,
        label: arm.label,
        candidate_id: arm.candidate_id,
        allocation: arm.allocation,
        gate_state: arm.candidate_id ? await gateStateFor(DEMO_TENANT_ID, arm.candidate_id) : 'n/a (control)',
      })),
    );

    return Response.json({
      experiment_id: result.experiment.experiment_id,
      surface: result.experiment.surface_id,
      goal_metric: result.experiment.goal_metric,
      mode: result.experiment.mode,
      analysis_unit: result.analysisUnit,
      cells: result.cells,
      required_n_per_cell: result.requiredNPerCell,
      horizon_days: result.experiment.horizon_days,
      holdback_pct: result.experiment.holdback_pct,
      ends_at: result.experiment.ends_at,
      arms: armStates,
      seeded_priors: result.seededPriors,
    });
  }

  const experimentId =
    body.experiment_id ??
    (await store.experimentsFor(DEMO_TENANT_ID)).at(-1)?.experiment.experiment_id;
  if (!experimentId) return Response.json({ error: 'no_experiment' }, { status: 409 });

  if (body.action === 'tick') {
    const stats = await recomputeCellStats({ tenantId: DEMO_TENANT_ID, experimentId });
    const priors = await priorsFor(experimentId);
    const allocation = await reallocate({ tenantId: DEMO_TENANT_ID, experimentId, priors });
    const guardrails = await evaluateGuardrails({ tenantId: DEMO_TENANT_ID, experimentId });

    const experiments = await store.experimentsFor(DEMO_TENANT_ID);
    const entry = experiments.find((e) => e.experiment.experiment_id === experimentId)!;
    const diagnoses = await store.diagnosesFor(DEMO_TENANT_ID);
    const diagnosis = diagnoses.find((d) => d.diagnosis_id === entry.experiment.diagnosis_id);
    const readout = await cellReadout({
      tenantId: DEMO_TENANT_ID,
      experimentId,
      ...(diagnosis ? { baselineRate: Math.max(0.01, 1 - diagnosis.magnitude) } : {}),
    });

    return Response.json({
      experiment_id: experimentId,
      cells_measured: stats.length,
      allocation: allocation.allocations,
      starved: allocation.starved,
      guardrails: guardrails.reports,
      rolled_back: guardrails.rolledBack,
      readout: readout.cells,
      required_n_per_cell: readout.requiredN,
      decidable: readout.decidable,
    });
  }

  if (body.action === 'resolve') {
    const result = await resolveExperiment({
      tenantId: DEMO_TENANT_ID,
      experimentId,
      ...(body.force ? { force: true } : {}),
    });
    return Response.json({ experiment_id: experimentId, ...result });
  }

  // status
  const experiments = await store.experimentsFor(DEMO_TENANT_ID);
  const entry = experiments.find((e) => e.experiment.experiment_id === experimentId);
  if (!entry) return Response.json({ error: 'experiment_not_found' }, { status: 404 });

  return Response.json({
    experiment: entry.experiment,
    arms: await Promise.all(
      entry.arms.map(async (arm) => ({
        ...arm,
        gate_state: arm.candidate_id ? await gateStateFor(DEMO_TENANT_ID, arm.candidate_id) : 'n/a (control)',
      })),
    ),
    cell_stats: await store.cellStatsFor(experimentId),
  });
}
