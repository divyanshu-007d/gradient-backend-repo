'use server';

import { getStore } from '@gradient/db';
import { commitContract, onboard } from '@gradient/engine';
import { ContractDraft, type OnboardingTurn } from '@gradient/schema';
import { revalidatePath } from 'next/cache';
import { DEMO_TENANT_ID, bootstrap } from '@/lib/bootstrap';

/**
 * Server actions rather than fetches to `/api/onboard`.
 *
 * The API route is admin-guarded, and the alternative — having the browser call it —
 * would mean shipping the operator token into client JavaScript, where it is
 * readable by anyone who opens devtools or any script on the page. A server action
 * runs in the same process as the engine, so the credential never leaves the server
 * and there is one less thing to leak.
 *
 * The HTTP route stays for scripted and headless use; this is the UI's path in.
 */

export interface TurnState {
  reply: string;
  draft: ContractDraft;
  ready: boolean;
  provider: string;
  error: string | null;
}

export async function onboardAction(input: {
  turns: OnboardingTurn[];
  scanId: string | null;
  /** Which site this contract governs. A server action cannot read route params. */
  tenantId?: string;
}): Promise<TurnState> {
  const tenantId = input.tenantId ?? DEMO_TENANT_ID;
  await bootstrap();
  const store = getStore();

  const scan = input.scanId ? await store.scanById(input.scanId) : null;

  try {
    const result = await onboard({ tenantId, turns: input.turns, scan });
    return {
      reply: result.reply,
      draft: result.draft,
      ready: result.ready_to_commit,
      provider: result.provider,
      error: null,
    };
  } catch (error) {
    /**
     * Return the error rather than throwing.
     *
     * A thrown server action surfaces as an opaque digest in production and takes
     * the whole transcript with it. The conversation is worth more than the turn
     * that failed, so the client keeps its state and shows what went wrong.
     */
    const fallback = await onboard({ tenantId, turns: [], scan });
    return {
      reply: fallback.reply,
      draft: fallback.draft,
      ready: false,
      provider: 'inferred',
      error: (error as Error).message,
    };
  }
}

export interface CommitState {
  committed: boolean;
  contractId: string | null;
  /** Requested versus actual tier, so the UI can prove the registry was changed. */
  registryApplied: Array<{ semantic_id: string; requested: string; actual: string }>;
  error: string | null;
}

export async function commitAction(draft: unknown, tenantIdInput?: string): Promise<CommitState> {
  const tenantId = tenantIdInput ?? DEMO_TENANT_ID;
  await bootstrap();

  // Re-validate here. The draft arrives from the client, and a client is not a
  // trusted source just because the server produced the value a moment earlier.
  const parsed = ContractDraft.safeParse(draft);
  if (!parsed.success) {
    return {
      committed: false,
      contractId: null,
      registryApplied: [],
      error: `the draft is not a valid contract: ${parsed.error.issues[0]?.message ?? 'unknown'}`,
    };
  }

  try {
    const contract = await commitContract({ tenantId, draft: parsed.data });
    const registry = await getStore().registryFor(tenantId);

    // Every panel page reads the contract, so they all need to re-render.
    /**
     * Revalidate the whole per-site subtree.
     *
     * The paths used to be top-level and are now under `/panel/[site]`, so listing
     * them individually would need the slug — which this action does not have, only
     * the tenant id. `layout` invalidates every page beneath the dynamic segment,
     * which is exactly the set of pages that read the contract.
     */
    revalidatePath('/panel/[site]', 'layout');
    revalidatePath('/panel');

    return {
      committed: true,
      contractId: contract.contract_id,
      registryApplied: contract.registry_overrides.map((override) => ({
        semantic_id: override.semantic_id,
        requested: override.tier,
        actual: registry.find((entry) => entry.semantic_id === override.semantic_id)?.tier ?? 'missing',
      })),
      error: null,
    };
  } catch (error) {
    return { committed: false, contractId: null, registryApplied: [], error: (error as Error).message };
  }
}
