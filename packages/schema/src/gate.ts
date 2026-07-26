import { z } from 'zod';
import { Iso } from './primitives.js';

/**
 * The approval gate — ARCHITECTURE § Safety, DECISIONS D-21.
 *
 * An explicit state machine persisted as transitions, not a boolean. A boolean
 * has no history and no actor, and cannot distinguish "a human approved this"
 * from "a migration defaulted it to true".
 */

export const GateState = z.enum(['PROPOSED', 'APPROVED', 'LIVE', 'PROMOTED', 'REVERTED', 'REJECTED']);
export type GateState = z.infer<typeof GateState>;

export const GateAction = z.enum(['approve', 'reject', 'launch', 'promote', 'rollback']);
export type GateAction = z.infer<typeof GateAction>;

const TRANSITIONS: Record<GateAction, { from: GateState[]; to: GateState }> = {
  approve: { from: ['PROPOSED'], to: 'APPROVED' },
  reject: { from: ['PROPOSED'], to: 'REJECTED' },
  launch: { from: ['APPROVED'], to: 'LIVE' },
  promote: { from: ['LIVE'], to: 'PROMOTED' },
  rollback: { from: ['LIVE'], to: 'REVERTED' },
};

export const TERMINAL_STATES: GateState[] = ['PROMOTED', 'REVERTED', 'REJECTED'];

/**
 * The default is PROPOSED, and that is the entire safety property. A candidate
 * with no gate record is PROPOSED *by definition* — there is no code path from
 * generation to LIVE. Forgetting to configure the gate leaves the system safe
 * rather than open, which is the opposite of how most safety features fail.
 */
export const INITIAL_STATE: GateState = 'PROPOSED';

export const GateTransition = z
  .object({
    transition_id: z.string().uuid(),
    candidate_id: z.string().uuid(),
    experiment_id: z.string().uuid().nullable(),
    from_state: GateState,
    to_state: GateState,
    action: GateAction,
    /** A human id, or 'system:guardrail_watcher' for automatic rollback. */
    actor: z.string().min(1).max(80),
    reason: z.string().max(400).nullable().default(null),
    created_at: Iso,
  })
  .strict();
export type GateTransition = z.infer<typeof GateTransition>;

export const SYSTEM_ACTOR_GUARDRAIL = 'system:guardrail_watcher';

export function canTransition(from: GateState, action: GateAction): boolean {
  return TRANSITIONS[action].from.includes(from);
}

export function nextState(from: GateState, action: GateAction): GateState {
  const rule = TRANSITIONS[action];
  if (!rule.from.includes(from)) {
    throw new Error(`illegal gate transition: cannot ${action} from ${from}`);
  }
  return rule.to;
}

/** Fold a transition log into the current state. Absent log ⇒ PROPOSED. */
export function currentState(transitions: readonly GateTransition[]): GateState {
  if (transitions.length === 0) return INITIAL_STATE;
  const sorted = [...transitions].sort((a, b) => a.created_at.localeCompare(b.created_at));
  return sorted[sorted.length - 1]!.to_state;
}

/**
 * The resolvers call this before serving anything. Only LIVE arms render.
 * Everything else falls back to declared order / declared children.
 */
export function isServable(state: GateState): boolean {
  return state === 'LIVE' || state === 'PROMOTED';
}
