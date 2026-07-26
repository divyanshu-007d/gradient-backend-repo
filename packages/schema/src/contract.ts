import { z } from 'zod';
import { Capability, RegistryTier, SemanticId, SurfaceId } from './primitives.js';

/**
 * The Growth Contract — ARCHITECTURE § Onboarding, DECISIONS D-10.
 *
 * Onboarding is a chat. Its output is this. Everything downstream reads the
 * contract and never the transcript, which is what makes "why did it do that?"
 * answerable by reading one row.
 */

export const AutonomyLevel = z.enum(['PROPOSE_ONLY', 'APPROVE_TO_LIVE', 'AUTO_LIVE']);
export type AutonomyLevel = z.infer<typeof AutonomyLevel>;

export const MetricDirection = z.enum(['increase', 'decrease']);

export const GoalMetric = z
  .object({
    name: z.string().min(1).max(80),
    surface_id: SurfaceId.nullable(),
    direction: MetricDirection,
  })
  .strict();

export const GuardrailMetric = z
  .object({
    name: z.string().min(1).max(80),
    direction: MetricDirection,
    /** Relative degradation that trips auto-rollback, e.g. 0.02 = 2% worse. */
    rollback_threshold: z.number().positive().max(1),
  })
  .strict();

export const RegistryOverride = z
  .object({
    /** A semantic_id (content) or a region_id (composition). Same namespace. */
    semantic_id: SemanticId,
    tier: RegistryTier,
    governs: Capability.or(z.literal('both')).default('both'),
  })
  .strict();

export const BrandConstraints = z
  .object({
    tokens: z.record(z.string()),
    tone: z.string().max(200).nullable(),
    forbidden_claims: z.array(z.string().max(120)).default([]),
  })
  .strict();

/**
 * Autonomy is granted per surface AND per capability. A bad copy change is a
 * mild regression; a bad reorder is visible to every user immediately, and the
 * layout lint checks geometry rather than taste. So they are separate grants.
 */
export const AutonomyGrant = z
  .object({
    target: SemanticId,
    capability: Capability,
    level: AutonomyLevel,
  })
  .strict();

export const HORIZON_DAYS_MAX = 60;

export const GrowthContract = z
  .object({
    contract_id: z.string().uuid(),
    tenant_id: z.string().uuid(),
    goal_metric: GoalMetric,
    /**
     * At least one counter-metric, enforced in the schema. A user cannot omit
     * their way out of a guardrail — if they name none we propose one and they
     * must accept or replace it.
     */
    guardrail_metrics: z.array(GuardrailMetric).min(1).max(6),
    registry_overrides: z.array(RegistryOverride).default([]),
    brand_constraints: BrandConstraints,
    /** Global default. Per-surface grants in `autonomy_grants` override it. */
    autonomy_level: AutonomyLevel,
    autonomy_grants: z.array(AutonomyGrant).default([]),
    /** Capped: an experiment without an end is a decision that never gets made. */
    horizon_days: z.number().int().min(1).max(HORIZON_DAYS_MAX),
    created_at: z.string().datetime({ offset: true }),
  })
  .strict();
export type GrowthContract = z.infer<typeof GrowthContract>;

/**
 * What the onboarding chat emits before the user confirms it. Same shape minus
 * server-assigned ids, plus per-field provenance so the UI can show what was
 * inferred versus stated. "Infer first, confirm second, ask last."
 */
export const ContractDraft = GrowthContract.omit({
  contract_id: true,
  tenant_id: true,
  created_at: true,
}).extend({
  inferred_fields: z.array(z.string()).default([]),
  open_questions: z.array(z.string()).max(3).default([]),
});
export type ContractDraft = z.infer<typeof ContractDraft>;

export function resolveAutonomy(
  contract: Pick<GrowthContract, 'autonomy_level' | 'autonomy_grants'>,
  target: string,
  capability: z.infer<typeof Capability>,
): z.infer<typeof AutonomyLevel> {
  const grant = contract.autonomy_grants.find((g) => g.target === target && g.capability === capability);
  return grant?.level ?? contract.autonomy_level;
}
