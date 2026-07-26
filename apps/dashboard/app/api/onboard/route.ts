import { getStore } from '@gradient/db';
import { commitContract, onboard } from '@gradient/engine';
import { ContractDraft, OnboardingTurn } from '@gradient/schema';
import { z } from 'zod';
import { forbidden, isAdmin } from '@/lib/admin';
import { DEMO_TENANT_ID, bootstrap } from '@/lib/bootstrap';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/**
 * Onboarding — the conversation that compiles into a Growth Contract.
 *
 * Admin-guarded, unlike `/api/scan`. The asymmetry is deliberate: a scan reads a
 * public page and changes nothing, while this writes the contract that governs
 * every downstream decision, including which elements may be changed and whether a
 * human is required. That belongs behind the operator boundary.
 *
 * The transcript is accepted and used, and then discarded: `commit` persists the
 * DRAFT, never the conversation. Everything downstream reads the contract.
 */
const Body = z
  .object({
    action: z.enum(['turn', 'commit']).default('turn'),
    /** The conversation so far. Empty means "open with an inference". */
    turns: z.array(OnboardingTurn).max(40).default([]),
    /** Seed the inference from a stored scan, for the Path A → Path B handoff. */
    scan_id: z.string().uuid().optional(),
    /** Required for `commit`: the draft the operator actually saw and approved. */
    draft: ContractDraft.optional(),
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
  const body = parsed.data;
  const store = getStore();

  if (body.action === 'commit') {
    /**
     * Commit the draft the operator saw, not a re-derived one.
     *
     * Re-running inference at commit time could produce a contract that differs
     * from the one on screen — the operator would be approving one thing and
     * getting another. So the draft is required in the request and validated here.
     */
    if (!body.draft) {
      return Response.json(
        { error: 'draft_required', hint: 'commit the draft the operator approved, not a re-derived one' },
        { status: 422 },
      );
    }

    try {
      const contract = await commitContract({ tenantId: DEMO_TENANT_ID, draft: body.draft });
      const registry = await store.registryFor(DEMO_TENANT_ID);
      return Response.json({
        committed: true,
        contract,
        // Proof that overrides were applied rather than merely recorded.
        registry_applied: contract.registry_overrides.map((override) => ({
          semantic_id: override.semantic_id,
          requested_tier: override.tier,
          actual_tier: registry.find((entry) => entry.semantic_id === override.semantic_id)?.tier ?? 'missing',
        })),
      });
    } catch (error) {
      return Response.json({ error: 'contract_invalid', reason: (error as Error).message }, { status: 422 });
    }
  }

  const scan = body.scan_id ? await store.scanById(body.scan_id) : null;
  if (body.scan_id && !scan) {
    return Response.json({ error: 'scan_not_found' }, { status: 404 });
  }

  try {
    const result = await onboard({ tenantId: DEMO_TENANT_ID, turns: body.turns, scan });
    return Response.json({
      reply: result.reply,
      draft: result.draft,
      ready_to_commit: result.ready_to_commit,
      provider: result.provider,
      /** Surfaced so the UI can show what was inferred versus asked. */
      provenance: {
        inferred: result.draft.inferred_fields,
        confirmed: result.draft.confirmed_fields,
        asked: result.draft.open_questions,
      },
    });
  } catch (error) {
    return Response.json(
      {
        error: 'onboarding_failed',
        reason: (error as Error).message,
        hint: 'retry, or set GRADIENT_FIXTURES=1 to run onboarding from disk fixtures',
      },
      { status: 502 },
    );
  }
}

/** The current contract, for the dashboard to read. */
export async function GET(request: Request): Promise<Response> {
  if (!isAdmin(request)) return forbidden();
  await bootstrap();
  const contract = await getStore().activeContract(DEMO_TENANT_ID);
  return Response.json({ contract });
}
