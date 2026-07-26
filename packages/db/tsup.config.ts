import { defineConfig } from 'tsup';

export default defineConfig({
  entry: { index: 'src/index.ts', schema: 'src/schema.ts' },
  format: ['esm', 'cjs'],
  dts: true,
  sourcemap: true,
  clean: true,
  target: 'es2022',
  // Node-only. Bundling these would drag a Postgres driver into the app bundle.
  external: ['postgres', 'drizzle-orm', 'drizzle-orm/pg-core', 'drizzle-orm/postgres-js'],
});
