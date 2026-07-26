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
export type BrandConstraints = z.infer<typeof BrandConstraints>;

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
  /** Fields the operator explicitly agreed to, as opposed to merely not objecting. */
  confirmed_fields: z.array(z.string()).default([]),
  /**
   * At most three, and only for what could not be inferred.
   *
   * The cap is the mechanism behind "ask last": a model with unlimited questions
   * writes a form, and onboarding stops being a conversation. If something can be
   * read off the crawl or the observed surfaces, it belongs in `inferred_fields`
   * with a default the operator can correct — not in a question.
   */
  open_questions: z.array(z.string()).max(3).default([]),
});
export type ContractDraft = z.infer<typeof ContractDraft>;

/** One turn of the onboarding conversation. */
export const OnboardingTurn = z
  .object({
    role: z.enum(['operator', 'gradient']),
    content: z.string().min(1).max(4000),
  })
  .strict();
export type OnboardingTurn = z.infer<typeof OnboardingTurn>;

/**
 * What the onboarding endpoint returns after each turn.
 *
 * `reply` is for the human; `draft` is the machine artifact. Keeping them separate
 * in the response is the same discipline as "everything downstream reads the
 * contract, never the transcript" — the prose is never load-bearing.
 */
export const OnboardingResult = z
  .object({
    reply: z.string().min(1).max(2000),
    draft: ContractDraft,
    /** True when nothing is left to ask and the draft can be committed. */
    ready_to_commit: z.boolean(),
  })
  .strict();
export type OnboardingResult = z.infer<typeof OnboardingResult>;

/** The permissive envelope, for the same reason generation and scan have one. */
export const OnboardingEnvelope = z
  .object({
    reply: z.unknown(),
    draft: z.unknown(),
  })
  .passthrough();

export function resolveAutonomy(
  contract: Pick<GrowthContract, 'autonomy_level' | 'autonomy_grants'>,
  target: string,
  capability: z.infer<typeof Capability>,
): z.infer<typeof AutonomyLevel> {
  const grant = contract.autonomy_grants.find((g) => g.target === target && g.capability === capability);
  return grant?.level ?? contract.autonomy_level;
}

// Inferred types for the contract's sub-objects. Declared here rather than inline
// so every consumer names the same type instead of restating the shape.
export type GoalMetric = z.infer<typeof GoalMetric>;
export type GuardrailMetric = z.infer<typeof GuardrailMetric>;
export type RegistryOverride = z.infer<typeof RegistryOverride>;
export type AutonomyGrant = z.infer<typeof AutonomyGrant>;
export type MetricDirection = z.infer<typeof MetricDirection>;
