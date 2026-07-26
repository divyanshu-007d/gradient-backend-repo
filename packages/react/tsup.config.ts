import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm', 'cjs'],
  dts: true,
  sourcemap: true,
  clean: true,
  // Treeshake runs a rollup pass that strips module-level directives, which
  // silently removes the `"use client"` banner and makes every export blow up in
  // a Next.js server component. The package is ~6KB; there is nothing to shake.
  treeshake: false,
  target: 'es2020',
  external: ['react', 'react-dom'],
  banner: { js: '"use client";' },
});
