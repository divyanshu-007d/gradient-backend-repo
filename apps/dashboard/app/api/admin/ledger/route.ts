import { getStore } from '@gradient/db';
import { LedgerCell } from '@gradient/schema';
import { z } from 'zod';
import { forbidden, isAdmin } from '@/lib/admin';
import { bootstrap } from '@/lib/bootstrap';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Pattern Ledger writes.
 *
 * Goes over HTTP for the same reason event seeding does: the dashboard holds the
 * store in process, so a script writing the file directly would be silently
 * overwritten on the next dashboard write. One writer, reached the same way.
 *
 * Note the shape of what can be written: `LedgerCell` has no tenant_id and no
 * free-text field. Even an operator with the admin token cannot put a customer's
 * copy or tree into the ledger, because the schema has nowhere to put it.
 */
const Body = z
  .object({
    cells: z.array(LedgerCell).min(1).max(2000),
  })
  .strict();

export async function POST(request: Request): Promise<Response> {
  if (!isAdmin(request)) return forbidden();
  await bootstrap();

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return Response.json({ error: 'invalid_json' }, { status: 400 });
  }

  const parsed = Body.safeParse(raw);
  if (!parsed.success) {
    return Response.json(
      { error: 'validation_failed', rejected: parsed.error.issues.slice(0, 10) },
      { status: 422 },
    );
  }

  await getStore().upsertLedgerCells(parsed.data.cells);
  const all = await getStore().ledgerCells();

  return Response.json({
    written: parsed.data.cells.length,
    total: all.length,
    simulated: all.filter((cell) => cell.source === 'simulated').length,
    observed: all.filter((cell) => cell.source === 'observed').length,
  });
}

export async function GET(request: Request): Promise<Response> {
  if (!isAdmin(request)) return forbidden();
  await bootstrap();
  const cells = await getStore().ledgerCells();
  return Response.json({ count: cells.length, cells });
}
