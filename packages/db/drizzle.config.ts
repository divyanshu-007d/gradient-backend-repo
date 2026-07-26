import { defineConfig } from 'drizzle-kit';

/**
 * `drizzle-kit push`, not generate + migrate.
 *
 * Schema churns hourly in a hackathon and there is no production data to
 * protect. Generated migration files would be a stack of throwaway artifacts
 * and merge conflicts. See DECISIONS D-31.
 */
export default defineConfig({
  dialect: 'postgresql',
  schema: './src/schema.ts',
  out: './.drizzle',
  dbCredentials: {
    url: process.env.DATABASE_URL ?? '',
  },
  strict: true,
  verbose: true,
});
