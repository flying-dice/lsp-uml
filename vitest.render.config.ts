import { defineConfig } from 'vitest/config';

/**
 * The render-validity gate (`npm run test:render`,
 * boards/project-backlog/25-sequence-note-syntax-render-validity.md).
 *
 * Its own config, and its own `*.render.test.ts` suffix, because it is the one
 * suite that is not pure: it needs `npm run build` to have put `@plantuml/core`
 * in `out/media/plantuml/`, and it drives a headless Chromium. `npm test` stays
 * a sub-second pure-unit run — the default config excludes this pattern — and
 * this runs as a separate gate alongside `test:integration`.
 *
 * Single-threaded on purpose: the engine's cold start is the whole cost, so one
 * warm page rendering every case beats N processes each paying for their own.
 */
export default defineConfig({
  test: {
    include: ['src/**/*.render.test.ts'],
    exclude: ['node_modules/**', 'out/**', 'corpus/**'],
    environment: 'node',
    pool: 'forks',
    poolOptions: { forks: { singleFork: true } },
    testTimeout: 300_000,
    hookTimeout: 180_000,
  },
});
