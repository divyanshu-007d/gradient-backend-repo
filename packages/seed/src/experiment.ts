import type { IngestEvent, SessionContext } from '@gradient/schema';
import { createRng } from './rng.js';

/**
 * Traffic for a LIVE experiment.
 *
 * Each session asks the real `/api/resolve` for its arm, exactly as the SDK does,
 * and then posts events carrying that `arm_id` through the real `/api/ingest`.
 * Nothing about the allocation is faked: the holdback, the sticky hash, and the
 * gate check all run server-side, so if the gate has not approved a candidate this
 * traffic lands on control and the experiment correctly shows no effect.
 *
 * Conversion is driven by the manifest the server actually served. A session that
 * receives a manifest putting the CTA above the fold reaches it; one on declared
 * order mostly does not. That is the causal chain the whole demo rests on, and
 * here it is reproduced rather than asserted.
 *
 *   pnpm seed:experiment              healthy treatment, guardrail stays green
 *   pnpm seed:experiment --breach     treatment damages checkout → auto-rollback
 */

const API = process.env.GRADIENT_API_ORIGIN ?? 'http://localhost:3000';
const KEY = process.env.NEXT_PUBLIC_GRADIENT_KEY ?? 'pk_lumen_demo';
const SEED = Number(process.env.GRADIENT_EXPERIMENT_SEED ?? 5150);
const SESSIONS = Number(process.env.GRADIENT_EXPERIMENT_SESSIONS ?? 1800);
const BATCH_ROWS = 800;
const BREACH = process.argv.includes('--breach');

const rng = createRng(SEED);

/**
 * Reach probability given what the server served.
 *
 * 0.62 rather than something near 1: a sticky CTA genuinely fixes reachability but
 * does not make everyone engage — banner blindness is real and mobile sessions
 * still bounce. Even so, going from 19% to 62% reach is a >3x change in the
 * binding constraint, so the resulting lift is large. That is the planted leak
 * being extreme by design, not the traffic model being generous, and the
 * consequence is discussed where the outcome is reported.
 */
const REACH_WITH_FIX = 0.62;
const REACH_DECLARED = 0.187;
/** Of sessions that reach the CTA, how many add. Same for every arm — the
 *  difference between arms comes from REACH, not from a hidden conversion bonus. */
const ADD_GIVEN_REACH = 0.33;

const BEGIN_CHECKOUT_GIVEN_ADD = 0.62;
const PURCHASE_GIVEN_CHECKOUT = 0.58;
/** Under --breach the treatment arm makes checkout materially worse. */
const PURCHASE_GIVEN_CHECKOUT_BREACHED = 0.3;

const PDP_REGIONS = [
  'pdp.gallery',
  'pdp.title',
  'pdp.price',
  'pdp.description',
  'pdp.specs',
  'pdp.reviews',
  'pdp.cta.add_to_cart',
];

interface Resolution {
  manifest: { order: string[]; hidden: string[]; layout: Record<string, { position?: string }> } | null;
  arm_id: string | null;
  archetype: string | null;
  reason: string;
}

async function resolve(session: SessionContext): Promise<Resolution> {
  const res = await fetch(`${API}/api/resolve?key=${encodeURIComponent(KEY)}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      key: KEY,
      session,
      surface: {
        surface_id: 'lumen.pdp',
        viewport: 'mobile',
        declared_order: PDP_REGIONS,
        content_owned: ['pdp.cta.add_to_cart'],
      },
    }),
  });
  if (!res.ok) {
    console.error(`[seed] resolve ${res.status}: ${(await res.text()).slice(0, 300)}`);
    process.exit(1);
  }
  return (await res.json()) as Resolution;
}

/** Does the served artifact actually put the CTA within the first viewport? */
function ctaIsReachable(resolution: Resolution): boolean {
  if (!resolution.manifest) return false;
  const layout = resolution.manifest.layout['pdp.cta.add_to_cart'];
  if (layout && (layout.position ?? 'inline') !== 'inline') return true;
  const index = resolution.manifest.order.indexOf('pdp.cta.add_to_cart');
  return index >= 0 && index <= 2;
}

function buildSession(resolution: Resolution, session: SessionContext, startedAt: Date): IngestEvent[] {
  const events: IngestEvent[] = [];
  const armId = resolution.arm_id;
  let clock = startedAt.getTime();

  const push = (name: IngestEvent['name'], extra: Partial<IngestEvent> = {}, gapMs = 800): void => {
    clock += gapMs;
    events.push({
      session_id: session.session_id,
      surface_id: extra.surface_id ?? 'lumen.pdp',
      semantic_id: extra.semantic_id ?? null,
      name,
      ts: new Date(clock).toISOString(),
      viewport: 'mobile',
      arm_id: armId,
      ...(extra.scroll_pct !== undefined ? { scroll_pct: extra.scroll_pct } : {}),
      ...(extra.value_cents !== undefined ? { value_cents: extra.value_cents } : {}),
    });
  };

  push('session_start', {}, 0);
  push('page_view', {}, 150);

  const reachable = ctaIsReachable(resolution);
  const reaches = rng.next() < (reachable ? REACH_WITH_FIX : REACH_DECLARED);

  // View events for the regions actually rendered, in the served order.
  const order = resolution.manifest?.order ?? PDP_REGIONS;
  const stop = reaches ? order.length : Math.max(1, Math.ceil(order.length * 0.55));
  for (const region of order.slice(0, stop)) {
    if (region === 'pdp.cta.add_to_cart' && !reaches) continue;
    push('view', { semantic_id: region }, rng.int(250, 900));
  }
  if (reaches && !order.slice(0, stop).includes('pdp.cta.add_to_cart')) {
    push('view', { semantic_id: 'pdp.cta.add_to_cart' }, 300);
  }

  push('scroll_depth', { scroll_pct: reaches ? 100 : 55 }, 300);

  if (reaches && rng.next() < ADD_GIVEN_REACH) {
    push('click', { semantic_id: 'pdp.cta.add_to_cart' }, rng.int(300, 1200));
    push('add_to_cart', { semantic_id: 'pdp.cta.add_to_cart', value_cents: 18900 }, 80);

    if (rng.next() < BEGIN_CHECKOUT_GIVEN_ADD) {
      push('page_view', { surface_id: 'lumen.cart' }, rng.int(800, 3000));
      push('begin_checkout', { surface_id: 'lumen.cart', semantic_id: 'cart.cta.begin_checkout', value_cents: 18900 }, rng.int(1200, 6000));

      // The counter-metric. Under --breach the treatment arm hurts it, which is
      // exactly what the guardrail exists to catch.
      const isTreatment = armId !== null && resolution.manifest !== null;
      const purchaseRate = BREACH && isTreatment ? PURCHASE_GIVEN_CHECKOUT_BREACHED : PURCHASE_GIVEN_CHECKOUT;
      if (rng.next() < purchaseRate) {
        push('page_view', { surface_id: 'lumen.checkout' }, rng.int(500, 2000));
        push('purchase', { surface_id: 'lumen.checkout', semantic_id: 'checkout.cta.complete_purchase', value_cents: 20500 }, rng.int(3000, 12000));
      }
    }
  }

  return events;
}

async function postBatch(sessions: SessionContext[], events: IngestEvent[]): Promise<void> {
  const res = await fetch(`${API}/api/ingest?key=${encodeURIComponent(KEY)}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ key: KEY, sessions, events }),
  });
  if (!res.ok) {
    console.error(`[seed] ingest ${res.status}: ${(await res.text()).slice(0, 400)}`);
    process.exit(1);
  }
}

async function main(): Promise<void> {
  console.log(`experiment traffic: ${SESSIONS} sessions through ${API}`);
  console.log(`mode: ${BREACH ? 'BREACH (treatment damages checkout)' : 'healthy'}\n`);

  let sessionBuffer: SessionContext[] = [];
  let eventBuffer: IngestEvent[] = [];
  const byArm = new Map<string, { sessions: number; reachable: number; adds: number; purchases: number }>();
  let holdback = 0;
  let noExperiment = 0;

  const flush = async (): Promise<void> => {
    if (eventBuffer.length === 0) return;
    await postBatch(sessionBuffer, eventBuffer);
    sessionBuffer = [];
    eventBuffer = [];
  };

  for (let i = 0; i < SESSIONS; i++) {
    // Mobile, social — the Quick Browser profile the diagnosis targeted.
    const session: SessionContext = {
      session_id: rng.uuid(),
      device: 'mobile',
      referral: 'social',
      landing_surface: 'lumen.pdp',
      returning: false,
      started_at: new Date(Date.now() - rng.int(0, 3600_000)).toISOString(),
    };

    const resolution = await resolve(session);
    if (resolution.reason === 'holdback') holdback += 1;
    if (resolution.reason === 'no_live_experiment') noExperiment += 1;

    const events = buildSession(resolution, session, new Date(session.started_at));
    sessionBuffer.push(session);
    eventBuffer.push(...events);

    const key = resolution.arm_id ?? `none:${resolution.reason}`;
    const bucket = byArm.get(key) ?? { sessions: 0, reachable: 0, adds: 0, purchases: 0 };
    bucket.sessions += 1;
    if (ctaIsReachable(resolution)) bucket.reachable += 1;
    if (events.some((e) => e.name === 'add_to_cart')) bucket.adds += 1;
    if (events.some((e) => e.name === 'purchase')) bucket.purchases += 1;
    byArm.set(key, bucket);

    if (eventBuffer.length >= BATCH_ROWS) await flush();
  }
  await flush();

  console.log('arm                                      sessions  CTA reachable  add-to-cart  purchase');
  for (const [arm, stats] of byArm) {
    console.log(
      `${arm.slice(0, 38).padEnd(40)}${String(stats.sessions).padStart(8)}` +
        `${((stats.reachable / stats.sessions) * 100).toFixed(0).padStart(14)}%` +
        `${((stats.adds / stats.sessions) * 100).toFixed(1).padStart(12)}%` +
        `${((stats.purchases / stats.sessions) * 100).toFixed(1).padStart(10)}%`,
    );
  }
  if (holdback > 0) console.log(`\nholdback: ${holdback} sessions never received a Gradient change`);
  if (noExperiment > 0) {
    console.log(
      `\nWARNING: ${noExperiment} sessions resolved to "no_live_experiment". ` +
        'Launch an experiment and approve + launch its arms through the gate first.',
    );
  }
}

void main();
