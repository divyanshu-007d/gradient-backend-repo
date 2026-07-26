import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

/**
 * Locate the workspace root rather than assuming how deep the process started.
 *
 * `resolve(process.cwd(), '../../.cache/...')` is correct only when the process
 * starts inside `packages/<name>` or `apps/<name>`. Run the same code from the repo
 * root and it lands on `/home/.cache` — outside the project. That was observed as
 * an EACCES creating `/home/.cache/llm`, and with looser permissions it would have
 * silently written a database into a home directory instead of failing.
 *
 * Duplicated in `@gradient/engine` rather than shared, because `@gradient/db` is a
 * dependency of the engine and a shared util would invert that.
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

/** Absolute overrides pass through; relative ones resolve against the root. */
export function fromWorkspaceRoot(relative: string, override?: string | undefined): string {
  const target = override ?? relative;
  if (target.startsWith('/')) return target;
  const root = findWorkspaceRoot(process.cwd());
  return resolve(root ?? process.cwd(), target);
}
