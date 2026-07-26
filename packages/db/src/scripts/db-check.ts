/**
 * `pnpm db:check` — inspect the local SQLite store.
 *
 * Replaces a connectivity check with something that can actually be wrong: schema
 * creation, row counts, and the one structural property the pitch claims out loud.
 */
import { SqliteStore, defaultSqlitePath } from '../sqlite.js';

const path = defaultSqlitePath();
console.log(`store: sqlite\nfile:  ${path}\n`);

let store: SqliteStore;
try {
  // The constructor creates the schema, so opening is the check.
  store = new SqliteStore(path);
} catch (err) {
  console.error('could not open the SQLite store:', err);
  console.error('\nnode:sqlite ships with Node 24. Check `node -p "require(\'node:sqlite\')"`.');
  process.exit(1);
}

const counts = store.counts();
const width = Math.max(...counts.map((c) => c.table.length));
for (const { table, rows } of counts) {
  console.log(`  ${table.padEnd(width)}  ${rows.toLocaleString().padStart(9)}`);
}
const total = counts.reduce((sum, c) => sum + c.rows, 0);
console.log(`\n  ${'total'.padEnd(width)}  ${total.toLocaleString().padStart(9)}`);

/**
 * The tenant boundary, asserted against the actual schema.
 *
 * ARCHITECTURE and PITCH both claim the Pattern Ledger cannot leak another
 * tenant's content because there is no column that could hold it. That is a
 * checkable statement, so it gets checked — and this exits non-zero if someone
 * ever adds the column.
 */
console.log('\ntenant boundary:');
const ledgerColumns = store.columns('pattern_ledger');
console.log(`  pattern_ledger columns: ${ledgerColumns.join(', ')}`);

const leaks = ledgerColumns.filter((c) => /tenant|customer|copy|content|label|url/i.test(c));
if (leaks.length > 0) {
  console.error(`\n  FAIL: pattern_ledger has tenant-scoped or content columns: ${leaks.join(', ')}`);
  console.error('  The cross-tenant pooling boundary is structural. Adding these breaks it.');
  store.close();
  process.exit(1);
}
console.log('  ok — no tenant_id and no content columns. Pooling boundary is structural.');

if (process.env.DATABASE_URL) {
  console.log(
    '\nnote: DATABASE_URL is set but v1 runs on SQLite (DECISIONS D-40).\n' +
      '      The Drizzle Postgres schema in src/schema.ts is the multi-tenant target.',
  );
}

store.close();
console.log('\nstore is healthy.');
