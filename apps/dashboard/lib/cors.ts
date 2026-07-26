import { getStore } from '@gradient/db';

/**
 * CORS for third-party install.
 *
 * The dashboard is on :3000 and Lumen is on :3001, so every SDK call is
 * genuinely cross-origin. That is deliberate — it proves the install works from
 * a customer's domain rather than from a same-origin fixture.
 *
 * We never reflect an arbitrary Origin. The header is echoed only if the origin
 * is on the tenant's allowlist, which means CORS enforces the same rule the
 * server-side check enforces.
 */

const BASE_HEADERS: Record<string, string> = {
  'access-control-allow-methods': 'POST, GET, OPTIONS',
  'access-control-allow-headers': 'content-type',
  'access-control-max-age': '600',
  vary: 'origin',
};

export async function corsHeaders(origin: string | null, key: string | null): Promise<Record<string, string>> {
  const headers = { ...BASE_HEADERS };
  if (!origin) return headers;

  // Without a key we cannot know the allowlist, so we do not grant the origin.
  if (!key) return headers;

  const tenant = await getStore().tenantByKey(key);
  if (!tenant) return headers;

  if (tenant.origin_allowlist.includes('*') || tenant.origin_allowlist.includes(origin)) {
    headers['access-control-allow-origin'] = origin;
  }
  return headers;
}

/**
 * Preflight. The SDK sends `content-type: application/json`, which is not a
 * simple request, so this path is always exercised in the browser.
 *
 * The key travels as a query parameter on the preflight because a preflight
 * carries no body — the actual request still carries it in the payload and it is
 * re-checked there.
 */
export async function preflight(request: Request): Promise<Response> {
  const origin = request.headers.get('origin');
  const key = new URL(request.url).searchParams.get('key');
  return new Response(null, { status: 204, headers: await corsHeaders(origin, key) });
}

export function json(
  body: unknown,
  init: { status?: number; headers?: Record<string, string> } = {},
): Response {
  return new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers: { 'content-type': 'application/json', ...(init.headers ?? {}) },
  });
}
