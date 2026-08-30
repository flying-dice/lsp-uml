/**
 * Build for the 3D system view webview (boards/project-backlog/30,
 * decisions/16-3d-system-view.md).
 *
 * ## One pass, one file
 *
 * The canvas needs three passes and three output files — Tailwind, esbuild, and
 * a verbatim copy of elkjs's worker (webview/canvas/build.mjs). This needs one:
 *
 * - **No stylesheet.** The 3D view's chrome is a nonce'd `<style>` block written
 *   into the document by `src/three/html.ts`. That is what lets its CSP drop
 *   `'unsafe-inline'` from `style-src` altogether, which the canvas cannot do
 *   (svelte-flow positions with inline `transform` attributes).
 * - **No copied asset.** three.js is *bundled*, not copied beside the app the
 *   way elkjs's worker and `@plantuml/core` are. Those two are finished,
 *   self-contained browser scripts that would gain nothing from a bundler and
 *   are loaded lazily. three.js is an ES module tree the view uses perhaps a
 *   third of; bundling lets esbuild drop the rest, and there is no lazy path to
 *   protect because nothing renders until three.js is in memory.
 *
 * The output is deliberately self-contained — `format: 'esm'`, no splitting, no
 * dynamic imports — so the host's HTML can point one nonce'd `<script
 * type="module">` at a fixed name and the CSP never has to allow anything
 * beyond that nonce.
 *
 * Assets land in `out/media/` for the same reason everything else does:
 * `.vscodeignore` excludes `node_modules/**` from the VSIX but ships `out/`.
 *
 * ## Watch
 *
 * `--watch` runs esbuild in watch mode. A webview does not hot-reload — VS Code
 * caches `webview.html` — so the dev loop is: rebuild on save, then run
 * "Developer: Reload Webviews" from the command palette (or reopen the view).
 */

import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { mkdir } from 'node:fs/promises';

import { context } from 'esbuild';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const outDir = join(repoRoot, 'out', 'media', 'three');

/**
 * Build (or watch) the 3D view app.
 *
 * @param {{ watch?: boolean, production?: boolean }} options
 * @returns {Promise<void>} resolves once a one-shot build is done; in watch
 *   mode it resolves as soon as the watcher is running.
 */
export async function buildThreeView({ watch = false, production = false } = {}) {
  await mkdir(outDir, { recursive: true });

  const ctx = await context({
    entryPoints: [join(here, 'src', 'main.ts')],
    outfile: join(outDir, 'three-view.js'),
    bundle: true,
    format: 'esm',
    // A VS Code webview is an up-to-date Electron/Chromium; no downlevelling.
    target: 'es2022',
    platform: 'browser',
    splitting: false,
    sourcemap: production ? false : 'inline',
    minify: production,
    logLevel: 'info',
    // three.js publishes an ES-module build through the `module`/`import`
    // conditions; taking it (rather than the UMD `main`) is what makes the
    // unused two thirds of the library tree-shakeable.
    conditions: ['browser', 'import'],
    mainFields: ['module', 'browser', 'main'],
  });

  if (watch) {
    await ctx.watch();
    return;
  }
  await ctx.rebuild();
  await ctx.dispose();
}

// CLI entry: `node webview/three/build.mjs [--watch] [--production]`
if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  await buildThreeView({
    watch: process.argv.includes('--watch'),
    production: process.argv.includes('--production'),
  });
}
