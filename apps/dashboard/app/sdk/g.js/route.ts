import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Serve the script-tag bundle.
 *
 *   <script src="http://localhost:3000/sdk/g.js" data-key="pk_lumen_demo" async></script>
 *
 * Served from :3000 and loaded by a page on :3001, so this is a genuinely
 * cross-origin script load — the same shape as a real third-party install.
 */

const CANDIDATES = [
  resolve(process.cwd(), '../../packages/sdk/dist/g.global.js'),
  resolve(process.cwd(), '../packages/sdk/dist/g.global.js'),
  resolve(process.cwd(), 'node_modules/@gradient/sdk/dist/g.global.js'),
];

export async function GET(): Promise<Response> {
  const path = CANDIDATES.find((candidate) => existsSync(candidate));

  if (!path) {
    // A missing bundle is a build problem, not a runtime one. Fail with a message
    // a human can act on rather than a 404 that looks like a routing bug.
    return new Response(
      `console.error(${JSON.stringify('[gradient] SDK bundle not built. Run: pnpm --filter @gradient/sdk build')});`,
      { status: 503, headers: { 'content-type': 'application/javascript; charset=utf-8' } },
    );
  }

  const source = await readFile(path, 'utf8');

  return new Response(source, {
    headers: {
      'content-type': 'application/javascript; charset=utf-8',
      // The tag is loaded cross-origin by design.
      'access-control-allow-origin': '*',
      // No caching in dev: a rebuilt SDK should take effect on reload.
      'cache-control': 'no-store',
      'x-gradient-sdk': 'script-tag',
    },
  });
}
