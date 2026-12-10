import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    // Explicit limits (instead of relying on defaults): a test or hook that waits forever
    // fails instead of hanging. The whole run has an outer limit in scripts/run-tests.sh.
    testTimeout: 15_000,
    hookTimeout: 30_000,
    teardownTimeout: 10_000,
    // DB test files share one test database and reset it, so they must not run in parallel.
    // Parallelism inside a test (e.g. 200 concurrent reservations) is unaffected.
    fileParallelism: false,
  },
});
