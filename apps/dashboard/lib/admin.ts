/**
 * Admin authentication — a different trust level from a publishable key.
 *
 * Publishable keys are public by construction and grant only ingestion. Seeding
 * the Pattern Ledger and resetting state are operator actions, so they sit behind
 * a secret token instead. Conflating the two would mean a key that ships in a
 * script tag could wipe the store.
 *
 * There is no CORS grant on these routes: they are called from the terminal, not
 * from a browser, so no origin is ever allowed to reach them.
 */

export const ADMIN_HEADER = 'x-gradient-admin-token';

/** Dev default so `pnpm seed:*` works out of the box. Override in .env.local. */
const DEV_DEFAULT = 'dev-admin-token';

export function adminToken(): string {
  return process.env.GRADIENT_ADMIN_TOKEN ?? DEV_DEFAULT;
}

export function isAdmin(request: Request): boolean {
  const provided = request.headers.get(ADMIN_HEADER);
  if (!provided) return false;

  const expected = adminToken();
  // Length-independent comparison. Not a meaningful attack surface on localhost,
  // but the habit costs nothing and this is the one real secret in the app.
  if (provided.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) {
    diff |= provided.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  return diff === 0;
}

export function forbidden(): Response {
  return new Response(
    JSON.stringify({
      error: 'admin_token_required',
      message: `send the ${ADMIN_HEADER} header. Set GRADIENT_ADMIN_TOKEN in .env.local, or use the dev default.`,
    }),
    { status: 401, headers: { 'content-type': 'application/json' } },
  );
}
