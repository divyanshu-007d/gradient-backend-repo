import { getStore } from '@gradient/db';
import { applyGateAction, gateStateFor } from '@gradient/engine';
import { GateAction } from '@gradient/schema';
import { z } from 'zod';
import { forbidden, isAdmin } from '@/lib/admin';
import { DEMO_TENANT_ID, bootstrap } from '@/lib/bootstrap';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const Body = z
  .object({
    candidate_id: z.string().uuid(),
    action: GateAction,
    /** Who did this. `system:*` actors are held to the autonomy rules. */
    actor: z.string().min(1).max(80),
    reason: z.string().max(400).optional(),
    experiment_id: z.string().uuid().nullable().optional(),
  })
  .strict();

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

  const result = await applyGateAction({
    tenantId: DEMO_TENANT_ID,
    candidateId: parsed.data.candidate_id,
    action: parsed.data.action,
    actor: parsed.data.actor,
    ...(parsed.data.reason !== undefined ? { reason: parsed.data.reason } : {}),
    ...(parsed.data.experiment_id !== undefined ? { experimentId: parsed.data.experiment_id } : {}),
  });

  const state = await gateStateFor(DEMO_TENANT_ID, parsed.data.candidate_id);
  const history = await getStore().transitionsFor(DEMO_TENANT_ID, parsed.data.candidate_id);

  return Response.json(
    {
      ok: result.ok,
      error: result.error,
      from: result.from,
      to: result.to,
      state,
      // The audit trail. Not a boolean — who did what, and when.
      history: history.map((t) => ({
        from: t.from_state,
        to: t.to_state,
        action: t.action,
        actor: t.actor,
        reason: t.reason,
        at: t.created_at,
      })),
    },
    { status: result.ok ? 200 : 409 },
  );
}

export async function GET(request: Request): Promise<Response> {
  if (!isAdmin(request)) return forbidden();
  await bootstrap();

  const candidateId = new URL(request.url).searchParams.get('candidate_id');
  if (!candidateId) return Response.json({ error: 'candidate_id_required' }, { status: 400 });

  return Response.json({
    // Absent history folds to PROPOSED. That default is the safety property.
    state: await gateStateFor(DEMO_TENANT_ID, candidateId),
    history: await getStore().transitionsFor(DEMO_TENANT_ID, candidateId),
  });
}
