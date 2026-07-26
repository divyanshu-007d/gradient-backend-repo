import { getStore } from '@gradient/db';
import { providerName, proposeRedesign } from '@gradient/engine';
import { z } from 'zod';
import { isAdmin } from '@/lib/admin';
import { bootstrap } from '@/lib/bootstrap';
import { checkScanLimit, scanLimits } from '@/lib/publicLimit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
/** Renders six pages in a real browser, after a model call. */
export const maxDuration = 300;

/**
 * Propose a redesign for a page Gradient has already scanned.
 *
 * PUBLIC, on the same reasoning as `/api/scan`: the point of the cold path is that
 * a stranger can see the product work on their own site without an account, and a
 * finding with no proposed fix is half an answer.
 *
 * It is bounded by the SAME limiter as scanning rather than a separate one. Both
 * endpoints spend a browser launch, so a caller who could not scan four times a
 * minute but could redesign unboundedly would just have found a longer route to the
 * same cost. Sharing the budget is the honest accounting.
 *
 * Unlike a scan this touches nobody else's server — it renders our own harness — but
 * it still costs a model call, and it can only run against a scan that already
 * exists, which bounds it further.
 */
const Body = z
  .object({
    scan_id: z.string().uuid(),
    /** Which finding to address. Defaults to the highest-priority one. */
    leak_id: z.string().max(120).optional(),
    /** Admin-only, like `fresh` on a scan: force a new proposal over a stored one. */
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

  const store = getStore();

  /**
   * The scan has to exist, and an unknown id is a 404 rather than a silent crawl.
   *
   * Requiring a prior scan is deliberate: a proposal is only meaningful against
   * measured page geometry, so there is no path here that redesigns a URL nobody
   * has looked at.
   */
  const scan = await store.scanById(parsed.data.scan_id);
  if (!scan) return Response.json({ error: 'scan_not_found' }, { status: 404 });

  if (parsed.data.leak_id && !scan.leaks.some((leak) => leak.leak_id === parsed.data.leak_id)) {
    return Response.json({ error: 'leak_not_found', scan_id: scan.scan_id }, { status: 404 });
  }

  const fresh = parsed.data.fresh === true && isAdmin(request);

  // Serve a stored proposal before charging the limiter, same as a scan: re-reading
  // your own result should not cost anything.
  if (!fresh) {
    const existing = await store.latestRedesignForScan(scan.scan_id, parsed.data.leak_id);
    if (existing) return Response.json({ ...existing, served_from_store: true });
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
            ? 'this instance is generating as much as it will in a minute'
            : 'too many scans or proposals from this caller in the last minute',
      },
      { status: 429, headers: { 'retry-after': String(limit.retryAfterSec) } },
    );
  }

  try {
    const proposal = await proposeRedesign({
      scan,
      ...(parsed.data.leak_id !== undefined ? { leakId: parsed.data.leak_id } : {}),
    });
    return Response.json({ ...proposal, served_from_store: false });
  } catch (error) {
    const message = (error as Error).message;
    return Response.json(
      {
        error: 'redesign_failed',
        provider: providerName(),
        reason: message,
        hint: /browser/i.test(message)
          ? 'install Chrome, or run `npx playwright install chromium`'
          : /regions/i.test(message)
            ? 'the crawl found no usable regions on this page'
            : 'retry, or re-scan the URL first',
      },
      { status: 502 },
    );
  }
}

/** Read a stored proposal by id, or list the ones belonging to a scan. */
export async function GET(request: Request): Promise<Response> {
  await bootstrap();
  const url = new URL(request.url);
  const store = getStore();

  const redesignId = url.searchParams.get('redesign_id');
  if (redesignId) {
    const proposal = await store.redesignById(redesignId);
    if (!proposal) return Response.json({ error: 'redesign_not_found' }, { status: 404 });
    return Response.json(proposal);
  }

  const scanId = url.searchParams.get('scan_id');
  if (!scanId) return Response.json({ error: 'scan_id_or_redesign_id_required' }, { status: 400 });

  const proposals = await store.redesignsForScan(scanId);
  return Response.json({
    scan_id: scanId,
    proposals: proposals.map((proposal) => ({
      redesign_id: proposal.redesign_id,
      leak_id: proposal.leak_id,
      leak_title: proposal.leak_title,
      summary: proposal.summary,
      moved: proposal.plan.filter((row) => row.action === 'moved_up' || row.action === 'moved_down').length,
      validation_passed: proposal.validation.passed,
      created_at: proposal.created_at,
    })),
  });
}
