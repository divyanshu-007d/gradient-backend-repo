import { existsSync, readFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { fromWorkspaceRoot } from '@gradient/engine';

export const runtime = 'nodejs';

/**
 * Serve a crawl or render screenshot.
 *
 * Screenshots are written to `.cache/screenshots`, deliberately outside `public/`:
 * they are generated artifacts about third-party sites, and putting them in the
 * static directory would make every one of them permanently and publicly
 * addressable by anyone who guessed a filename.
 *
 * The name is therefore validated rather than trusted. `basename` alone would stop
 * `../../.env`, but a strict allowlist pattern is what stops the next traversal
 * trick nobody has thought of yet — this endpoint takes a user-supplied string and
 * turns it into a filesystem read, which is exactly the shape of a path-traversal
 * bug.
 */
const SAFE_NAME = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,120}\.png$/;

export async function GET(request: Request): Promise<Response> {
  const name = new URL(request.url).searchParams.get('name');
  if (!name) return new Response('name required', { status: 400 });

  // Both: reject anything that is not a plain png filename, AND strip any path
  // component that survived. Belt and braces on the one call that touches the disk.
  if (!SAFE_NAME.test(name) || basename(name) !== name) {
    return new Response('invalid name', { status: 400 });
  }

  const dir = fromWorkspaceRoot('.cache/screenshots', process.env.GRADIENT_SCREENSHOT_DIR);
  const path = resolve(dir, name);

  // Final containment check: the resolved path must still be inside the directory.
  if (!path.startsWith(resolve(dir))) return new Response('invalid name', { status: 400 });
  if (!existsSync(path)) return new Response('not found', { status: 404 });

  const body = readFileSync(path);
  return new Response(new Uint8Array(body), {
    headers: {
      'content-type': 'image/png',
      // Generated artifacts are immutable once written; the filename carries a hash.
      'cache-control': 'public, max-age=3600',
    },
  });
}
