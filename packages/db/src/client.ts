import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from './schema.js';

/**
 * Postgres client.
 *
 * Connection notes that cost real time to learn, so they live in code next to
 * the thing they affect:
 *
 * - Supabase's DIRECT connection is IPv6-only on the free tier and fails on many
 *   ISPs. Use the SESSION POOLER on :5432.
 * - If prepared-statement errors appear, switch to the TRANSACTION POOLER on
 *   :6543 and set PGX_PREPARE=false. Transaction pooling cannot hold a prepared
 *   statement across checkouts, so `prepare: true` breaks there.
 */

export type Database = ReturnType<typeof drizzle<typeof schema>>;

let cached: { sql: postgres.Sql; db: Database } | null = null;

export function databaseUrl(): string | null {
  const url = process.env.DATABASE_URL;
  return url && url.trim().length > 0 && !url.includes('<project-ref>') ? url : null;
}

export function isTransactionPooler(url: string): boolean {
  return url.includes(':6543');
}

export function getDb(): { sql: postgres.Sql; db: Database } | null {
  if (cached) return cached;

  const url = databaseUrl();
  if (!url) return null;

  // Explicit env wins; otherwise infer from the port, since the transaction
  // pooler is the case that requires prepare:false.
  const prepare =
    process.env.PGX_PREPARE === 'false' ? false : process.env.PGX_PREPARE === 'true' ? true : !isTransactionPooler(url);

  const sql = postgres(url, {
    prepare,
    max: 5,
    idle_timeout: 20,
    connect_timeout: 15,
    onnotice: () => undefined,
  });

  cached = { sql, db: drizzle(sql, { schema }) };
  return cached;
}

export async function closeDb(): Promise<void> {
  if (!cached) return;
  await cached.sql.end({ timeout: 5 });
  cached = null;
}

export { schema };
