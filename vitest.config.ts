import { defineConfig } from 'vitest/config';

// The database tests run the real migrations in an in-memory Postgres (PGlite); the rest are plain TypeScript.
export default defineConfig({
  test: {
    include: ['supabase/tests/**/*.test.ts', 'game/src/**/*.test.ts', 'lib/**/*.test.ts'],
    hookTimeout: 60_000,
    testTimeout: 30_000,
  },
});
