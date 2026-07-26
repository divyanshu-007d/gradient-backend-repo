/**
 * Verify the pooler string reaches Postgres BEFORE the schema depends on it.
 *
 * Discovering an IPv6 or pooler problem after the Drizzle schema is written is
 * strictly more expensive than discovering it now, which is why this is a
 * first-class script and not a note in a README.
 *
 *   pnpm db:check
 */
import { closeDb, databaseUrl, getDb, isTransactionPooler } from '../client.js';

function redact(url: string): string {
  return url.replace(/:\/\/([^:]+):([^@]+)@/, '://$1:****@');
}

async function main(): Promise<void> {
  const url = databaseUrl();

  if (!url) {
    console.log('DATABASE_URL is not set (or still contains the <project-ref> placeholder).');
    console.log('');
    console.log('  1. cp .env.example .env.local');
    console.log('  2. Supabase dashboard → Connect → Session pooler (port 5432)');
    console.log('  3. Paste it as DATABASE_URL, then run: pnpm db:check');
    console.log('');
    console.log('Until then the local file store is used, so everything else still runs.');
    process.exitCode = 1;
    return;
  }

  console.log('url      :', redact(url));
  console.log('pooler   :', isTransactionPooler(url) ? 'transaction (:6543)' : 'session (:5432)');
  console.log('prepare  :', isTransactionPooler(url) && process.env.PGX_PREPARE !== 'true' ? 'false' : 'true');

  if (url.includes('db.') && url.includes('.supabase.co')) {
    console.warn(
      '\nWARNING: this looks like the DIRECT connection. It is IPv6-only on the free tier and fails on many ISPs. Prefer the session pooler.',
    );
  }

  const handle = getDb();
  if (!handle) {
    console.error('could not construct a client');
    process.exitCode = 1;
    return;
  }

  const started = Date.now();
  try {
    const [row] = await handle.sql`select 1 as ok, version() as version`;
    console.log(`\nconnected in ${Date.now() - started}ms`);
    console.log('server   :', String(row?.version ?? '').split(' ').slice(0, 2).join(' '));

    // pgvector on day one, before the schema push, so Stage 2 of ledger
    // maturation isn't a migration later.
    await handle.sql`create extension if not exists vector`;
    const [ext] = await handle.sql`select extversion from pg_extension where extname = 'vector'`;
    console.log('pgvector :', ext?.extversion ? `enabled (${ext.extversion})` : 'MISSING');

    console.log('\nOK — safe to run: pnpm db:push');
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`\nFAILED after ${Date.now() - started}ms:`, message);

    if (/ENETUNREACH|EHOSTUNREACH|ENOTFOUND/.test(message)) {
      console.error('\nLooks like a network/DNS reachability problem. If you are on the direct');
      console.error('connection, switch to the session pooler — the direct host is IPv6-only.');
    }
    if (/prepared statement/i.test(message)) {
      console.error('\nPrepared-statement error: switch to the transaction pooler on :6543 and');
      console.error('set PGX_PREPARE=false in .env.local.');
    }
    if (/password authentication failed/i.test(message)) {
      console.error('\nCheck the password, and that the user is postgres.<project-ref> for the pooler.');
    }
    process.exitCode = 1;
  } finally {
    await closeDb();
  }
}

void main();
