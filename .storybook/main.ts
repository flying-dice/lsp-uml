/**
 * Storybook for the canvas webview's Svelte components
 * (boards/project-backlog/27-canvas-storybook.md,
 * decisions/13-canvas-storybook-toolchain.md).
 *
 * ## Why this can use Vite when the webview build cannot
 *
 * Card 09 rejected Vite as the *webview bundler* because the newest
 * `@sveltejs/vite-plugin-svelte` (7.x) peers on `vite ^8` while this repo's
 * vitest 2 pins `vite ^5`. Storybook 10 does not force that choice on us:
 * `@storybook/svelte-vite` peers `vite: ^5 || ^6 || ^7 || ^8` and
 * `@sveltejs/vite-plugin-svelte: ^2 … ^7`, so it runs perfectly happily on the
 * vite 5.4 that vitest already put in the tree, paired with
 * `@sveltejs/vite-plugin-svelte@4.0.4` (peers `vite ^5`, `svelte ^5`).
 *
 * Nothing here touches the shipped bundle: `npm run build` is still esbuild
 * (webview/canvas/build.mjs). Vite exists in this repo for Storybook and for
 * vitest's own transform pipeline, and for nothing else.
 *
 * ## Why the plugins are added here rather than in a vite.config.ts
 *
 * `@storybook/svelte-vite` contributes docgen and the Svelte *renderer*, but it
 * does not add `vite-plugin-svelte` — it expects the project's own Vite config
 * to have it. This repo deliberately has no root `vite.config.ts`: vitest reads
 * one when its own config does not exist, and a stray root config is exactly
 * the kind of action-at-a-distance that would make `npm test` depend on
 * Storybook. So the two plugins Storybook needs are added in `viteFinal`,
 * where they are scoped to Storybook and nothing else.
 *
 * ## Tailwind
 *
 * `.storybook/preview.ts` imports the *real* `webview/canvas/src/app.css`, so
 * the stories are styled by the same `@theme` token mapping the extension
 * ships — a token that is wrong here is wrong in the webview too. Tailwind v4
 * is CSS-first, so the only wiring needed is its Vite plugin; the `@source`,
 * `@theme` and `@layer` directives all live in `app.css` as before.
 */

import { svelte } from '@sveltejs/vite-plugin-svelte';
import type { StorybookConfig } from '@storybook/svelte-vite';
import tailwindcss from '@tailwindcss/vite';

const config: StorybookConfig = {
  framework: { name: '@storybook/svelte-vite', options: {} },
  // Stories live next to the components they document, under the canvas app,
  // so `npm run typecheck:canvas` (svelte-check, webview/canvas/tsconfig.json)
  // type-checks them along with everything else in that tree.
  stories: ['../webview/canvas/src/**/*.stories.ts'],
  addons: [],
  core: { disableTelemetry: true },
  viteFinal: (viteConfig) => ({
    ...viteConfig,
    plugins: [
      svelte({
        // `@storybook/svelte`'s own preview components are shipped as
        // uncompiled `.svelte` under node_modules, so the default
        // "skip node_modules" filter would leave them to rollup, which cannot
        // parse them. Compiling them here is what makes the renderer work.
        include: ['**/*.svelte'],
        // svelte-flow resolves through the `svelte` export condition to
        // uncompiled sources, the same way the esbuild build takes them; its
        // `state_referenced_locally` warnings are not ours to fix.
        onwarn: (warning, handler) => {
          if (warning.filename?.includes('node_modules') === true) {
            return;
          }
          handler?.(warning);
        },
      }),
      ...(viteConfig.plugins ?? []),
      tailwindcss(),
    ],
  }),
};

export default config;
