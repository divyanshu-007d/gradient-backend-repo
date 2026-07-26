import type { DeviceClass, IngestEvent, ReferralClass, SessionContext } from '@gradient/schema';
import { IngestBatch } from '@gradient/schema';
import {
  FUNNEL,
  PDP_DOC_HEIGHT,
  PDP_REGION_OFFSETS_DESKTOP,
  PDP_REGION_OFFSETS_MOBILE,
  PERSONAS,
  PRODUCT_PRICES_CENTS,
  TOTAL_SESSIONS,
  VIEWPORT_HEIGHT,
  type Persona,
} from './personas.js';
import { declareSurfaces, seedObservations } from './observations.js';
import { createRng } from './rng.js';

/**
 * Seed Lumen traffic THROUGH THE REAL INGESTION PATH.
 *
 * Every row goes over HTTP to POST /api/ingest — same endpoint, same Zod
 * validator, same auth, same CORS layer the browser SDK uses. Nothing is inserted
 * directly into the store.
 *
 * That is a deliberate constraint rather than a purity exercise: if ingestion is
 * broken, seeding fails, and it fails hours before the demo instead of on stage.
 * A direct-insert seeder would happily populate a database while the endpoint the
 * demo depends on was returning 500s.
 */

const API = process.env.GRADIENT_API_ORIGIN ?? 'http://localhost:3000';
const KEY = process.env.NEXT_PUBLIC_GRADIENT_KEY ?? 'pk_lumen_demo';
const SEED = Number(process.env.GRADIENT_SEED ?? 20260726);
const BATCH_ROWS = Number(process.env.GRADIENT_SEED_BATCH ?? 800); // 500–1000
const DAYS = 14;

const rng = createRng(SEED);

interface PlannedSession {
  persona: Persona;
  device: DeviceClass;
  referral: ReferralClass;
  reachesCta: boolean;
  addsToCart: boolean;
  beginsCheckout: boolean;
  purchases: boolean;
}

/**
 * Plan every session up front with EXACT counts, then shuffle.
 *
 * Drawing each outcome from a coin flip would leave the stated rates a few tenths
 * off, and those rates get said out loud. Assigning exact counts and shuffling
 * gives the same realistic mixture with numbers that match the claim.
 */
function planSessions(): PlannedSession[] {
  const planned: PlannedSession[] = [];

  for (const persona of PERSONAS) {
    const mobileCount = Math.round(persona.sessions * persona.mobileShare);
    const devices: DeviceClass[] = [
      ...Array.from({ length: mobileCount }, (): DeviceClass => 'mobile'),
      ...Array.from({ length: persona.sessions - mobileCount }, (): DeviceClass => 'desktop'),
    ];

    // Reach is computed per-device, because the fold is what causes the failure.
    const mobileReach = Math.round(mobileCount * persona.reachRate.mobile);
    const desktopCount = persona.sessions - mobileCount;
    const desktopReach = Math.round(desktopCount * persona.reachRate.desktop);

    const mobileReachFlags = rng.shuffle([
      ...Array.from({ length: mobileReach }, () => true),
      ...Array.from({ length: mobileCount - mobileReach }, () => false),
    ]);
    const desktopReachFlags = rng.shuffle([
      ...Array.from({ length: desktopReach }, () => true),
      ...Array.from({ length: desktopCount - desktopReach }, () => false),
    ]);

    // A session that never sees the CTA cannot click it. Conversions are drawn
    // only from the sessions that reached it, which is the whole mechanism the
    // diagnosis is supposed to find.
    const totalAdds = Math.round(persona.sessions * persona.addToCartRate);
    const reachers = mobileReach + desktopReach;
    if (totalAdds > reachers) {
      throw new Error(
        `${persona.label}: ${totalAdds} adds requested but only ${reachers} sessions reach the CTA`,
      );
    }
    const addFlags = rng.shuffle([
      ...Array.from({ length: totalAdds }, () => true),
      ...Array.from({ length: reachers - totalAdds }, () => false),
    ]);

    let mi = 0;
    let di = 0;
    let ai = 0;
    for (const device of devices) {
      const reaches = device === 'mobile' ? mobileReachFlags[mi++]! : desktopReachFlags[di++]!;
      const adds = reaches ? addFlags[ai++]! : false;
      planned.push({
        persona,
        device,
        referral: rng.pick(persona.referrals),
        reachesCta: reaches,
        addsToCart: adds,
        beginsCheckout: adds && rng.next() < FUNNEL.addToBeginCheckout,
        purchases: false,
      });
    }
  }

  for (const session of planned) {
    session.purchases = session.beginsCheckout && rng.next() < FUNNEL.beginCheckoutToPurchase;
  }

  return rng.shuffle(planned);
}

function buildSession(plan: PlannedSession, startedAt: Date): { context: SessionContext; events: IngestEvent[] } {
  const sessionId = rng.uuid();
  const device = plan.device;
  const viewport = device;
  const offsets = device === 'mobile' ? PDP_REGION_OFFSETS_MOBILE : PDP_REGION_OFFSETS_DESKTOP;
  const docHeight = PDP_DOC_HEIGHT[device];
  const viewportHeight = VIEWPORT_HEIGHT[device];

  const context: SessionContext = {
    session_id: sessionId,
    device,
    referral: plan.referral,
    landing_surface: 'lumen.pdp',
    returning: rng.next() < 0.18,
    started_at: startedAt.toISOString(),
  };

  // Timestamps are accumulated as RELATIVE offsets and rescaled at the end to the
  // persona's real session duration.
  //
  // Without this, duration is just the sum of inter-event gaps — a few seconds
  // for every persona — and "session < 45s" versus "session > 4min" stops being a
  // separating feature at all. Since duration is one of the cluster signatures we
  // display, it has to reflect the persona rather than the event count.
  const events: IngestEvent[] = [];
  const timeOffsets: number[] = [];
  let cursor = 0;

  const push = (name: IngestEvent['name'], extra: Partial<IngestEvent> = {}, gapMs = 400): void => {
    cursor += gapMs;
    timeOffsets.push(cursor);
    events.push({
      session_id: sessionId,
      surface_id: 'lumen.pdp',
      semantic_id: extra.semantic_id ?? null,
      name,
      ts: startedAt.toISOString(), // rewritten below
      viewport,
      arm_id: null,
      ...(extra.scroll_pct !== undefined ? { scroll_pct: extra.scroll_pct } : {}),
      ...(extra.value_cents !== undefined ? { value_cents: extra.value_cents } : {}),
      ...(extra.char_bucket !== undefined ? { char_bucket: extra.char_bucket } : {}),
      ...(extra.surface_id !== undefined ? { surface_id: extra.surface_id } : {}),
    });
  };

  push('session_start', {}, 0);
  push('page_view', {}, 120);

  // How deep did this session actually scroll? Reaching the CTA means the deepest
  // scroll position passed its offset; not reaching means it stopped short.
  const ctaOffset = offsets[offsets.length - 1]!.offset;
  const deepestPx = plan.reachesCta
    ? rng.float(ctaOffset + 40, docHeight)
    : rng.float(viewportHeight * 0.55, ctaOffset - 20);

  for (const { region, offset } of offsets) {
    if (offset > deepestPx) break;
    push('view', { semantic_id: region }, rng.int(250, 900));
  }

  const maxPct = Math.min(100, Math.round((deepestPx / docHeight) * 100));
  for (const milestone of [25, 50, 75, 90, 100]) {
    if (maxPct >= milestone) push('scroll_depth', { scroll_pct: milestone }, rng.int(150, 500));
  }

  if (plan.persona.usesSort) {
    push('click', { semantic_id: 'listing.sort_price' }, rng.int(300, 1200));
  }
  for (let i = 1; i < rng.int(...plan.persona.productViewsRange); i++) {
    push('view', { semantic_id: 'listing.product_card' }, rng.int(400, 1500));
  }

  if (plan.addsToCart) {
    const price = rng.pick(PRODUCT_PRICES_CENTS);
    push('click', { semantic_id: 'pdp.cta.add_to_cart' }, rng.int(300, 1500));
    push('add_to_cart', { semantic_id: 'pdp.cta.add_to_cart', value_cents: price }, 60);

    if (plan.beginsCheckout) {
      push('page_view', { surface_id: 'lumen.cart' }, rng.int(800, 4000));
      push('begin_checkout', { surface_id: 'lumen.cart', semantic_id: 'cart.cta.begin_checkout', value_cents: price }, rng.int(1500, 9000));

      if (plan.purchases) {
        push('page_view', { surface_id: 'lumen.checkout' }, rng.int(500, 2000));
        push('form_focus', { surface_id: 'lumen.checkout', semantic_id: 'checkout.field.email' }, rng.int(400, 1500));
        push('form_complete', { surface_id: 'lumen.checkout', semantic_id: 'checkout.field.email', char_bucket: '11-30' }, rng.int(1200, 4000));
        push('purchase', { surface_id: 'lumen.checkout', semantic_id: 'checkout.cta.complete_purchase', value_cents: price }, rng.int(3000, 15000));
      }
    }
  }

  // Rescale relative offsets onto the persona's session duration, preserving the
  // shape of the sequence (which events cluster together) while making the total
  // span match what the cluster signature claims.
  const targetMs = rng.float(...plan.persona.durationRangeS) * 1000;
  const span = cursor || 1;
  const base = startedAt.getTime();
  for (const [index, event] of events.entries()) {
    const scaled = (timeOffsets[index]! / span) * targetMs;
    event.ts = new Date(base + Math.round(scaled)).toISOString();
  }

  return { context, events };
}

async function postBatch(sessions: SessionContext[], events: IngestEvent[]): Promise<void> {
  const batch = { key: KEY, sessions, events };

  // Validate locally before sending. The server would reject it anyway, but
  // failing here names the offending row without a network round trip.
  const parsed = IngestBatch.safeParse(batch);
  if (!parsed.success) {
    console.error('[seed] built an invalid batch — this is a seeder bug, not a server one:');
    console.error(JSON.stringify(parsed.error.issues.slice(0, 5), null, 2));
    process.exit(1);
  }

  const res = await fetch(`${API}/api/ingest?key=${encodeURIComponent(KEY)}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(batch),
  });

  if (!res.ok) {
    const body = (await res.text()).slice(0, 600);
    console.error(`\n[seed] ingest returned ${res.status}. Seeding stops here on purpose.`);
    console.error(body);
    if (res.status === 429) {
      console.error('\nRate limited. Raise GRADIENT_RATE_LIMIT_PER_MIN for the dashboard, or lower GRADIENT_SEED_BATCH.');
    }
    if (res.status === 401) {
      console.error('\nUnknown publishable key. Is the dashboard running with the same NEXT_PUBLIC_GRADIENT_KEY?');
    }
    process.exit(1);
  }
}

async function main(): Promise<void> {
  console.log(`seeding ${TOTAL_SESSIONS.toLocaleString()} sessions through ${API}/api/ingest`);
  console.log(`seed=${SEED}  batch=${BATCH_ROWS} rows  window=${DAYS} days\n`);

  // Fail fast and clearly if the dashboard isn't up. This is the most common
  // reason seeding "hangs" for someone running it the first time.
  try {
    const probe = await fetch(`${API}/api/ingest?key=${encodeURIComponent(KEY)}`, { method: 'OPTIONS' });
    if (probe.status !== 204) throw new Error(`preflight returned ${probe.status}`);
  } catch (err) {
    console.error(`[seed] cannot reach ${API}. Start the dashboard first: pnpm dev`);
    console.error(String(err));
    process.exit(1);
  }

  const planned = planSessions();
  const windowMs = DAYS * 24 * 60 * 60 * 1000;
  const now = Date.now();

  let sessionBuffer: SessionContext[] = [];
  let eventBuffer: IngestEvent[] = [];
  let posted = 0;
  let totalEvents = 0;
  const started = Date.now();

  const flush = async (): Promise<void> => {
    if (eventBuffer.length === 0) return;
    await postBatch(sessionBuffer, eventBuffer);
    posted++;
    totalEvents += eventBuffer.length;
    if (posted % 10 === 0) {
      process.stdout.write(`  ${posted} batches, ${totalEvents.toLocaleString()} rows\r`);
    }
    sessionBuffer = [];
    eventBuffer = [];
  };

  for (const [index, plan] of planned.entries()) {
    // Spread across the window, weighted slightly toward recent days so the
    // trailing period has enough volume to be worth analysing.
    const skew = Math.pow(rng.next(), 0.75);
    const startedAt = new Date(now - windowMs + skew * windowMs);

    const { context, events } = buildSession(plan, startedAt);
    sessionBuffer.push(context);
    eventBuffer.push(...events);

    if (eventBuffer.length >= BATCH_ROWS || index === planned.length - 1) {
      await flush();
    }
  }
  await flush();

  const elapsed = ((Date.now() - started) / 1000).toFixed(1);
  console.log(`\n\ndone: ${posted} batches, ${totalEvents.toLocaleString()} events in ${elapsed}s`);

  // Tier 0 observations, which real traffic would upload on every pageview.
  // Diagnosis reads the geometry from these to name the MECHANISM, so without them
  // the leak is a percentage rather than an explanation.
  const lastSession = planned.length > 0 ? buildSession(planned[0]!, new Date()).context : null;
  if (lastSession) {
    const trees = await seedObservations({ api: API, key: KEY, session: lastSession });
    console.log(`observations: ${trees} dom_derived trees (mobile + desktop)`);

    // Announce the declared region sets, as a Tier 1 pageview does. Observation
    // gives us the regions; only a declaration gives us `content_owned`.
    const declared = await declareSurfaces({ api: API, key: KEY, session: lastSession });
    console.log(`declarations: ${declared} surface resolutions (3 surfaces × 2 viewports)`);
  }

  // Report what was actually generated, so the numbers the demo says out loud can
  // be checked against the data rather than against the intent.
  console.log('\npersona            sessions   add-to-cart   CTA reached');
  for (const persona of PERSONAS) {
    const rows = planned.filter((p) => p.persona.archetype === persona.archetype);
    const adds = rows.filter((p) => p.addsToCart).length;
    const reach = rows.filter((p) => p.reachesCta).length;
    console.log(
      `${persona.label.padEnd(20)}${String(rows.length).padStart(6)}` +
        `${((adds / rows.length) * 100).toFixed(1).padStart(13)}%` +
        `${((reach / rows.length) * 100).toFixed(1).padStart(13)}%`,
    );
  }

  const mobile = planned.filter((p) => p.device === 'mobile');
  const mobileMiss = mobile.filter((p) => !p.reachesCta).length;
  console.log(
    `\nmobile PDP sessions that never reach the CTA: ${((mobileMiss / mobile.length) * 100).toFixed(1)}% ` +
      `(${mobileMiss.toLocaleString()} of ${mobile.length.toLocaleString()})`,
  );
  console.log('the CTA renders at 1240px on an 844px viewport — this is the planted leak');
}

void main();
