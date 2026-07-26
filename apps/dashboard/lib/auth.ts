import { getStore, type Tenant } from '@gradient/db';

/**
 * Ingestion authentication.
 *
 * A publishable key is PUBLIC by construction — it ships in a script tag. So the
 * key alone authenticates nothing. What makes it acceptable is the pair of
 * bounds around it:
 *
 *   1. origin allowlist  — a stolen key only works from the customer's origins
 *   2. per-key rate limit — a leaked key is a bounded nuisance, not a firehose
 *
 * Neither is a substitute for the other. All three together are the v1
 * requirement from ARCHITECTURE § Known gaps.
 */

export type AuthFailure =
  | { ok: false; status: 401; code: 'unknown_key'; message: string }
  | { ok: false; status: 403; code: 'origin_not_allowed'; message: string }
  | { ok: false; status: 429; code: 'rate_limited'; message: string; retryAfterSec: number };

export type AuthResult = { ok: true; tenant: Tenant } | AuthFailure;

/**
 * Fixed-window counter, per key, in process memory.
 *
 * Honest limit: this is per-process. It bounds a leaked key on a single local
 * server, which is what the local build needs. A multi-instance deployment would
 * need a shared counter (Redis, or Postgres with a short window).
 */
const windows = new Map<string, { count: number; resetAt: number }>();
const WINDOW_MS = 60_000;

function rateLimit(key: string, limitPerMin: number): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const existing = windows.get(key);

  if (!existing || now >= existing.resetAt) {
    windows.set(key, { count: 1, resetAt: now + WINDOW_MS });
    return { allowed: true, retryAfterSec: 0 };
  }

  existing.count += 1;
  if (existing.count > limitPerMin) {
    return { allowed: false, retryAfterSec: Math.ceil((existing.resetAt - now) / 1000) };
  }
  return { allowed: true, retryAfterSec: 0 };
}

function originAllowed(tenant: Tenant, origin: string | null): boolean {
  // Same-origin and server-to-server callers (the seeder) send no Origin header.
  // They are still bounded by the key and the rate limit.
  if (!origin) return true;
  if (tenant.origin_allowlist.includes('*')) return true;
  return tenant.origin_allowlist.includes(origin);
}

export async function authenticate(key: string | null, origin: string | null): Promise<AuthResult> {
  if (!key) {
    return { ok: false, status: 401, code: 'unknown_key', message: 'missing publishable key' };
  }

  const tenant = await getStore().tenantByKey(key);
  if (!tenant) {
    return { ok: false, status: 401, code: 'unknown_key', message: `unknown publishable key "${key}"` };
  }

  if (!originAllowed(tenant, origin)) {
    return {
      ok: false,
      status: 403,
      code: 'origin_not_allowed',
      message: `origin "${origin}" is not on the allowlist for this key`,
    };
  }

  const limit = rateLimit(key, tenant.rate_limit_per_min);
  if (!limit.allowed) {
    return {
      ok: false,
      status: 429,
      code: 'rate_limited',
      message: `rate limit of ${tenant.rate_limit_per_min}/min exceeded for this key`,
      retryAfterSec: limit.retryAfterSec,
    };
  }

  return { ok: true, tenant };
}

export function authFailureBody(failure: AuthFailure): Record<string, unknown> {
  return { error: failure.code, message: failure.message };
}
