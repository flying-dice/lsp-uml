import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    // Extension-host tests run under @vscode/test-electron, not vitest.
    exclude: ['src/test/integration/**', 'node_modules/**', 'out/**', 'corpus/**'],
    environment: 'node',
  },
});
