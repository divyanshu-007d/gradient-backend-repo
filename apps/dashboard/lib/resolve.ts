import { getStore } from '@gradient/db';
import {
  type ClusterArchetype,
  type ComponentTree,
  type CompositionManifest,
  type DeclaredSurface,
  type GrowthContract,
  currentState,
  isServable,
} from '@gradient/schema';

/**
 * Artifact resolution.
 *
 * The property this function exists to guarantee: NOTHING is served unless its
 * arm is LIVE, and "LIVE" is only ever the result of a recorded gate transition.
 * A candidate with no transitions folds to PROPOSED, which is not servable, so
 * forgetting to configure the gate leaves the system safe rather than open.
 *
 * Every failure path returns `manifest: null`, which the SDK and the React
 * wrapper both render as the developer's declared order.
 */

export interface Resolution {
  manifest: CompositionManifest | null;
  trees: Record<string, ComponentTree>;
  token_classes: Record<string, string>;
  archetype: ClusterArchetype | null;
  arm_id: string | null;
  /** Why nothing was served. Surfaced for debugging, not for the SDK's logic. */
  reason: string;
}

/** Deterministic session→arm hash. Sticky by construction, no state required. */
function bucketFor(sessionId: string, experimentId: string): number {
  const input = `${sessionId}:${experimentId}`;
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return ((hash >>> 0) % 10000) / 10000;
}

function tokenClasses(contract: GrowthContract | null): Record<string, string> {
  const tokens = contract?.brand_constraints.tokens ?? {};
  // Only tokens the brand declares can resolve to a class. An unknown token from
  // the generator is dropped rather than passed through as arbitrary CSS.
  return Object.fromEntries(Object.entries(tokens).filter(([, v]) => typeof v === 'string'));
}

export async function resolveSurfaceArtifacts(input: {
  tenantId: string;
  sessionId: string;
  declared: DeclaredSurface;
  surfaceType: string;
}): Promise<Resolution> {
  const store = getStore();
  const contract = await store.activeContract(input.tenantId);
  const base: Omit<Resolution, 'reason'> = {
    manifest: null,
    trees: {},
    token_classes: tokenClasses(contract),
    archetype: null,
    arm_id: null,
  };

  // Register (or refresh) the declared region set. This is also how the server
  // learns the fallback order it must validate every manifest against.
  await store.registerSurface(input.tenantId, input.declared, input.surfaceType);

  const assignment = await store.latestAssignment(input.tenantId, input.sessionId);
  const archetype = assignment?.archetype ?? null;

  const live = await store.liveExperimentForSurface(input.tenantId, input.declared.surface_id);
  if (!live) {
    return { ...base, archetype, reason: 'no_live_experiment' };
  }

  // Permanent holdback: a slice of traffic that never receives Gradient changes,
  // for the life of the contract. It is what makes measured uplift measurable.
  const roll = bucketFor(input.sessionId, live.experiment.experiment_id);
  if (roll < live.experiment.holdback_pct) {
    return { ...base, archetype, reason: 'holdback' };
  }

  // Allocate within the non-holdback range, weighted by current allocation.
  const scale = 1 - live.experiment.holdback_pct;
  const position = (roll - live.experiment.holdback_pct) / (scale || 1);
  let cursor = 0;
  let chosen = live.arms.find((a) => a.is_control) ?? live.arms[0];
  for (const arm of live.arms) {
    cursor += arm.allocation;
    if (position <= cursor) {
      chosen = arm;
      break;
    }
  }
  if (!chosen) return { ...base, archetype, reason: 'no_arms' };

  // Control serves declared order. Nothing to fetch, nothing to validate.
  if (chosen.is_control || !chosen.candidate_id) {
    return { ...base, archetype, arm_id: chosen.arm_id, reason: 'control' };
  }

  const candidate = await store.candidateById(input.tenantId, chosen.candidate_id);
  if (!candidate) return { ...base, archetype, arm_id: chosen.arm_id, reason: 'candidate_missing' };

  // ── The gate check. This is the unskippable-by-omission property. ──────────
  const transitions = await store.transitionsFor(input.tenantId, candidate.candidate_id);
  const state = currentState(transitions);
  if (!isServable(state)) {
    return { ...base, archetype, arm_id: chosen.arm_id, reason: `gate_state_${state}` };
  }

  if (candidate.kind === 'composition') {
    const manifest =
      (await store.manifestForArm(
        input.tenantId,
        input.declared.surface_id,
        input.declared.viewport,
        chosen.arm_id,
      )) ?? candidate.manifest;
    if (!manifest) return { ...base, archetype, arm_id: chosen.arm_id, reason: 'manifest_missing' };
    return { ...base, manifest, archetype, arm_id: chosen.arm_id, reason: 'live_composition' };
  }

  if (candidate.kind === 'content' && candidate.tree && candidate.region_id) {
    // Content control only where the developer opted in. A tree for a region that
    // is not content-owned is refused here, not silently applied.
    if (!input.declared.content_owned.includes(candidate.region_id)) {
      return { ...base, archetype, arm_id: chosen.arm_id, reason: 'region_not_content_owned' };
    }
    return {
      ...base,
      trees: { [candidate.region_id]: candidate.tree },
      archetype,
      arm_id: chosen.arm_id,
      reason: 'live_content',
    };
  }

  return { ...base, archetype, arm_id: chosen.arm_id, reason: 'candidate_incomplete' };
}
