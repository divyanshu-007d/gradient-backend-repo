import { defineConfig } from 'tsup';

export default defineConfig([
  // npm package — the path a Tier 1 team takes, and what @gradient/react wraps.
  {
    entry: { index: 'src/index.ts' },
    format: ['esm', 'cjs'],
    dts: true,
    sourcemap: true,
    clean: true,
    treeshake: true,
    target: 'es2020',
  },
  // Script tag — Tier 0 zero-migration, and Tier 1 for teams without a build
  // step. Same source, one global.
  {
    entry: { 'g.global': 'src/script.ts' },
    format: ['iife'],
    globalName: 'Gradient',
    sourcemap: true,
    minify: true,
    treeshake: true,
    target: 'es2018',
    outExtension: () => ({ js: '.js' }),
  },
]);
