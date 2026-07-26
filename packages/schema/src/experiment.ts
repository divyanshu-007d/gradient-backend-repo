import { z } from 'zod';
import { ClusterArchetype, Iso, SurfaceId } from './primitives.js';

/**
 * Experimentation — ARCHITECTURE § Experimentation and § Statistical honesty.
 *
 * Fixed horizon or prior-seeded bandit. Never indefinite. Minimum sample per
 * cluster-arm cell before a decision is offered — a cell below minimum reports
 * "not yet decidable" rather than a p-value, which removes the temptation to
 * peek rather than merely documenting it.
 */

export const AllocationMode = z.enum(['fixed_horizon', 'bandit']);
export type AllocationMode = z.infer<typeof AllocationMode>;

/** Pooled = 2 cells. Clustered = 3 clusters × 2 arms = 6 cells. */
export const AnalysisUnit = z.enum(['pooled', 'clustered']);
export type AnalysisUnit = z.infer<typeof AnalysisUnit>;

export const Arm = z
  .object({
    arm_id: z.string().uuid(),
    experiment_id: z.string().uuid(),
    /** null candidate = control, i.e. declared order / declared children. */
    candidate_id: z.string().uuid().nullable(),
    label: z.string().min(1).max(60),
    is_control: z.boolean(),
    /** Current traffic share, 0–1. Moves under the bandit. */
    allocation: z.number().min(0).max(1),
  })
  .strict();
export type Arm = z.infer<typeof Arm>;

export const Experiment = z
  .object({
    experiment_id: z.string().uuid(),
    contract_id: z.string().uuid(),
    diagnosis_id: z.string().uuid(),
    surface_id: SurfaceId,
    analysis_unit: AnalysisUnit,
    mode: AllocationMode,
    goal_metric: z.string().min(1).max(80),
    horizon_days: z.number().int().min(1).max(60),
    /** Permanent holdback. Never receives Gradient changes, for the contract's life. */
    holdback_pct: z.number().min(0).max(0.5),
    started_at: Iso,
    ends_at: Iso,
    stopped_at: Iso.nullable().default(null),
  })
  .strict();
export type Experiment = z.infer<typeof Experiment>;

export const CellStat = z
  .object({
    experiment_id: z.string().uuid(),
    arm_id: z.string().uuid(),
    /** null when analysis_unit is 'pooled'. */
    archetype: ClusterArchetype.nullable(),
    sessions: z.number().int().nonnegative(),
    conversions: z.number().int().nonnegative(),
    /** Guardrail numerator/denominator, tracked alongside the goal. */
    guardrail_sessions: z.number().int().nonnegative().default(0),
    guardrail_conversions: z.number().int().nonnegative().default(0),
    updated_at: Iso,
  })
  .strict();
export type CellStat = z.infer<typeof CellStat>;

export const Decidability = z.enum(['not_yet_decidable', 'decidable', 'decided']);
export type Decidability = z.infer<typeof Decidability>;

export const CellReadout = z
  .object({
    archetype: ClusterArchetype.nullable(),
    arm_id: z.string().uuid(),
    sessions: z.number().int().nonnegative(),
    rate: z.number().min(0).max(1),
    /** Sessions needed per cell for the configured MDE. Shown on screen. */
    required_n: z.number().int().nonnegative(),
    status: Decidability,
  })
  .strict();
export type CellReadout = z.infer<typeof CellReadout>;

/** Floor below which we refuse to report anything, regardless of MDE math. */
export const MIN_SESSIONS_PER_CELL = 200;

/**
 * Two-proportion sample size, 80% power, α=0.05 two-sided.
 *
 * This is the arithmetic we publish rather than hide: a 10% relative lift on a
 * 5% baseline lands at roughly 25–30k sessions per cell, and 3 clusters × 2 arms
 * is 6 of them. Most companies who need this product do not have that traffic
 * in a 10–15 day window.
 */
export function requiredSamplePerCell(baselineRate: number, relativeLift: number): number {
  const p1 = Math.min(Math.max(baselineRate, 0.0001), 0.9999);
  const p2 = Math.min(Math.max(p1 * (1 + relativeLift), 0.0001), 0.9999);
  const zAlpha = 1.959963985; // two-sided 0.05
  const zBeta = 0.841621234; // 80% power
  const pBar = (p1 + p2) / 2;
  const numerator =
    zAlpha * Math.sqrt(2 * pBar * (1 - pBar)) + zBeta * Math.sqrt(p1 * (1 - p1) + p2 * (1 - p2));
  const delta = Math.abs(p2 - p1);
  if (delta === 0) return Number.POSITIVE_INFINITY;
  return Math.ceil((numerator / delta) ** 2);
}

export function decidability(sessions: number, requiredN: number): Decidability {
  if (sessions < Math.max(MIN_SESSIONS_PER_CELL, requiredN)) return 'not_yet_decidable';
  return 'decidable';
}

/** Guardrail breach check. A breach drives the gate to REVERTED without a human. */
export function guardrailBreached(
  controlRate: number,
  variantRate: number,
  direction: 'increase' | 'decrease',
  rollbackThreshold: number,
): boolean {
  if (controlRate === 0) return false;
  const relative = (variantRate - controlRate) / controlRate;
  return direction === 'increase' ? relative <= -rollbackThreshold : relative >= rollbackThreshold;
}
