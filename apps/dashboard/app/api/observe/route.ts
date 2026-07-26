import { getStore } from '@gradient/db';
import { ComponentTree } from '@gradient/schema';
import { z } from 'zod';
import { authFailureBody, authenticate } from '@/lib/auth';
import { bootstrap } from '@/lib/bootstrap';
import { corsHeaders, json, preflight } from '@/lib/cors';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Tier 0 observation upload.
 *
 * This is the endpoint that makes a zero-migration install useful: a
 * `dom_derived` tree with the observed document order and geometry of each block.
 * It is how we can say a CTA renders at 1,240px on an 844px viewport before the
 * customer has declared a single region.
 */
const Body = z
  .object({
    key: z.string().min(3).max(80),
    session: z.object({ session_id: z.string().uuid() }).passthrough(),
    tree: ComponentTree,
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
  if (!auth.ok) return json(authFailureBody(auth), { status: auth.status, headers });

  const parsed = Body.safeParse(raw);
  if (!parsed.success) {
    return json(
      { error: 'validation_failed', rejected: parsed.error.issues.slice(0, 10) },
      { status: 422, headers },
    );
  }

  // Observation is read-only data about the customer's own page, so a bad tree is
  // dropped rather than retried. It will be re-observed on the next pageview.
  if (parsed.data.tree.provenance !== 'dom_derived') {
    return json({ error: 'provenance_must_be_dom_derived' }, { status: 422, headers });
  }

  await getStore().saveTree(auth.tenant.tenant_id, parsed.data.tree);
  return json({ ok: true, fingerprint: parsed.data.tree.fingerprint }, { headers });
}
