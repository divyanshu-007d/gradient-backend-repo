import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

/**
 * Locate the workspace root, rather than assuming how deep the process started.
 *
 * The old convention was `resolve(process.cwd(), '../../.cache/...')`, which is
 * correct only when the process starts inside `packages/<name>` or `apps/<name>`.
 * Run the same code from the repo root and it resolves to `/home/.cache` — outside
 * the project entirely. That surfaced as an EACCES trying to create
 * `/home/.cache/llm` during a scan, and it would just as happily have written cache
 * files into someone's home directory had the permissions allowed it.
 *
 * Walking up for `pnpm-workspace.yaml` makes every cache path independent of the
 * working directory.
 */
function findWorkspaceRoot(from: string): string | null {
  let current = resolve(from);
  for (let depth = 0; depth < 8; depth++) {
    if (existsSync(resolve(current, 'pnpm-workspace.yaml'))) return current;
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return null;
}

/**
 * Resolve a path relative to the workspace root.
 *
 * An absolute override is honoured as-is; a relative override is taken relative to
 * the root too, so `GRADIENT_SQLITE_PATH=.cache/gradient.db` means the same thing
 * regardless of where the command was run from.
 */
export function fromWorkspaceRoot(relative: string, override?: string | undefined): string {
  const target = override ?? relative;
  if (target.startsWith('/')) return target;
  const root = findWorkspaceRoot(process.cwd());
  // No workspace marker found: fall back to the cwd rather than guessing upward,
  // because writing outside the project is worse than writing somewhere visible.
  return resolve(root ?? process.cwd(), target);
}
