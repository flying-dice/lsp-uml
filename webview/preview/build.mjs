/**
 * Build for the PlantUML preview webview
 * (boards/project-backlog/06, boards/project-backlog/31).
 *
 * ## One pass, one file
 *
 * The same shape as webview/three/build.mjs, and for the same reasons:
 *
 * - **No stylesheet pass.** The preview's chrome is a nonce'd `<style>` block
 *   written into the document by `src/preview/html.ts`. Unlike the canvas there
 *   is no Tailwind and no component CSS, so there is nothing for
 *   `@tailwindcss/cli` to compile.
 * - **No copied asset here.** `@plantuml/core`'s two files *are* copied beside
 *   this bundle, but by esbuild.mjs, which already did it before this build
 *   existed: they are finished, self-contained browser scripts (one of them a
 *   WebAssembly Graphviz), loaded lazily and by URL, and bundling them would
 *   turn a ~5 MB lazy import into a ~5 MB eager one.
 *
 * The engine is reached with a dynamic `import(plantumlUri)` where the URI is an
 * `asWebviewUri` known only at run time, so esbuild leaves it alone — there is
 * nothing to resolve at build time.
 *
 * ## Why this replaced an inline script
 *
 * Until card 31 the whole preview client was a template literal inside
 * src/preview/html.ts: untyped, unimportable, and therefore hand-writing the
 * protocol message literals that `src/preview/protocol.ts` was supposed to be
 * the single definition of. Giving it a build target is what let it import the
 * real guards and constructors, and what let its logic grow tests.
 *
 * The output is deliberately self-contained — `format: 'esm'`, no splitting —
 * so the host's HTML points one nonce'd `<script type="module">` at a fixed
 * name and the CSP admits nothing beyond that nonce and `cspSource`.
 *
 * Assets land in `out/media/` for the same reason everything else does:
 * `.vscodeignore` excludes `node_modules/**` from the VSIX but ships `out/`.
 *
 * ## Watch
 *
 * `--watch` runs esbuild in watch mode. A webview does not hot-reload — VS Code
 * caches `webview.html` — so the dev loop is: rebuild on save, then run
 * "Developer: Reload Webviews" from the command palette (or reopen the panel).
 */

import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { mkdir } from 'node:fs/promises';

import { context } from 'esbuild';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const outDir = join(repoRoot, 'out', 'media', 'preview');

/**
 * Build (or watch) the preview client.
 *
 * @param {{ watch?: boolean, production?: boolean }} options
 * @returns {Promise<void>} resolves once a one-shot build is done; in watch
 *   mode it resolves as soon as the watcher is running.
 */
export async function buildPreview({ watch = false, production = false } = {}) {
  await mkdir(outDir, { recursive: true });

  const ctx = await context({
    entryPoints: [join(here, 'src', 'main.ts')],
    outfile: join(outDir, 'preview.js'),
    bundle: true,
    format: 'esm',
    // A VS Code webview is an up-to-date Electron/Chromium; no downlevelling.
    target: 'es2022',
    platform: 'browser',
    splitting: false,
    sourcemap: production ? false : 'inline',
    minify: production,
    logLevel: 'info',
  });

  if (watch) {
    await ctx.watch();
    return;
  }
  await ctx.rebuild();
  await ctx.dispose();
}

// CLI entry: `node webview/preview/build.mjs [--watch] [--production]`
if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  await buildPreview({
    watch: process.argv.includes('--watch'),
    production: process.argv.includes('--production'),
  });
}
