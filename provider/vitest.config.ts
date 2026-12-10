import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    // Explicit limits (instead of relying on defaults): a test or hook that waits forever
    // fails instead of hanging. The whole run has an outer limit in scripts/run-tests.sh.
    testTimeout: 5_000,
    hookTimeout: 10_000,
    teardownTimeout: 10_000,
  },
});
