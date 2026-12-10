import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    // DB test files share one test database and reset it, so they must not run in parallel.
    // Parallelism inside a test (e.g. 200 concurrent reservations) is unaffected.
    fileParallelism: false,
  },
});
