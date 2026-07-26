import { getStore } from '@gradient/db';
import { runDiagnosis } from '@gradient/engine';
import { forbidden, isAdmin } from '@/lib/admin';
import { DEMO_TENANT_ID, bootstrap } from '@/lib/bootstrap';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 120;

export async function POST(request: Request): Promise<Response> {
  if (!isAdmin(request)) return forbidden();
  await bootstrap();

  const contract = await getStore().activeContract(DEMO_TENANT_ID);
  if (!contract) {
    return Response.json({ error: 'no_active_contract' }, { status: 409 });
  }

  const started = Date.now();
  const result = await runDiagnosis({
    tenantId: DEMO_TENANT_ID,
    contractId: contract.contract_id,
    surfaceType: 'product_detail',
  });

  return Response.json({
    ms: Date.now() - started,
    goal_metric: contract.goal_metric.name,
    clusters_considered: result.clustersConsidered,
    diagnoses: result.diagnoses.map((diagnosis) => ({
      diagnosis_id: diagnosis.diagnosis_id,
      archetype: diagnosis.archetype ?? 'pooled',
      surface: diagnosis.surface_id,
      funnel_step: diagnosis.funnel_step,
      magnitude: diagnosis.magnitude,
      mechanism: diagnosis.mechanism,
      capability: diagnosis.capability,
      suspected_node: diagnosis.suspected_node,
      evidence: diagnosis.evidence,
      opportunity: diagnosis.opportunity,
      detectability: diagnosis.detectability,
      priority: diagnosis.priority,
    })),
  });
}
