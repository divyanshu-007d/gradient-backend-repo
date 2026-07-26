/**
 * `pnpm db:push` — create or update the local SQLite schema.
 *
 * Idempotent: every statement is `CREATE TABLE IF NOT EXISTS`, so running it twice
 * is a no-op and running it after adding a table adds only that table. This is the
 * same reasoning behind `drizzle-kit push` over generate + migrate (DECISIONS D-31)
 * — schema churns fast and there is no production data to protect.
 *
 * Note what this does NOT do: it never drops or alters an existing table. Renaming
 * a column means editing the DDL and deleting the file, which is the honest
 * tradeoff of a push-based workflow rather than a hidden data-loss risk.
 */
import { existsSync, statSync } from 'node:fs';
import { SqliteStore, defaultSqlitePath } from '../sqlite.js';

const path = defaultSqlitePath();
const existed = existsSync(path);

const store = new SqliteStore(path);
const counts = store.counts();
store.close();

const size = statSync(path).size;
console.log(`${existed ? 'updated' : 'created'} ${path} (${(size / 1024).toFixed(1)} KB)`);
console.log(`${counts.length} tables present, ${counts.reduce((s, c) => s + c.rows, 0).toLocaleString()} rows total`);
if (!existed) console.log('\nEmpty store. Run `pnpm seed:events` next (the dashboard must be running).');
