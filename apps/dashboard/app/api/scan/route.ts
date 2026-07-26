import { getStore } from '@gradient/db';
import { providerName, scanUrl, vetUrl } from '@gradient/engine';
import { z } from 'zod';
import { isAdmin } from '@/lib/admin';
import { bootstrap } from '@/lib/bootstrap';
import { checkScanLimit, scanLimits } from '@/lib/publicLimit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
/** A crawl is three page loads at three viewports, plus an inference call. */
export const maxDuration = 300;

/**
 * Path A: scan a public URL.
 *
 * PUBLIC ON PURPOSE — no key, no account. That is the premise of the cold path, and
 * it is why the endpoint is bounded by `checkScanLimit` (per caller and globally)
 * rather than by a credential. `fresh` is admin-only: re-crawling on demand is the
 * expensive operation, and letting an anonymous caller force it would turn the
 * cache from a protection into a suggestion.
 */
const Body = z
  .object({
    url: z.string().min(4).max(2000),
    max_pages: z.number().int().min(1).max(6).optional(),
    fresh: z.boolean().optional(),
  })
  .strict();

export async function POST(request: Request): Promise<Response> {
  await bootstrap();

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return Response.json({ error: 'invalid_json' }, { status: 400 });
  }

  const parsed = Body.safeParse(raw);
  if (!parsed.success) {
    return Response.json({ error: 'validation_failed', issues: parsed.error.issues }, { status: 422 });
  }

  // Vet before spending the rate-limit budget: a refused URL should not consume it.
  const verdict = vetUrl(parsed.data.url);
  if (!verdict.ok) {
    return Response.json({ error: 'url_refused', reason: verdict.reason }, { status: 422 });
  }

  const admin = isAdmin(request);
  const fresh = parsed.data.fresh === true && admin;

  const store = getStore();

  /**
   * Serve a stored report when one exists and no fresh crawl was requested.
   *
   * Checked before the rate limit as well: showing someone the report they already
   * generated costs nothing, and counting it would punish a page refresh.
   */
  if (!fresh) {
    const existing = await store.latestScanForUrl(verdict.url!.toString());
    if (existing) {
      return Response.json({ ...existing, served_from_store: true });
    }
  }

  const limit = checkScanLimit(request);
  if (!limit.allowed) {
    return Response.json(
      {
        error: 'rate_limited',
        scope: limit.scope,
        limits: scanLimits(),
        message:
          limit.scope === 'global'
            ? 'this instance is scanning as much as it will in a minute — a crawl runs a real browser against a real site'
            : 'too many scans from this caller in the last minute',
      },
      { status: 429, headers: { 'retry-after': String(limit.retryAfterSec) } },
    );
  }

  try {
    const report = await scanUrl({
      url: verdict.url!.toString(),
      ...(parsed.data.max_pages !== undefined ? { maxPages: parsed.data.max_pages } : {}),
      ...(fresh ? { fresh: true } : {}),
    });
    return Response.json({ ...report, served_from_store: false });
  } catch (error) {
    const message = (error as Error).message;
    // A crawl failure is an upstream condition — an unreachable site, no browser —
    // not a server fault, and the reason is what the caller needs.
    return Response.json(
      {
        error: 'scan_failed',
        provider: providerName(),
        reason: message,
        hint: /browser/i.test(message)
          ? 'install Chrome, or run `npx playwright install chromium`'
          : 'check the URL is reachable, then retry',
      },
      { status: 502 },
    );
  }
}

/** Read a stored report by id, or list recent ones. */
export async function GET(request: Request): Promise<Response> {
  await bootstrap();
  const url = new URL(request.url);
  const scanId = url.searchParams.get('scan_id');
  const store = getStore();

  if (scanId) {
    const report = await store.scanById(scanId);
    if (!report) return Response.json({ error: 'scan_not_found' }, { status: 404 });
    return Response.json(report);
  }

  const recent = await store.recentScans(10);
  return Response.json({
    scans: recent.map((scan) => ({
      scan_id: scan.scan_id,
      url: scan.url,
      origin: scan.origin,
      leaks: scan.leaks.length,
      created_at: scan.created_at,
    })),
  });
}
