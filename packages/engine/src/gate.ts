import { getStore } from '@gradient/db';
import {
  type GateAction,
  type GateState,
  type GateTransition,
  SYSTEM_ACTOR_GUARDRAIL,
  canTransition,
  currentState,
  nextState,
  resolveAutonomy,
} from '@gradient/schema';

/**
 * The approval gate — ARCHITECTURE § Safety, DECISIONS D-21.
 *
 * The property this module exists to guarantee: THERE IS NO CODE PATH FROM
 * GENERATION TO LIVE. A candidate with no transitions folds to `PROPOSED`, which
 * the resolvers refuse to serve. Misconfiguration, a forgotten setting, or a
 * partial deploy all fail CLOSED — which is the opposite of how most safety
 * features behave when somebody forgets to switch them on.
 */

export interface GateResult {
  ok: boolean;
  from: GateState;
  to: GateState | null;
  transition: GateTransition | null;
  error: string | null;
}

export interface GateRequest {
  tenantId: string;
  candidateId: string;
  action: GateAction;
  actor: string;
  reason?: string;
  experimentId?: string | null;
}

export async function applyGateAction(request: GateRequest): Promise<GateResult> {
  const store = getStore();

  const candidate = await store.candidateById(request.tenantId, request.candidateId);
  if (!candidate) {
    return { ok: false, from: 'PROPOSED', to: null, transition: null, error: 'candidate_not_found' };
  }

  // A candidate the validation chain rejected can never be approved. Otherwise the
  // gate becomes a way to override the registry by hand.
  if (candidate.status === 'rejected' && request.action === 'approve') {
    return {
      ok: false,
      from: 'PROPOSED',
      to: null,
      transition: null,
      error: `candidate was rejected by the validation chain (${candidate.rejections[0]?.code ?? 'unknown'}) and cannot be approved`,
    };
  }

  const history = await store.transitionsFor(request.tenantId, request.candidateId);
  const from = currentState(history);

  if (!canTransition(from, request.action)) {
    return {
      ok: false,
      from,
      to: null,
      transition: null,
      error: `cannot ${request.action} from ${from}`,
    };
  }

  const to = nextState(from, request.action);

  /**
   * Autonomy is checked HERE, not at generation time.
   *
   * `launch` is the moment a change becomes visible to users, so it is the moment
   * that has to answer "was a human required?". A `PROTECTED` entry always needs
   * one, and a `FREE` entry needs one unless that surface has been granted
   * AUTO_LIVE for this specific capability — composition and content are separate
   * grants, because a bad reorder is visible to everyone immediately.
   */
  if (request.action === 'launch' && request.actor.startsWith('system:')) {
    const contract = await store.activeContract(request.tenantId);
    if (!contract) {
      return { ok: false, from, to: null, transition: null, error: 'no_active_contract' };
    }

    const target = candidate.region_id ?? candidate.touched[0] ?? '';
    const level = resolveAutonomy(contract, target, candidate.kind);
    if (level !== 'AUTO_LIVE') {
      return {
        ok: false,
        from,
        to: null,
        transition: null,
        error:
          `autonomy for ${candidate.kind} on "${target}" is ${level}; ` +
          'a human has to approve this launch',
      };
    }

    const registry = await store.registryFor(request.tenantId);
    const entry = registry.find((e) => e.semantic_id === target);
    if (entry && entry.tier !== 'FREE') {
      return {
        ok: false,
        from,
        to: null,
        transition: null,
        error: `"${target}" is ${entry.tier}; autonomy cannot bypass a non-FREE tier`,
      };
    }
  }

  const transition: GateTransition = {
    transition_id: crypto.randomUUID(),
    candidate_id: request.candidateId,
    experiment_id: request.experimentId ?? null,
    from_state: from,
    to_state: to,
    action: request.action,
    actor: request.actor,
    reason: request.reason ?? null,
    created_at: new Date().toISOString(),
  };

  await store.appendTransition(request.tenantId, transition);

  return { ok: true, from, to, transition, error: null };
}

export async function gateStateFor(tenantId: string, candidateId: string): Promise<GateState> {
  return currentState(await getStore().transitionsFor(tenantId, candidateId));
}

/** Automatic rollback. The only path that does not need a human. */
export async function rollbackAutomatically(input: {
  tenantId: string;
  candidateId: string;
  experimentId: string;
  reason: string;
}): Promise<GateResult> {
  return applyGateAction({
    tenantId: input.tenantId,
    candidateId: input.candidateId,
    action: 'rollback',
    actor: SYSTEM_ACTOR_GUARDRAIL,
    reason: input.reason,
    experimentId: input.experimentId,
  });
}
