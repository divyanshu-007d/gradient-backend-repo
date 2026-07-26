import { MemoryStore, defaultStorePath } from './memory.js';
import { SqliteStore, defaultSqlitePath } from './sqlite.js';
import { databaseUrl } from './client.js';
import type { Store } from './types.js';

export * from './types.js';
export { MemoryStore, defaultStorePath } from './memory.js';
export { SqliteStore, defaultSqlitePath } from './sqlite.js';
export { getDb, closeDb, databaseUrl, isTransactionPooler, schema } from './client.js';
export type { Database } from './client.js';

/**
 * The store is a PROCESS singleton, held on globalThis.
 *
 * Module-scope memoisation is not enough. Next.js compiles each route handler
 * into its own module graph, so `@gradient/db` is instantiated more than once per
 * process — which gave every route its own `MemoryStore`, coordinating only
 * through a debounced file write.
 *
 * The failure that exposed this: `/api/admin/generate` wrote 12 candidates to its
 * own instance, and `/api/admin/rank` — compiled later, so constructed later —
 * read the file before that write had flushed and reported "no candidates". A
 * 750ms race producing an empty result is exactly the kind of bug that shows up
 * once, on stage, and is unreproducible afterwards.
 *
 * A global also survives dev hot-reload, which module scope does not.
 */
const STORE_KEY = Symbol.for('gradient.store');

type GlobalWithStore = typeof globalThis & { [STORE_KEY]?: Store };

/**
 * Pick a store.
 *
 * SQLite by default — DECISIONS D-40. It needs no credentials, no network and no
 * native build, which removes every failure mode that actually bit during this
 * build, and unlike the file store every write is a committed transaction.
 *
 * `GRADIENT_STORE=memory` forces the JSON file store. Kept because it is useful
 * for throwaway verification runs where durability is a cost rather than a
 * benefit, and because it is the fallback if `node:sqlite` is ever unavailable.
 *
 * `DATABASE_URL` is honoured only as an explicit opt-in to Postgres, which is the
 * multi-tenant target and not yet wired. It warns rather than silently doing
 * something else, because a store you did not choose is worse than an error.
 */
export function getStore(): Store {
  const holder = globalThis as GlobalWithStore;
  const existing = holder[STORE_KEY];
  if (existing) return existing;

  const requested = process.env.GRADIENT_STORE;

  if (requested === 'memory') {
    holder[STORE_KEY] = new MemoryStore(defaultStorePath());
    return holder[STORE_KEY];
  }

  if (requested === 'postgres' || (requested === undefined && databaseUrl() && process.env.GRADIENT_PG === '1')) {
    // The seam exists and every caller already talks to it, so switching is one
    // branch here once the Postgres store lands.
    console.warn(
      '[gradient/db] Postgres was requested but that store is not wired yet; falling back to SQLite. ' +
        'Unset GRADIENT_PG to silence this.',
    );
  }

  let created: Store;
  try {
    created = new SqliteStore(defaultSqlitePath());
  } catch (err) {
    // node:sqlite is built into Node 24. If it is genuinely missing, say so loudly
    // and keep working rather than failing to boot.
    console.warn('[gradient/db] could not open SQLite, falling back to the JSON file store:', err);
    created = new MemoryStore(defaultStorePath());
  }

  holder[STORE_KEY] = created;
  return created;
}

export function setStore(next: Store): void {
  (globalThis as GlobalWithStore)[STORE_KEY] = next;
}
