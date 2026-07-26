import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm', 'cjs'],
  dts: true,
  sourcemap: true,
  clean: true,
  target: 'es2022',
  // Playwright is loaded through a dynamic import at runtime and must never be
  // bundled — esbuild follows it into playwright-core's optional bidi transport
  // and fails on a dependency that is only needed for a protocol we don't use.
  external: ['postgres', 'drizzle-orm', 'playwright', 'playwright-core'],
});
