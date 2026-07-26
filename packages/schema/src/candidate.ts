import { z } from 'zod';
import { CompositionManifest } from './composition.js';
import { Capability, Iso, Pattern, VariationAxis } from './primitives.js';
import { ComponentTree } from './tree.js';

/**
 * Generated candidates — ARCHITECTURE § Generation.
 *
 * One candidate is one artifact of one KIND. We never generate a simultaneous
 * composition and content change for the same diagnosis: a combined win is
 * unattributable to a variation_axis and therefore unlearnable, which defeats
 * the ledger. Sequencing them is two experiments.
 */

export const CandidateKind = Capability;

/** What the LLM must return. Discriminated so the validator can branch. */
export const GeneratedCandidate = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('composition'),
      variation_axis: VariationAxis,
      pattern: Pattern,
      rationale: z.string().min(1).max(400),
      manifest: CompositionManifest.omit({ manifest_id: true, arm_id: true }),
    })
    .strict(),
  z
    .object({
      kind: z.literal('content'),
      variation_axis: VariationAxis,
      pattern: Pattern,
      rationale: z.string().min(1).max(400),
      /** Region whose interior this replaces. */
      region_id: z.string().min(1).max(120),
      tree: ComponentTree.omit({ tree_id: true, captured_at: true, observed_order: true, fingerprint: true }),
    })
    .strict(),
]);
export type GeneratedCandidate = z.infer<typeof GeneratedCandidate>;

/** The model returns a batch. N per diagnosis; 12 in the demo. */
export const GenerationResponse = z
  .object({
    candidates: z.array(GeneratedCandidate).min(1).max(24),
  })
  .strict();
export type GenerationResponse = z.infer<typeof GenerationResponse>;

export const ValidationStage = z.enum([
  'schema',
  'completeness',
  'registry_tier',
  'constraints',
  'design_lint',
]);
export type ValidationStage = z.infer<typeof ValidationStage>;

export const RejectionReason = z
  .object({
    stage: ValidationStage,
    code: z.string().min(1).max(60),
    message: z.string().min(1).max(400),
    subject: z.string().max(120).nullable().default(null),
  })
  .strict();
export type RejectionReason = z.infer<typeof RejectionReason>;

export const CandidateStatus = z.enum(['valid', 'repaired', 'rejected']);
export type CandidateStatus = z.infer<typeof CandidateStatus>;

export const Candidate = z
  .object({
    candidate_id: z.string().uuid(),
    diagnosis_id: z.string().uuid(),
    kind: CandidateKind,
    variation_axis: VariationAxis,
    pattern: Pattern,
    rationale: z.string().max(400),
    /** Exactly one of these is set, matching `kind`. */
    manifest: CompositionManifest.nullable().default(null),
    tree: ComponentTree.nullable().default(null),
    region_id: z.string().max(120).nullable().default(null),
    status: CandidateStatus,
    /** Recorded and shown in the UI. A rejection count is a feature. */
    rejections: z.array(RejectionReason).default([]),
    /** Ids the candidate would change — the input to the tier check. */
    touched: z.array(z.string()).default([]),
    created_at: Iso,
  })
  .strict();
export type Candidate = z.infer<typeof Candidate>;

/** Outcome Predictor output. A number with an interval, per DECISIONS D-13. */
export const Prediction = z
  .object({
    prediction_id: z.string().uuid(),
    candidate_id: z.string().uuid(),
    predicted_lift: z.number(),
    predicted_low: z.number(),
    predicted_high: z.number(),
    /** Ledger prior that fed the prediction, for auditability. */
    prior_mean: z.number().nullable(),
    prior_n: z.number().int().nonnegative(),
    /** Filled in after the experiment resolves. The calibration record. */
    observed_lift: z.number().nullable().default(null),
    observed_at: Iso.nullable().default(null),
    created_at: Iso,
  })
  .strict();
export type Prediction = z.infer<typeof Prediction>;
