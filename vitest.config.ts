import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html'],
      include: ['src/**/*.ts'],
      exclude: [
        'src/**/*.test.ts',
        // CLI entry point exercised via spawned-process tests; v8 can't instrument it in-process.
        'src/init-cli.ts',
      ],
      thresholds: {
        'src/gates/**': {
          lines: 85,
          functions: 85,
          statements: 85,
          branches: 85,
        },
        'src/config/**': {
          lines: 85,
          functions: 85,
          statements: 85,
          branches: 85,
        },
      },
    },
  },
});
