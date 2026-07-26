import { type EventName, type IngestEvent, type Viewport, charBucket } from '@gradient/schema';
import { ATTR, closestSemanticId, isElement } from './dom.js';
import type { Transport } from './transport.js';

/**
 * Semantic autocapture — ARCHITECTURE § Capture.
 *
 * Events key to SEMANTIC identity, not CSS selectors. `div.pdp > button.primary`
 * dies on a refactor and takes the historical join with it; a semantic id
 * survives markup change, which is the property a system that MAKES markup
 * changes needs.
 *
 * Structured events only. No session replay. And no path from here to a form
 * value: form events carry completion and a character-count bucket.
 */

const SCROLL_MILESTONES = [25, 50, 75, 90, 100] as const;
const VIEW_THRESHOLD = 0.5;
const HOVER_DWELL_MS = 400;

export interface AutocaptureDeps {
  transport: Transport;
  sessionId: string;
  /**
   * Resolved lazily. Under an external renderer the surface id is only known once
   * the wrapper mounts, and keying events to a path-derived guess instead would
   * silently break every join against the registry and the region set.
   */
  surfaceId: () => string;
  viewport: Viewport;
  /** Live arm id, so events attribute to the arm that was actually rendered. */
  armId: () => string | null;
}

/**
 * Conversions flush immediately.
 *
 * Everything else can wait for the interval, but a client-side route change is
 * not an unload, so `add_to_cart` would sit in the queue while the user navigates
 * away — and a conversion event that never arrives is a decision made on wrong
 * data.
 */
const FLUSH_NOW: ReadonlySet<EventName> = new Set(['add_to_cart', 'begin_checkout', 'purchase']);

export class Autocapture {
  private readonly firedMilestones = new Set<number>();
  private readonly viewed = new Set<string>();
  private readonly hoverTimers = new Map<Element, ReturnType<typeof setTimeout>>();
  private observer: IntersectionObserver | null = null;
  private maxScrollPct = 0;
  private stopped = false;

  constructor(private readonly deps: AutocaptureDeps) {}

  private emit(name: EventName, extra: Partial<IngestEvent> = {}): void {
    if (this.stopped) return;
    const event: IngestEvent = {
      session_id: this.deps.sessionId,
      surface_id: this.deps.surfaceId(),
      semantic_id: extra.semantic_id ?? null,
      name,
      ts: new Date().toISOString(),
      viewport: this.deps.viewport,
      arm_id: this.deps.armId(),
      ...(extra.scroll_pct !== undefined ? { scroll_pct: extra.scroll_pct } : {}),
      ...(extra.value_cents !== undefined ? { value_cents: extra.value_cents } : {}),
      ...(extra.char_bucket !== undefined ? { char_bucket: extra.char_bucket } : {}),
    };
    this.deps.transport.enqueue(event);
    if (FLUSH_NOW.has(name)) void this.deps.transport.flush();
  }

  /** Public escape hatch for conversions the DOM can't infer (purchase value). */
  track(name: EventName, extra: Partial<IngestEvent> = {}): void {
    this.emit(name, extra);
  }

  start(): void {
    this.emit('session_start');
    this.emit('page_view');

    document.addEventListener('click', this.onClick, { capture: true, passive: true });
    document.addEventListener('focusin', this.onFocusIn, { capture: true, passive: true });
    document.addEventListener('change', this.onChange, { capture: true, passive: true });
    document.addEventListener('mouseover', this.onMouseOver, { capture: true, passive: true });
    document.addEventListener('mouseout', this.onMouseOut, { capture: true, passive: true });
    window.addEventListener('scroll', this.onScroll, { passive: true });

    this.startViewTracking();
    this.onScroll();
  }

  stop(): void {
    this.stopped = true;
    document.removeEventListener('click', this.onClick, { capture: true });
    document.removeEventListener('focusin', this.onFocusIn, { capture: true });
    document.removeEventListener('change', this.onChange, { capture: true });
    document.removeEventListener('mouseover', this.onMouseOver, { capture: true });
    document.removeEventListener('mouseout', this.onMouseOut, { capture: true });
    window.removeEventListener('scroll', this.onScroll);
    this.observer?.disconnect();
    for (const t of this.hoverTimers.values()) clearTimeout(t);
    this.hoverTimers.clear();
  }

  /**
   * Element visibility. This is the signal behind a `never_reached` diagnosis:
   * a CTA that is never viewed is a composition problem, not a copy problem.
   */
  private startViewTracking(): void {
    if (typeof IntersectionObserver === 'undefined') return;
    this.observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.intersectionRatio < VIEW_THRESHOLD) continue;
          const id = closestSemanticId(entry.target);
          if (!id || this.viewed.has(id)) continue;
          this.viewed.add(id);
          this.emit('view', { semantic_id: id });
        }
      },
      { threshold: [VIEW_THRESHOLD] },
    );

    for (const el of document.querySelectorAll(`[${ATTR.id}], [${ATTR.region}]`)) {
      this.observer.observe(el);
    }
  }

  private onClick = (event: Event): void => {
    const target = event.target;
    if (!isElement(target)) return;
    const id = closestSemanticId(target);
    if (!id) return;

    this.emit('click', { semantic_id: id });

    // Semantic conversions, derived from identity rather than from a callback
    // the customer has to remember to wire up.
    if (/\badd_to_cart\b/.test(id)) this.emit('add_to_cart', { semantic_id: id });
    if (/\bbegin_checkout\b|checkout\.cta\.start/.test(id)) this.emit('begin_checkout', { semantic_id: id });
  };

  private onMouseOver = (event: Event): void => {
    const target = event.target;
    if (!isElement(target)) return;
    const el = target.closest(`[${ATTR.id}]`);
    if (!el || this.hoverTimers.has(el)) return;
    const timer = setTimeout(() => {
      this.hoverTimers.delete(el);
      const id = closestSemanticId(el);
      if (id) this.emit('hover', { semantic_id: id });
    }, HOVER_DWELL_MS);
    this.hoverTimers.set(el, timer);
  };

  private onMouseOut = (event: Event): void => {
    const target = event.target;
    if (!isElement(target)) return;
    const el = target.closest(`[${ATTR.id}]`);
    if (!el) return;
    const timer = this.hoverTimers.get(el);
    if (timer) {
      clearTimeout(timer);
      this.hoverTimers.delete(el);
    }
  };

  private onFocusIn = (event: Event): void => {
    const target = event.target;
    if (!isElement(target)) return;
    if (!/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
    const id = closestSemanticId(target);
    this.emit('form_focus', { semantic_id: id });
  };

  /**
   * Completion and a length bucket. Never the value.
   *
   * `charBucket(length)` reads `.length` and nothing else — the string never
   * leaves this stack frame.
   */
  private onChange = (event: Event): void => {
    const target = event.target;
    if (!isElement(target)) return;
    if (!/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;

    const field = target as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
    if (field instanceof HTMLInputElement && /password|hidden/.test(field.type)) return;

    const length = typeof field.value === 'string' ? field.value.length : 0;
    if (length === 0) return;

    this.emit('form_complete', {
      semantic_id: closestSemanticId(target),
      char_bucket: charBucket(length),
    });
  };

  private onScroll = (): void => {
    const doc = document.documentElement;
    const scrollable = Math.max(1, doc.scrollHeight - window.innerHeight);
    const pct = Math.min(100, Math.round(((window.scrollY + window.innerHeight) / doc.scrollHeight) * 100));
    void scrollable;

    if (pct > this.maxScrollPct) this.maxScrollPct = pct;

    for (const milestone of SCROLL_MILESTONES) {
      if (pct >= milestone && !this.firedMilestones.has(milestone)) {
        this.firedMilestones.add(milestone);
        this.emit('scroll_depth', { scroll_pct: milestone });
      }
    }
  };
}
