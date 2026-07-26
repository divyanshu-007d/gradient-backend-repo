import { DeclaredSurface } from '@gradient/schema';
import { z } from 'zod';
import { authFailureBody, authenticate } from '@/lib/auth';
import { SURFACE_TYPES, bootstrap } from '@/lib/bootstrap';
import { corsHeaders, json, preflight } from '@/lib/cors';
import { resolveSurfaceArtifacts } from '@/lib/resolve';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const Body = z
  .object({
    key: z.string().min(3).max(80),
    session: z.object({ session_id: z.string().uuid() }).passthrough(),
    surface: DeclaredSurface,
  })
  .strict();

export async function OPTIONS(request: Request): Promise<Response> {
  return preflight(request);
}

export async function POST(request: Request): Promise<Response> {
  await bootstrap();

  const origin = request.headers.get('origin');

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return json({ error: 'invalid_json' }, { status: 400, headers: await corsHeaders(origin, null) });
  }

  const claimedKey =
    raw && typeof raw === 'object' && typeof (raw as { key?: unknown }).key === 'string'
      ? (raw as { key: string }).key
      : null;
  const headers = await corsHeaders(origin, claimedKey);

  const auth = await authenticate(claimedKey, origin);
  if (!auth.ok) {
    return json(authFailureBody(auth), { status: auth.status, headers });
  }

  const parsed = Body.safeParse(raw);
  if (!parsed.success) {
    // A malformed resolve request must not break the page. Returning 200 with an
    // empty resolution makes the SDK fall back to declared order, which is the
    // same thing it would do on a timeout.
    return json(
      { manifest: null, trees: {}, token_classes: {}, archetype: null, arm_id: null, reason: 'bad_request' },
      { headers },
    );
  }

  const { surface, session } = parsed.data;

  const resolution = await resolveSurfaceArtifacts({
    tenantId: auth.tenant.tenant_id,
    sessionId: session.session_id,
    declared: surface,
    surfaceType: SURFACE_TYPES[surface.surface_id] ?? 'other',
  });

  return json(resolution, {
    headers: {
      ...headers,
      // Never cached: the answer depends on the session's arm and cluster.
      'cache-control': 'no-store',
    },
  });
}
