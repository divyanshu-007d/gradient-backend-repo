import { z } from 'zod';
import { ClusterArchetype, Iso, Pattern, SurfaceType, VariationAxis } from './primitives.js';

/**
 * The Pattern Ledger — ARCHITECTURE § Moat, DECISIONS D-12.
 *
 * AGGREGATES, NOT ANECDOTES. A cell is a posterior plus counts plus
 * heterogeneity. No tenant's tree, copy, or event rows are stored here, so the
 * cross-tenant pooling boundary is structural rather than a policy promise:
 * there is no query that returns another customer's content, because that
 * content was never written.
 *
 * The type enforces it. There is no tenant_id and no free-text field on a cell.
 */

/**
 * `mixed` exists because a cell seeded with simulated priors and then updated by a
 * real experiment is neither. Relabelling it `observed` would let simulated
 * evidence launder itself into a claim about reality, and leaving it `simulated`
 * would understate a genuine outcome. Both are worse than saying so.
 */
export const LedgerSource = z.enum(['observed', 'simulated', 'mixed']);
export type LedgerSource = z.infer<typeof LedgerSource>;

export const LedgerCell = z
  .object({
    surface_type: SurfaceType,
    cluster_archetype: ClusterArchetype,
    variation_axis: VariationAxis,
    pattern: Pattern,
    posterior_mean: z.number(),
    posterior_sd: z.number().nonnegative(),
    n_experiments: z.number().int().nonnegative(),
    n_sessions: z.number().int().nonnegative(),
    /** Between-tenant variance. Controls how much a thin cell may borrow. */
    heterogeneity: z.number().nonnegative(),
    /** Simulated rows are labelled in the schema, not just in the UI. */
    source: LedgerSource,
    updated_at: Iso,
  })
  .strict();
export type LedgerCell = z.infer<typeof LedgerCell>;

export function ledgerKey(cell: {
  surface_type: string;
  cluster_archetype: string;
  variation_axis: string;
  pattern: string;
}): string {
  return [cell.surface_type, cell.cluster_archetype, cell.variation_axis, cell.pattern].join('|');
}

/** The prior handed to the Outcome Predictor and to the bandit. */
export const LedgerPrior = z
  .object({
    mean: z.number(),
    sd: z.number().nonnegative(),
    n_experiments: z.number().int().nonnegative(),
    n_sessions: z.number().int().nonnegative(),
    /** How much of the parent cell's strength was borrowed, 0–1. */
    shrinkage: z.number().min(0).max(1),
    source: LedgerSource,
  })
  .strict();
export type LedgerPrior = z.infer<typeof LedgerPrior>;

/** Prior for an unseen cell: centred on nothing, wide, and honest about it. */
export const UNINFORMATIVE_PRIOR: LedgerPrior = {
  mean: 0,
  sd: 0.15,
  n_experiments: 0,
  n_sessions: 0,
  shrinkage: 1,
  source: 'mixed',
};

/**
 * Hierarchical shrinkage. A thin cell borrows strength from its parent (same
 * axis, any archetype), and `heterogeneity` controls how much.
 *
 * High heterogeneity means the pooled prior is weak evidence for any individual
 * tenant, and the predictor is TOLD so rather than being allowed to over-trust
 * it. That is the point of carrying the number at all.
 */
export function shrinkToParent(
  cell: Pick<LedgerCell, 'posterior_mean' | 'posterior_sd' | 'n_experiments' | 'n_sessions' | 'source'> | null,
  parent: { mean: number; sd: number; n_experiments: number; heterogeneity: number } | null,
): LedgerPrior {
  if (!cell && !parent) return UNINFORMATIVE_PRIOR;

  if (!cell && parent) {
    const trust = 1 / (1 + parent.heterogeneity);
    return {
      mean: parent.mean * trust,
      sd: Math.max(parent.sd, 0.05) / Math.max(trust, 0.15),
      n_experiments: 0,
      n_sessions: 0,
      shrinkage: 1,
      source: 'mixed',
    };
  }

  const c = cell!;
  if (!parent) {
    return {
      mean: c.posterior_mean,
      sd: Math.max(c.posterior_sd, 0.02),
      n_experiments: c.n_experiments,
      n_sessions: c.n_sessions,
      shrinkage: 0,
      source: c.source,
    };
  }

  // More own evidence ⇒ less borrowing. More heterogeneity ⇒ less borrowing.
  const ownWeight = c.n_experiments / (c.n_experiments + 1 + parent.heterogeneity * 4);
  const shrinkage = 1 - ownWeight;
  const trust = 1 / (1 + parent.heterogeneity);
  return {
    mean: ownWeight * c.posterior_mean + shrinkage * parent.mean * trust,
    sd: Math.max(ownWeight * c.posterior_sd + shrinkage * Math.max(parent.sd, 0.05), 0.02),
    n_experiments: c.n_experiments,
    n_sessions: c.n_sessions,
    shrinkage,
    source: c.source === 'observed' ? 'mixed' : c.source,
  };
}

/**
 * Conjugate-ish normal update of a cell from one completed experiment. Keeps the
 * ledger an aggregate: we fold in an effect size and counts, never a payload.
 */
export function updateCell(
  prev: LedgerCell | null,
  observation: {
    surface_type: z.infer<typeof SurfaceType>;
    cluster_archetype: z.infer<typeof ClusterArchetype>;
    variation_axis: z.infer<typeof VariationAxis>;
    pattern: z.infer<typeof Pattern>;
    lift: number;
    lift_sd: number;
    sessions: number;
    at: string;
  },
): LedgerCell {
  const obsPrecision = 1 / Math.max(observation.lift_sd ** 2, 1e-6);

  if (!prev) {
    return {
      surface_type: observation.surface_type,
      cluster_archetype: observation.cluster_archetype,
      variation_axis: observation.variation_axis,
      pattern: observation.pattern,
      posterior_mean: observation.lift,
      posterior_sd: Math.max(observation.lift_sd, 0.02),
      n_experiments: 1,
      n_sessions: observation.sessions,
      heterogeneity: 0,
      source: 'observed',
      updated_at: observation.at,
    };
  }

  const priorPrecision = 1 / Math.max(prev.posterior_sd ** 2, 1e-6);
  const precision = priorPrecision + obsPrecision;
  const mean = (prev.posterior_mean * priorPrecision + observation.lift * obsPrecision) / precision;
  const sd = Math.sqrt(1 / precision);

  // Running spread of observed effects — this is the heterogeneity signal.
  const n = prev.n_experiments + 1;
  const spread = Math.abs(observation.lift - prev.posterior_mean);
  const heterogeneity = (prev.heterogeneity * (n - 1) + spread) / n;

  return {
    ...prev,
    posterior_mean: mean,
    posterior_sd: Math.max(sd, 0.01),
    n_experiments: n,
    n_sessions: prev.n_sessions + observation.sessions,
    heterogeneity,
    // A real outcome folded into a seeded cell makes it `mixed`, permanently. The
    // simulated evidence is still in there and the label has to keep saying so.
    source: prev.source === 'observed' ? 'observed' : 'mixed',
    updated_at: observation.at,
  };
}
