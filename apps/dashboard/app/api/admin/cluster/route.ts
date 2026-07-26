import { recomputeClusters } from '@gradient/engine';
import { forbidden, isAdmin } from '@/lib/admin';
import { DEMO_TENANT_ID, bootstrap } from '@/lib/bootstrap';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/**
 * Recompute cluster DEFINITIONS. This is the nightly job.
 *
 * An operator endpoint rather than a request-path computation: centroids drifting
 * mid-experiment would silently redefine the population being measured, so
 * recomputation has to be a deliberate act on a known cadence.
 */
export async function POST(request: Request): Promise<Response> {
  if (!isAdmin(request)) return forbidden();
  await bootstrap();

  const started = Date.now();
  const result = await recomputeClusters(DEMO_TENANT_ID);

  return Response.json({
    ms: Date.now() - started,
    sessions_clustered: result.sessionsClustered,
    iterations: result.iterations,
    inertia: Number(result.inertia.toFixed(2)),
    silhouette: Number(result.silhouette.toFixed(4)),
    refined_assignments: result.refinedAssignments,
    clusters: result.definitions.map((definition) => ({
      archetype: definition.archetype,
      label: definition.label,
      sessions: definition.session_count,
      signature: definition.signature,
      centroid: Object.fromEntries(
        Object.entries(definition.centroid).map(([key, value]) => [key, Number(value.toFixed(2))]),
      ),
    })),
  });
}
