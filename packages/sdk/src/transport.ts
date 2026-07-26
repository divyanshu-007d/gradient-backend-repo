import type { IngestBatch, IngestEvent, SessionContext } from '@gradient/schema';
import type { GradientConfig } from './config.js';

/**
 * Batched transport. Flush on batch size, on interval, and on visibilitychange.
 *
 * Events go over HTTP to the real ingestion endpoint — the same path the seed
 * generator uses. If ingestion is broken, this fails loudly, which is the alarm
 * we want.
 */
export class Transport {
  private queue: IngestEvent[] = [];
  private timer: ReturnType<typeof setInterval> | null = null;
  private sending = false;
  private droppedForBackpressure = 0;

  constructor(
    private readonly config: GradientConfig,
    private readonly session: SessionContext,
  ) {}

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.flush(), this.config.flushIntervalMs);

    document.addEventListener('visibilitychange', this.onVisibilityChange, { passive: true });
    window.addEventListener('pagehide', this.onPageHide, { passive: true });
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    window.removeEventListener('pagehide', this.onPageHide);
  }

  enqueue(event: IngestEvent): void {
    // Bounded queue. A page that fires events faster than we can ship them
    // should degrade by dropping, never by growing without limit.
    if (this.queue.length >= this.config.batchSize * 4) {
      this.droppedForBackpressure++;
      return;
    }
    this.queue.push(event);
    if (this.queue.length >= this.config.batchSize) void this.flush();
  }

  private onVisibilityChange = (): void => {
    if (document.visibilityState === 'hidden') void this.flush({ beacon: true });
  };

  private onPageHide = (): void => {
    void this.flush({ beacon: true });
  };

  async flush(opts: { beacon?: boolean } = {}): Promise<void> {
    if (this.sending || this.queue.length === 0) return;

    const events = this.queue.splice(0, Math.min(this.queue.length, this.config.batchSize));
    // One session from the browser; the batch shape allows many so the seeder can
    // use the same endpoint at realistic batch sizes.
    const batch: IngestBatch = { key: this.config.key, sessions: [this.session], events };
    // The key is repeated in the query string because a CORS PREFLIGHT carries no
    // body, and the server needs the key to decide whether this origin is on the
    // tenant's allowlist. Without it every browser request fails preflight. The
    // key is public by construction, so putting it in a URL costs nothing.
    const url = `${this.config.apiOrigin}/api/ingest?key=${encodeURIComponent(this.config.key)}`;
    const body = JSON.stringify(batch);

    // On unload, sendBeacon is the only thing that reliably survives.
    if (opts.beacon && typeof navigator !== 'undefined' && 'sendBeacon' in navigator) {
      const ok = navigator.sendBeacon(url, new Blob([body], { type: 'application/json' }));
      if (ok) return;
    }

    this.sending = true;
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body,
        keepalive: true,
        credentials: 'omit',
        mode: 'cors',
      });

      if (res.status === 422) {
        // The validator rejected the payload and named the offending key. This
        // is a bug in the integration, not a transient failure — do not retry,
        // and make it loud.
        const detail = (await res.text()).slice(0, 500);
        console.error('[gradient] ingest rejected (422). Payload contains keys the schema refuses:', detail);
        return;
      }

      if (!res.ok) {
        // Transient. Put the events back at the front so ordering survives.
        this.queue.unshift(...events);
        if (this.config.debug) console.warn('[gradient] ingest failed', res.status);
      }
    } catch (err) {
      this.queue.unshift(...events);
      if (this.config.debug) console.warn('[gradient] ingest error', err);
    } finally {
      this.sending = false;
    }
  }

  stats(): { queued: number; dropped: number } {
    return { queued: this.queue.length, dropped: this.droppedForBackpressure };
  }
}
