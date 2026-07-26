/**
 * Rate limiting for endpoints with no key at all.
 *
 * `/api/scan` is deliberately public: Path A's whole premise is that a stranger can
 * paste a URL without creating an account, and requiring a key would reinstate the
 * friction the path exists to remove.
 *
 * That makes it the most abusable surface in the product, so it is bounded twice:
 * per caller and globally. A crawl costs a browser launch and three page loads on
 * SOMEBODY ELSE'S server, which means unbounded scanning would make this an
 * amplification tool pointed at third parties. The global cap exists because a
 * per-caller cap alone is useless against a caller who can change address.
 *
 * Honest limits, both the same as the ingestion limiter's: the counters live in
 * process memory, so they bound a single local server rather than a fleet, and the
 * caller key is a header a caller controls. Behind a real proxy this needs the
 * trusted forwarded address and a shared counter.
 */

interface Window {
  count: number;
  resetAt: number;
}

const perCaller = new Map<string, Window>();
const global: Window = { count: 0, resetAt: 0 };

const WINDOW_MS = 60_000;
const PER_CALLER_PER_MIN = Number(process.env.GRADIENT_SCAN_LIMIT_PER_MIN ?? 4);
const GLOBAL_PER_MIN = Number(process.env.GRADIENT_SCAN_GLOBAL_PER_MIN ?? 20);

export interface LimitVerdict {
  allowed: boolean;
  retryAfterSec: number;
  scope: 'caller' | 'global' | null;
}

/**
 * Identify the caller as well as we honestly can.
 *
 * Next does not expose the socket address in a route handler, so this reads the
 * usual proxy headers and falls back to a single shared bucket. The fallback is the
 * reason the global cap is not optional.
 */
export function callerKey(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded) return forwarded.split(',')[0]!.trim();
  return request.headers.get('x-real-ip') ?? 'unknown';
}

export function checkScanLimit(request: Request): LimitVerdict {
  const now = Date.now();

  if (now >= global.resetAt) {
    global.count = 0;
    global.resetAt = now + WINDOW_MS;
  }
  if (global.count >= GLOBAL_PER_MIN) {
    return { allowed: false, retryAfterSec: Math.ceil((global.resetAt - now) / 1000), scope: 'global' };
  }

  const key = callerKey(request);
  const existing = perCaller.get(key);
  if (!existing || now >= existing.resetAt) {
    perCaller.set(key, { count: 1, resetAt: now + WINDOW_MS });
    global.count += 1;
    return { allowed: true, retryAfterSec: 0, scope: null };
  }

  existing.count += 1;
  if (existing.count > PER_CALLER_PER_MIN) {
    return { allowed: false, retryAfterSec: Math.ceil((existing.resetAt - now) / 1000), scope: 'caller' };
  }

  global.count += 1;
  return { allowed: true, retryAfterSec: 0, scope: null };
}

export function scanLimits(): { perCaller: number; global: number } {
  return { perCaller: PER_CALLER_PER_MIN, global: GLOBAL_PER_MIN };
}
