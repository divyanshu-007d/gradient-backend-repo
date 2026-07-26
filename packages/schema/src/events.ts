import { z } from 'zod';
import {
  CharBucket,
  DeviceClass,
  Iso,
  ReferralClass,
  SemanticId,
  SurfaceId,
  Viewport,
} from './primitives.js';

/**
 * Capture — ARCHITECTURE § Capture.
 *
 * Structured events only. No session replay. Events key to SEMANTIC identity,
 * not CSS selectors, so a refactor doesn't sever the historical join.
 *
 * `.strict()` everywhere is policy, not style: unknown keys are REJECTED, not
 * stripped. A stripping validator would silently swallow an email address for
 * a week and nobody would find out. See DECISIONS D-09.
 */

export const EventName = z.enum([
  'session_start',
  'page_view',
  'view',
  'scroll_depth',
  'hover',
  'click',
  'form_focus',
  'form_complete',
  'add_to_cart',
  'begin_checkout',
  'purchase',
]);
export type EventName = z.infer<typeof EventName>;

export const IngestEvent = z
  .object({
    session_id: z.string().uuid(),
    surface_id: SurfaceId,
    semantic_id: SemanticId.nullable(),
    name: EventName,
    ts: Iso,
    viewport: Viewport,
    scroll_pct: z.number().min(0).max(100).optional(),
    value_cents: z.number().int().nonnegative().optional(),
    /** Form length bucket. Never the value. */
    char_bucket: CharBucket.optional(),
    arm_id: z.string().uuid().nullable(),
  })
  .strict();
export type IngestEvent = z.infer<typeof IngestEvent>;

/**
 * Session attributes live on the batch envelope rather than on every event.
 * Deliberately coarse: a device *class* and a referral *class*, never a raw
 * user-agent string or a full referrer URL.
 */
export const SessionContext = z
  .object({
    session_id: z.string().uuid(),
    device: DeviceClass,
    referral: ReferralClass,
    landing_surface: SurfaceId,
    /** Known returning visitor. Gates CUPED eligibility — returning users only. */
    returning: z.boolean().default(false),
    started_at: Iso,
  })
  .strict();
export type SessionContext = z.infer<typeof SessionContext>;

export const INGEST_BATCH_MIN = 1;
/** Batched 500–1000 rows in the seeder; the cap is the hard ceiling. */
export const INGEST_BATCH_MAX = 1000;

/**
 * A batch carries MANY sessions, not one.
 *
 * The SDK sends exactly one (its own), but a session produces roughly ten events,
 * so a single-session envelope caps a POST at ten rows — which makes the
 * documented 500–1000 rows per request impossible and would have pushed the
 * seeder onto a side channel. Carrying a session list keeps the seeder on the
 * real endpoint, through the real validator, at real batch sizes.
 */
export const IngestBatch = z
  .object({
    /** Publishable key. Public by construction — bounded by origin allowlist. */
    key: z.string().min(3).max(80),
    sessions: z.array(SessionContext).min(1).max(INGEST_BATCH_MAX),
    events: z.array(IngestEvent).min(INGEST_BATCH_MIN).max(INGEST_BATCH_MAX),
  })
  .strict()
  /**
   * Referential integrity, enforced at the boundary. An event whose session was
   * never declared would create a row we cannot cluster, cannot attribute to an
   * arm, and cannot explain later — so it is rejected here rather than orphaned
   * in the database.
   */
  .superRefine((batch, ctx) => {
    const declared = new Set(batch.sessions.map((session) => session.session_id));
    for (const [index, event] of batch.events.entries()) {
      if (!declared.has(event.session_id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['events', index, 'session_id'],
          message: `event references session "${event.session_id}", which this batch never declared`,
        });
        return; // one is enough to reject the batch
      }
    }
  });
export type IngestBatch = z.infer<typeof IngestBatch>;

/**
 * A rejection names the offending key. That is the whole point: the customer's
 * integration fails loudly on the first event instead of quietly for a week.
 */
export const IngestRejection = z.object({
  error: z.literal('validation_failed'),
  rejected: z.array(
    z.object({
      path: z.string(),
      code: z.string(),
      message: z.string(),
    }),
  ),
  hint: z.string(),
});
export type IngestRejection = z.infer<typeof IngestRejection>;

export const IngestAccepted = z.object({
  accepted: z.number().int().nonnegative(),
  session_id: z.string().uuid(),
});
export type IngestAccepted = z.infer<typeof IngestAccepted>;
