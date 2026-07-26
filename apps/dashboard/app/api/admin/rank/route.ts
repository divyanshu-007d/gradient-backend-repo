import { getStore } from '@gradient/db';
import { calibrationCurve, rankCandidates, seedSimulatedOutcomes } from '@gradient/engine';
import { z } from 'zod';
import { forbidden, isAdmin } from '@/lib/admin';
import { DEMO_TENANT_ID, bootstrap } from '@/lib/bootstrap';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 120;

const Body = z
  .object({
    diagnosis_id: z.string().uuid().optional(),
    top_k: z.number().int().min(1).max(10).optional(),
    /**
     * Seed a simulated outcome corpus first, so the GBM has something to train on.
     * Every row it writes is stamped `source: 'simulated'`.
     */
    seed_training_corpus: z.boolean().optional(),
  })
  .strict();

export async function POST(request: Request): Promise<Response> {
  if (!isAdmin(request)) return forbidden();
  await bootstrap();

  let body: z.infer<typeof Body> = {};
  try {
    const parsed = Body.safeParse((await request.json()) ?? {});
    if (parsed.success) body = parsed.data;
  } catch {
    /* empty body is fine */
  }

  const store = getStore();
  const diagnoses = await store.diagnosesFor(DEMO_TENANT_ID);
  const diagnosis = body.diagnosis_id
    ? diagnoses.find((d) => d.diagnosis_id === body.diagnosis_id)
    : diagnoses[0];
  if (!diagnosis) {
    return Response.json({ error: 'no_diagnosis', hint: 'run /api/admin/diagnose first' }, { status: 409 });
  }

  let corpus: Awaited<ReturnType<typeof seedSimulatedOutcomes>> | null = null;
  if (body.seed_training_corpus) {
    corpus = await seedSimulatedOutcomes({ tenantId: DEMO_TENANT_ID, surfaceId: diagnosis.surface_id });
  }

  const candidates = await store.candidatesFor(DEMO_TENANT_ID, diagnosis.diagnosis_id);
  if (candidates.length === 0) {
    return Response.json({ error: 'no_candidates', hint: 'run /api/admin/generate first' }, { status: 409 });
  }

  const result = await rankCandidates({
    tenantId: DEMO_TENANT_ID,
    diagnosis,
    candidates,
    ...(body.top_k !== undefined ? { topK: body.top_k } : {}),
  });

  const calibration = await calibrationCurve(DEMO_TENANT_ID);
  const predictions = await store.predictionsFor(DEMO_TENANT_ID);

  return Response.json({
    diagnosis: {
      archetype: diagnosis.archetype ?? 'pooled',
      surface: diagnosis.surface_id,
      capability: diagnosis.capability,
      mechanism: diagnosis.mechanism,
    },
    training_corpus: corpus,
    predictor: {
      // Stated, not implied. With no observed outcomes this is honestly prior-only.
      mode: result.predictor.mode,
      training_rows: result.predictor.trainingRows,
      mean_absolute_error: result.predictor.meanAbsoluteError,
      feature_importance: result.predictor.featureImportance,
    },
    scored: result.scored.length,
    vetoed: result.vetoed.length,
    cut_by_ranking: result.cutByRanking,
    top_k: result.topK.map((entry) => ({
      rank: entry.rank,
      kind: entry.candidate.kind,
      axis: entry.candidate.variation_axis,
      pattern: entry.candidate.pattern,
      predicted_lift: entry.predicted,
      interval: [entry.low, entry.high],
      prior_mean: Number(entry.prior.mean.toFixed(4)),
      prior_n: entry.prior.n_experiments,
    })),
    evaluator_vetoes: result.vetoed.map((entry) => ({
      kind: entry.candidate.kind,
      axis: entry.candidate.variation_axis,
      pattern: entry.candidate.pattern,
      // This candidate passed the ENTIRE validation chain. Only an outcome corpus
      // could have caught it.
      passed_validation_chain: entry.candidate.status === 'valid',
      reason: entry.veto?.reason,
    })),
    ranked: result.scored
      .filter((entry) => entry.veto === null)
      .map((entry) => ({
        rank: entry.rank,
        pattern: entry.candidate.pattern,
        predicted_lift: entry.predicted,
        interval: [entry.low, entry.high],
      })),
    calibration: {
      n: calibration.n,
      simulated: predictions.filter((p) => p.source === 'simulated' && p.observed_lift !== null).length,
      observed: predictions.filter((p) => p.source === 'observed' && p.observed_lift !== null).length,
      mean_absolute_error: calibration.meanAbsoluteError,
      optimism_ratio: calibration.optimismRatio,
      buckets: calibration.buckets,
    },
  });
}
