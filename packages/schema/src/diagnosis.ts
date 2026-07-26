import { z } from 'zod';
import {
  Capability,
  ClusterArchetype,
  Iso,
  SemanticId,
  SurfaceId,
  VariationAxis,
} from './primitives.js';

/**
 * Diagnosis — ARCHITECTURE § Diagnosis.
 *
 * "Mobile users drop on PDP" is a dashboard finding. "71% of mobile sessions
 * never reach pdp.cta.add_to_cart, which renders at 1,240px on an 844px
 * viewport" is a work order: it names the node, the mechanism, and therefore
 * the axis to generate against.
 */

/**
 * The mechanism determines the capability, which determines what can even be
 * generated. This is what stops twelve copy variants being written for a
 * problem copy cannot fix.
 */
export const LeakMechanism = z.enum([
  'never_reached', // element is below the fold / too far down  → composition
  'reached_late', // element is reached but after intent decays → composition
  'competing_section', // something above distracts               → composition
  'not_acted_on', // seen, not clicked                         → content
  'not_understood', // seen, not trusted or not clear            → content
]);
export type LeakMechanism = z.infer<typeof LeakMechanism>;

export const MECHANISM_CAPABILITY: Record<LeakMechanism, z.infer<typeof Capability>> = {
  never_reached: 'composition',
  reached_late: 'composition',
  competing_section: 'composition',
  not_acted_on: 'content',
  not_understood: 'content',
};

export const MECHANISM_AXES: Record<LeakMechanism, z.infer<typeof VariationAxis>[]> = {
  never_reached: ['region_order', 'cta_position'],
  reached_late: ['cta_position', 'region_order'],
  competing_section: ['region_visibility', 'region_order'],
  not_acted_on: ['cta_copy', 'price_framing'],
  not_understood: ['social_proof_placement', 'price_framing'],
};

/** Opportunity is always an interval. Never a single-point number. */
export const OpportunityEstimate = z
  .object({
    /** Expected relative lift in the goal metric, e.g. 0.18 = +18%. */
    point: z.number(),
    low: z.number(),
    high: z.number(),
    basis: z.enum(['structural_heuristic', 'ledger_prior', 'blended']),
    /** Stated so the number can be argued with rather than just believed. */
    assumptions: z.array(z.string().max(200)).default([]),
  })
  .strict();
export type OpportunityEstimate = z.infer<typeof OpportunityEstimate>;

export const Diagnosis = z
  .object({
    diagnosis_id: z.string().uuid(),
    contract_id: z.string().uuid(),
    archetype: ClusterArchetype.nullable(), // null = pooled
    surface_id: SurfaceId,
    /** Funnel step that leaks, named in event terms. */
    funnel_step: z.string().min(1).max(80),
    /** Fraction of sessions lost at this step, 0–1. */
    magnitude: z.number().min(0).max(1),
    suspected_node: SemanticId.nullable(),
    mechanism: LeakMechanism,
    capability: Capability,
    /** Human-readable, and the thing the demo says out loud. */
    evidence: z.string().min(1).max(400),
    opportunity: OpportunityEstimate,
    /**
     * Ranked by detectability × impact, not impact alone. Required sample scales
     * with (1-p)/p, so a 29%-baseline metric is far cheaper to move and measure
     * than a 1.5% one.
     */
    detectability: z.number().min(0).max(1),
    priority: z.number(),
    created_at: Iso,
  })
  .strict();
export type Diagnosis = z.infer<typeof Diagnosis>;

export function capabilityFor(mechanism: LeakMechanism): z.infer<typeof Capability> {
  return MECHANISM_CAPABILITY[mechanism];
}

/**
 * Detectability from baseline rate: required n scales with (1-p)/p for a fixed
 * relative lift, so we score higher-baseline metrics as cheaper to decide.
 */
export function detectabilityFromBaseline(baselineRate: number): number {
  const p = Math.min(Math.max(baselineRate, 0.001), 0.999);
  const cost = (1 - p) / p;
  return 1 / (1 + cost / 10);
}

export function priorityScore(magnitude: number, opportunity: number, detectability: number): number {
  return magnitude * Math.abs(opportunity) * detectability;
}
