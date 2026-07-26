import { getStore } from '@gradient/db';
import { forbidden, isAdmin } from '@/lib/admin';
import { bootstrap, resetBootstrap } from '@/lib/bootstrap';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Wipe local state and re-bootstrap.
 *
 * This exists because of a genuine footgun: the file-backed store keeps its data
 * in process memory, so deleting `.cache/store.json` while the server is running
 * does nothing — the next write simply recreates it from memory. Before this
 * route, a clean slate meant restarting the dashboard, which is not something you
 * want to discover mid-demo.
 *
 * Refuses to run in production. A reset endpoint reachable on a deployed instance
 * is a data-loss button, admin token or not.
 */
export async function POST(request: Request): Promise<Response> {
  if (!isAdmin(request)) return forbidden();

  if (process.env.NODE_ENV === 'production') {
    return Response.json(
      { error: 'refused_in_production', message: 'reset is a local-development affordance only' },
      { status: 403 },
    );
  }

  const store = getStore();
  if (!store.reset) {
    return Response.json({ error: 'store_not_resettable', store: store.kind }, { status: 501 });
  }

  await store.reset();
  // Re-run bootstrap from scratch so the tenant, registry, and constraints exist
  // again immediately rather than on the next incidental request.
  resetBootstrap();
  await bootstrap();

  return Response.json({ ok: true, store: store.kind });
}
