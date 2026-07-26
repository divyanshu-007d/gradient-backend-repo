import { z } from 'zod';
import { Viewport } from './primitives.js';

/**
 * A redesign proposal for a site Gradient has only ever crawled.
 *
 * This is the answer to "you found a problem — what would you do about it?" on a
 * site with no SDK, and the honesty constraints are unusually tight, so they live
 * in the types rather than in a caption.
 *
 * Three things this deliberately is NOT:
 *
 * 1. **Not applied.** Nothing is shipped to the crawled site. There is no SDK, no
 *    render path, and no permission. `applicable` records what would be needed.
 * 2. **Not a pixel mock of their page.** The before/after images are Gradient's own
 *    render of the content it extracted, not their CSS. Rendering their stylesheet
 *    and calling the result a mock would be presenting a screenshot of a guess.
 *    Both images come from the SAME renderer, which is what makes the comparison
 *    fair — the difference between them is only the change being proposed.
 * 3. **Not measured.** No experiment ran. The expected effect is the leak's
 *    opportunity interval, carried across unchanged rather than re-estimated into
 *    something that sounds more confident.
 */

/** What happens to one region in the proposal. */
export const RegionPlan = z
  .object({
    region_id: z.string().min(1).max(160),
    /** Human-readable name for the region, from its heading or CTA text. */
    label: z.string().max(200),
    /** Where it sits now, 0-based, in the crawled document. */
    from_index: z.number().int(),
    /** Where the proposal puts it. -1 means hidden. */
    to_index: z.number().int(),
    action: z.enum(['moved_up', 'moved_down', 'unchanged', 'hidden', 'rewritten', 'added']),
    /** New copy, when this is a content change. Null for pure reordering. */
    new_copy: z.string().max(400).nullable().default(null),
    /** Why, in one sentence a non-designer can evaluate. */
    reason: z.string().max(400),
  })
  .strict();
export type RegionPlan = z.infer<typeof RegionPlan>;

/** What the model is allowed to return. Quantities are not on this list. */
export const RedesignPlan = z
  .object({
    /** One line on the intent of the whole change. */
    summary: z.string().min(1).max(400),
    /** The proposed region order, by region_id. */
    order: z.array(z.string().max(160)).max(60),
    /** Regions to hide. */
    hidden: z.array(z.string().max(160)).max(20).default([]),
    /** Copy rewrites, keyed by region_id. */
    copy: z.record(z.string(), z.string().max(400)).default({}),
    /** A region duplicated lower down the page — the "second chance" pattern. */
    repeat_cta_after: z.string().max(160).nullable().default(null),
    /** Per-region justification. */
    reasons: z.record(z.string(), z.string().max(400)).default({}),
  })
  .strict();
export type RedesignPlan = z.infer<typeof RedesignPlan>;

/**
 * Permissive envelope, same pattern as generation and scan: parse loosely, then
 * coerce in code. A model that adds a key should not cost us the whole proposal.
 */
export const RedesignEnvelope = z
  .object({
    summary: z.string().optional(),
    order: z.array(z.string()).optional(),
    hidden: z.array(z.string()).optional(),
    copy: z.record(z.string(), z.string()).optional(),
    repeat_cta_after: z.string().nullable().optional(),
    reasons: z.record(z.string(), z.string()).optional(),
  })
  .passthrough();

/** Whether this proposal could actually be shipped, and what it would take. */
export const Applicability = z
  .object({
    /** Always false for a crawled site: there is no render path on it. */
    applicable: z.literal(false),
    /** What would have to change for it to become applicable. */
    requires: z.string().max(400),
  })
  .strict();
export type Applicability = z.infer<typeof Applicability>;

export const RedesignProposal = z
  .object({
    redesign_id: z.string().uuid(),
    scan_id: z.string().uuid(),
    url: z.string().url(),
    surface_id: z.string().max(120),
    /** The leak this addresses, so a proposal is never free-floating advice. */
    leak_id: z.string().max(120).nullable().default(null),
    leak_title: z.string().max(300).nullable().default(null),
    summary: z.string().max(400),
    plan: z.array(RegionPlan),
    /** Order before and after, so the change is readable without the diagram. */
    order_before: z.array(z.string().max(160)),
    order_after: z.array(z.string().max(160)),
    /**
     * Wireframes from Gradient's own renderer: the crawled content as-is, and the
     * same content rearranged. Same renderer both sides, by design.
     */
    screenshots_before: z.record(Viewport, z.string()).default({}),
    screenshots_after: z.record(Viewport, z.string()).default({}),
    /** Measured on the AFTER render: where the primary action lands per viewport. */
    cta_position: z
      .array(
        z
          .object({
            viewport: Viewport,
            viewport_height: z.number().int(),
            before_px: z.number().nullable(),
            after_px: z.number().nullable(),
          })
          .strict(),
      )
      .default([]),
    /** Carried from the leak, never re-estimated upward. */
    expected_effect: z
      .object({ point: z.number(), low: z.number(), high: z.number(), basis: z.string().max(60) })
      .strict()
      .nullable()
      .default(null),
    /** The proposal went through the same validation chain as generated output. */
    validation: z
      .object({
        passed: z.boolean(),
        /** Rejections, by stage, if the model proposed something disallowed. */
        rejections: z.array(z.object({ stage: z.string(), code: z.string(), message: z.string() }).strict()),
        /** Regions the inferred registry refused to touch. */
        protected_regions: z.array(z.string().max(160)).default([]),
      })
      .strict(),
    applicability: Applicability,
    provider: z.string().max(60),
    rendered: z.boolean(),
    created_at: z.string(),
    ms: z.number().nonnegative(),
  })
  .strict();
export type RedesignProposal = z.infer<typeof RedesignProposal>;
