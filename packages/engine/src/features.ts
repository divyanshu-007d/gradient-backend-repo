import {
  type IngestEvent,
  type SessionContext,
  type SessionFeatures,
  deviceScore,
  referralIntent,
} from '@gradient/schema';

/**
 * Derive the k-means feature vector from stored events.
 *
 * Features are computed from behaviour, not copied from anything the seeder
 * declared. That matters: if clustering read a persona label it would be
 * rediscovering its own input. Everything here comes from the event stream, the
 * same way it would for a real customer.
 */

/** No add-to-cart. A sentinel rather than null, because k-means needs a number. */
export const NO_ADD_SENTINEL_S = 600;

export interface SessionSummary {
  session_id: string;
  features: SessionFeatures;
  /** Event count, which gates cold-start refinement. */
  interactions: number;
  device: SessionContext['device'];
  referral: SessionContext['referral'];
  reachedCta: boolean;
  addedToCart: boolean;
  beganCheckout: boolean;
  purchased: boolean;
  firstSeen: number;
  lastSeen: number;
  surfaces: Set<string>;
}

export function summarizeSessions(
  sessions: readonly SessionContext[],
  events: readonly IngestEvent[],
): Map<string, SessionSummary> {
  const bySession = new Map<string, IngestEvent[]>();
  for (const event of events) {
    const list = bySession.get(event.session_id);
    if (list) list.push(event);
    else bySession.set(event.session_id, [event]);
  }

  const out = new Map<string, SessionSummary>();

  for (const session of sessions) {
    const own = bySession.get(session.session_id) ?? [];
    if (own.length === 0) continue;

    const times = own.map((e) => Date.parse(e.ts)).sort((a, b) => a - b);
    const first = times[0]!;
    const last = times[times.length - 1]!;

    let maxScroll = 0;
    let productViews = 1; // the landing product itself
    let usedSort = 0;
    let reachedCta = false;
    let addedToCart = false;
    let beganCheckout = false;
    let purchased = false;
    let firstAddAt: number | null = null;
    const surfaces = new Set<string>();

    for (const event of own) {
      surfaces.add(event.surface_id);
      if (typeof event.scroll_pct === 'number' && event.scroll_pct > maxScroll) {
        maxScroll = event.scroll_pct;
      }
      if (event.name === 'view' && event.semantic_id === 'listing.product_card') productViews += 1;
      if (event.name === 'click' && event.semantic_id === 'listing.sort_price') usedSort = 1;
      if (event.name === 'view' && event.semantic_id === 'pdp.cta.add_to_cart') reachedCta = true;
      if (event.name === 'add_to_cart') {
        addedToCart = true;
        const at = Date.parse(event.ts);
        if (firstAddAt === null || at < firstAddAt) firstAddAt = at;
      }
      if (event.name === 'begin_checkout') beganCheckout = true;
      if (event.name === 'purchase') purchased = true;
    }

    const features: SessionFeatures = {
      device_score: deviceScore(session.device),
      referral_intent: referralIntent(session.referral),
      duration_s: Math.max(0, (last - first) / 1000),
      product_views: productViews,
      used_sort_or_filter: usedSort,
      max_scroll_pct: maxScroll,
      time_to_first_add_s:
        firstAddAt === null ? NO_ADD_SENTINEL_S : Math.max(0, (firstAddAt - first) / 1000),
    };

    out.set(session.session_id, {
      session_id: session.session_id,
      features,
      interactions: own.length,
      device: session.device,
      referral: session.referral,
      reachedCta,
      addedToCart,
      beganCheckout,
      purchased,
      firstSeen: first,
      lastSeen: last,
      surfaces,
    });
  }

  return out;
}
