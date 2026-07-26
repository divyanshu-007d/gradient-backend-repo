import type { Viewport } from '@gradient/schema';

export interface GradientConfig {
  /** Publishable key. Public by construction — bounded by the origin allowlist. */
  key: string;
  /** Gradient API origin. Cross-origin in the demo, which is the point. */
  apiOrigin: string;
  /** Override surface detection. Otherwise derived from declared markup or path. */
  surfaceId?: string;
  /** Flush the event queue at this many rows. */
  batchSize: number;
  /** Flush at least this often, ms. */
  flushIntervalMs: number;
  /** Manifest fetch budget. On timeout we render declared order and move on. */
  manifestTimeoutMs: number;
  /** Turn off composition/content rendering. Tier 0 behaviour. */
  observeOnly: boolean;
  /**
   * Who performs the reorder.
   *
   * `'sdk'` — the SDK moves declared region elements itself. The script-tag path.
   * `'external'` — a framework wrapper owns rendering; the SDK resolves and
   *   observes but touches no DOM. `@gradient/react` uses this, because letting
   *   React reorder its own keyed children is strictly safer than moving nodes
   *   underneath its reconciler.
   */
  renderMode: 'sdk' | 'external';
  debug: boolean;
}

const DEFAULTS: Omit<GradientConfig, 'key' | 'apiOrigin'> = {
  batchSize: 500,
  flushIntervalMs: 5000,
  manifestTimeoutMs: 1200,
  observeOnly: false,
  renderMode: 'sdk',
  debug: false,
};

export const HARD_BATCH_MAX = 1000;

function num(value: string | null, fallback: number): number {
  if (!value) return fallback;
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

/** Read config off the script tag, so Tier 0 needs no JavaScript from the customer. */
export function configFromScriptTag(): GradientConfig | null {
  const el =
    (document.currentScript as HTMLScriptElement | null) ??
    document.querySelector<HTMLScriptElement>('script[data-key]');
  if (!el) return null;

  const key = el.getAttribute('data-key');
  if (!key) return null;

  let apiOrigin = el.getAttribute('data-api-origin');
  if (!apiOrigin) {
    try {
      apiOrigin = new URL(el.src, window.location.href).origin;
    } catch {
      apiOrigin = window.location.origin;
    }
  }

  return {
    key,
    apiOrigin,
    surfaceId: el.getAttribute('data-surface') ?? undefined,
    renderMode: el.getAttribute('data-render-mode') === 'external' ? 'external' : 'sdk',
    batchSize: Math.min(num(el.getAttribute('data-batch-size'), DEFAULTS.batchSize), HARD_BATCH_MAX),
    flushIntervalMs: num(el.getAttribute('data-flush-ms'), DEFAULTS.flushIntervalMs),
    manifestTimeoutMs: num(el.getAttribute('data-manifest-timeout-ms'), DEFAULTS.manifestTimeoutMs),
    observeOnly: el.getAttribute('data-observe-only') === 'true',
    debug: el.getAttribute('data-debug') === 'true',
  };
}

export function resolveConfig(input: Partial<GradientConfig> & { key: string; apiOrigin: string }): GradientConfig {
  return {
    ...DEFAULTS,
    ...input,
    batchSize: Math.min(input.batchSize ?? DEFAULTS.batchSize, HARD_BATCH_MAX),
  };
}

/**
 * Viewport class. The thresholds matter: the planted demo leak is defined in
 * terms of a 390×844 mobile viewport.
 */
export function viewportClass(width: number = window.innerWidth): Viewport {
  if (width < 768) return 'mobile';
  if (width < 1280) return 'tablet';
  return 'desktop';
}
