import { MemoryStore, defaultStorePath } from './memory.js';
import { databaseUrl } from './client.js';
import type { Store } from './types.js';

export * from './types.js';
export { MemoryStore, defaultStorePath } from './memory.js';
export { getDb, closeDb, databaseUrl, isTransactionPooler, schema } from './client.js';
export type { Database } from './client.js';

let store: Store | null = null;

/**
 * Pick a store.
 *
 * Postgres when DATABASE_URL is set, file-backed otherwise. The fallback is
 * deliberate and loud: the whole loop can be built and demoed without a
 * database, and a venue with no network degrades rather than dies.
 */
export function getStore(): Store {
  if (store) return store;

  if (databaseUrl()) {
    // The Postgres store lands with the schema push. Until then, the seam exists
    // and every caller already talks to it, so switching is one branch here.
    console.warn(
      '[gradient/db] DATABASE_URL is set but the Postgres store is not wired yet; using the local file store.',
    );
  }

  store = new MemoryStore(defaultStorePath());
  return store;
}

export function setStore(next: Store): void {
  store = next;
}
