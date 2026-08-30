import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // The canvas webview's pure logic (bridge, reducer, model→graph mapping) is
    // covered here too: it is plain TypeScript with no DOM and no Svelte
    // runtime, so it needs no browser environment. Its *components* are not
    // covered — see docs/11-canvas-architecture.md.
    include: ['src/**/*.test.ts', 'webview/**/*.test.ts'],
    // Extension-host tests run under @vscode/test-electron, not vitest. The
    // render-validity gate needs a build and a headless browser, so it has its
    // own config and its own npm script (`npm run test:render`,
    // vitest.render.config.ts) — this run stays pure and sub-second.
    exclude: [
      'src/test/integration/**',
      'src/**/*.render.test.ts',
      'node_modules/**',
      'out/**',
      'corpus/**',
    ],
    environment: 'node',
  },
});
