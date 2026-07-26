import { getStore } from '@gradient/db';
import { IngestBatch, coldStartArchetype } from '@gradient/schema';
import { authFailureBody, authenticate } from '@/lib/auth';
import { bootstrap } from '@/lib/bootstrap';
import { corsHeaders, json, preflight } from '@/lib/cors';
import type { ZodIssue } from 'zod';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function OPTIONS(request: Request): Promise<Response> {
  return preflight(request);
}

/**
 * Turn Zod issues into a rejection that NAMES THE OFFENDING KEY.
 *
 * This is the whole point of the design. A stripping validator would accept a
 * payload containing an email address and quietly discard it — the customer could
 * ship that bug and run it for a week without anyone finding out. A rejecting
 * validator fails their integration loudly on the first event, which is the only
 * failure mode that actually protects the end user.
 */
function describe(issues: ZodIssue[]): Array<{ path: string; code: string; message: string }> {
  return issues.slice(0, 20).map((issue) => {
    // `unrecognized_keys` is the PII case: .strict() refused an extra field.
    if (issue.code === 'unrecognized_keys') {
      return {
        path: [...issue.path, ...issue.keys].join('.'),
        code: 'unrecognized_key',
        message: `key "${issue.keys.join('", "')}" is not in the event schema and was REJECTED, not stripped. Gradient never accepts fields it cannot account for.`,
      };
    }
    return {
      path: issue.path.join('.') || '(root)',
      code: issue.code,
      message: issue.message,
    };
  });
}

export async function POST(request: Request): Promise<Response> {
  await bootstrap();

  const origin = request.headers.get('origin');

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return json(
      { error: 'validation_failed', rejected: [{ path: '(body)', code: 'invalid_json', message: 'body is not JSON' }], hint: 'POST a JSON IngestBatch' },
      { status: 422, headers: await corsHeaders(origin, null) },
    );
  }

  // Read the key before validating, so an auth failure doesn't leak schema shape
  // and a schema failure still gets the right CORS headers.
  const claimedKey =
    raw && typeof raw === 'object' && typeof (raw as { key?: unknown }).key === 'string'
      ? (raw as { key: string }).key
      : null;

  const headers = await corsHeaders(origin, claimedKey);

  const auth = await authenticate(claimedKey, origin);
  if (!auth.ok) {
    return json(authFailureBody(auth), {
      status: auth.status,
      headers: auth.status === 429 ? { ...headers, 'retry-after': String(auth.retryAfterSec) } : headers,
    });
  }

  const parsed = IngestBatch.safeParse(raw);
  if (!parsed.success) {
    return json(
      {
        error: 'validation_failed',
        rejected: describe(parsed.error.issues),
        hint: 'Unknown keys are rejected, not stripped. Form events carry a char_bucket, never a value.',
      },
      { status: 422, headers },
    );
  }

  const batch = parsed.data;
  const store = getStore();
  const tenantId = auth.tenant.tenant_id;

  for (const session of batch.sessions) {
    await store.upsertSession(tenantId, session);

    // Cold-start cluster assignment from cheap proxies, recorded with history so
    // an experiment can later analyze the cluster a session held AT ASSIGNMENT
    // TIME rather than the one it drifted into afterwards.
    const existing = await store.latestAssignment(tenantId, session.session_id);
    if (!existing) {
      await store.assignCluster(tenantId, {
        session_id: session.session_id,
        archetype: coldStartArchetype({
          device: session.device,
          referral: session.referral,
          landing_surface: session.landing_surface,
        }),
        stage: 'proxy',
        assigned_at: session.started_at,
      });
    }
  }

  const accepted = await store.insertEvents(tenantId, batch.events);

  return json({ accepted, sessions: batch.sessions.length }, { headers });
}
