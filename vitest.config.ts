import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html'],
      include: ['src/**/*.ts'],
      exclude: ['src/**/*.test.ts', 'src/cli.ts'],
      thresholds: {
        // Per spec §14: ≥85% on gates and config; adapters are best-effort.
        // We enforce thresholds per-directory below once those files exist.
      },
    },
  },
});
