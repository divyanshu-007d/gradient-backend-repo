import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Load the repo-root `.env.local`.
 *
 * Next only reads env files from its own project directory, which here is
 * `apps/dashboard`. The alternative was a second `.env.local` inside the app —
 * meaning the same credential copied into two files, one of which would go stale
 * and neither of which would obviously be the real one. A secret with two homes is
 * a secret nobody rotates correctly.
 *
 * Existing values win, so a shell-provided variable still overrides the file.
 */
function loadRootEnv() {
  const here = dirname(fileURLToPath(import.meta.url));
  const file = resolve(here, '../../.env.local');
  if (!existsSync(file)) return;

  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq < 1) continue;
    const key = trimmed.slice(0, eq).trim();
    // Values are taken literally apart from surrounding quotes: no interpolation,
    // so a `$` or `#` inside a key cannot be mangled.
    const value = trimmed
      .slice(eq + 1)
      .trim()
      .replace(/^(['"])(.*)\1$/, '$2');
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

loadRootEnv();

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Workspace packages are prebuilt by tsup (ESM + CJS + d.ts), so Next resolves
  // them through `exports` like any npm dependency. No transpilePackages needed —
  // which also means the app consumes them exactly as a customer would.
  serverExternalPackages: ['postgres', 'playwright'],
  /**
   * The loop pages moved under `/panel/[site]`.
   *
   * These paths are quoted in the README, in ARCHITECTURE, and in a run-of-show
   * somebody may be reading off a phone mid-demo. Redirecting costs four lines and
   * means none of those references becomes a 404; the alternative is finding out
   * which ones were stale by hitting one on stage.
   *
   * They point at the demo tenant because that is the only site these paths could
   * ever have meant — they predate the panel knowing about more than one.
   */
  async redirects() {
    const loop = ['clusters', 'diagnoses', 'candidates', 'experiments'];
    return [
      ...loop.map((segment) => ({
        source: `/${segment}`,
        destination: `/panel/lumen/${segment}`,
        permanent: false,
      })),
      { source: '/onboarding', destination: '/panel/lumen/contract', permanent: false },
    ];
  },
};

export default nextConfig;
