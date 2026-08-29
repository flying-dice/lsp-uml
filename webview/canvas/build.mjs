/**
 * Build for the canvas webview app.
 *
 * ## Why esbuild and not Vite
 *
 * Decision 04 assumed "a Vite multi-entry build". It is not what we shipped, for
 * a boringly practical reason: the current Vite (8.x) needs
 * `@sveltejs/vite-plugin-svelte` 7, whose peer range is `vite ^8`, while the
 * repo's vitest 2 depends on `vite ^5`. Taking Vite would have meant either
 * pinning it three majors back (vite 5.4 + vite-plugin-svelte 4.0.4) or
 * upgrading vitest for the whole repo — a large, unrelated change to a package
 * another agent is editing concurrently, in exchange for a feature we do not
 * use. We need exactly one thing from a webview bundler: "compile this Svelte
 * app into one self-contained JS file and one CSS file". esbuild already does
 * that, is already this repo's bundler (esbuild.mjs), already has the watch
 * story, and `esbuild-svelte` peers cleanly with everything installed.
 *
 * ## Three passes, three files
 *
 * 1. **Tailwind** (`@tailwindcss/cli`) compiles `src/app.css` — which imports
 *    Tailwind v4, svelte-flow's stylesheet, and our VS Code theme-variable
 *    bridge — into `out/media/canvas/canvas.css`. Tailwind v4 is CSS-first, so
 *    there is no `tailwind.config.js`; the `@theme`/`@source` directives live
 *    in `src/app.css`.
 * 2. **esbuild + esbuild-svelte** bundles `src/main.ts` into
 *    `out/media/canvas/canvas.js` as one ES module.
 * 3. **A copy** of elkjs's own `elk-worker.min.js` to
 *    `out/media/canvas/elk-worker.js` (decisions/06, decisions/09). It is not
 *    bundled, for the same reason the PlantUML engine is not: it is already a
 *    finished, self-contained browser script, and `elkjs/lib/elk-api.js` — the
 *    ~10 KB half that *is* bundled into canvas.js — already speaks its
 *    protocol. Keeping it out of canvas.js is what stops every canvas open from
 *    paying 1.4 MB for a layout that may never run.
 *
 * The output is deliberately *self-contained*: `format: 'esm'`, no code
 * splitting, no dynamic imports, no `manifest.json` to resolve at run time.
 * The host's HTML (src/canvas/html.ts) can then point a nonce'd `<script
 * type="module">` and a single `<link rel="stylesheet">` at fixed names, and
 * the CSP never has to allow anything beyond the nonce and `cspSource`.
 *
 * Assets land in `out/media/` for the same reason the PlantUML engine does:
 * `.vscodeignore` excludes `node_modules/**` from the VSIX but ships `out/`.
 *
 * ## Watch
 *
 * `--watch` runs both passes in watch mode. A webview does not hot-reload — VS
 * Code caches `webview.html` — so the dev loop is: rebuild happens on save,
 * then run "Developer: Reload Webviews" from the command palette (or reopen the
 * canvas). Documented in docs/11-canvas-architecture.md.
 */

import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { copyFile, mkdir } from 'node:fs/promises';

import { context } from 'esbuild';
import esbuildSvelte from 'esbuild-svelte';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const outDir = join(repoRoot, 'out', 'media', 'canvas');

/** The Tailwind CLI shipped by `@tailwindcss/cli`, invoked through node. */
const tailwindCli = join(repoRoot, 'node_modules', '@tailwindcss', 'cli', 'dist', 'index.mjs');

/**
 * Build (or watch) the canvas app.
 *
 * @param {{ watch?: boolean, production?: boolean }} options
 * @returns {Promise<void>} resolves once a one-shot build is done; in watch
 *   mode it resolves as soon as both watchers are running.
 */
export async function buildCanvas({ watch = false, production = false } = {}) {
  await mkdir(outDir, { recursive: true });
  await Promise.all([
    buildStyles({ watch, production }),
    buildScript({ watch, production }),
    copyElkWorker(),
  ]);
}

/**
 * elkjs's prebuilt web worker, verbatim (decisions/09-canvas-elk-worker-loading).
 * Renamed on the way so the webview asks for one stable filename regardless of
 * which elkjs build we take it from; `elkClient.ts` resolves it relative to
 * `canvas.js` through `import.meta.url`.
 *
 * There is nothing to watch: it changes only when the pinned elkjs version does.
 */
function copyElkWorker() {
  return copyFile(
    join(repoRoot, 'node_modules', 'elkjs', 'lib', 'elk-worker.min.js'),
    join(outDir, 'elk-worker.js'),
  );
}

function buildStyles({ watch, production }) {
  const args = [
    tailwindCli,
    '--input',
    join(here, 'src', 'app.css'),
    '--output',
    join(outDir, 'canvas.css'),
  ];
  if (production) {
    args.push('--minify');
  }
  if (watch) {
    args.push('--watch');
  }

  const child = spawn(process.execPath, args, { stdio: 'inherit' });

  if (watch) {
    // Nothing to await: the watcher owns the process until it is killed.
    child.on('exit', (code) => {
      if (code !== 0 && code !== null) {
        process.exitCode = code ?? 1;
      }
    });
    return Promise.resolve();
  }

  return new Promise((resolveBuild, rejectBuild) => {
    child.on('error', rejectBuild);
    child.on('exit', (code) =>
      code === 0 ? resolveBuild() : rejectBuild(new Error(`tailwindcss exited with ${code}`)),
    );
  });
}

async function buildScript({ watch, production }) {
  const ctx = await context({
    entryPoints: [join(here, 'src', 'main.ts')],
    outfile: join(outDir, 'canvas.js'),
    bundle: true,
    format: 'esm',
    // A VS Code webview is an up-to-date Electron/Chromium; no downlevelling.
    target: 'es2022',
    platform: 'browser',
    splitting: false,
    sourcemap: production ? false : 'inline',
    minify: production,
    logLevel: 'info',
    // svelte-flow's package resolves through the `svelte` export condition to
    // uncompiled `.svelte` sources, which esbuild-svelte then compiles.
    conditions: ['svelte', 'browser', 'import'],
    mainFields: ['svelte', 'browser', 'module', 'main'],
    // Every `.css` a dependency imports is folded into the JS-side CSS output;
    // we deliberately have none (svelte-flow's stylesheet comes in through
    // Tailwind's pass instead), so this only guards against a stray import.
    loader: { '.css': 'css' },
    plugins: [
      esbuildSvelte({
        // svelte-flow's own sources trip `state_referenced_locally` a handful
        // of times. They are not ours to fix and they drown out warnings from
        // webview/canvas/src, so only warnings from our own files are shown.
        filterWarnings: (warning) => !(warning.filename ?? '').includes('node_modules'),
        compilerOptions: {
          // Svelte 5 runes mode, and CSS injected by the component itself so a
          // component's <style> block does not need a second output file. It
          // becomes a nonce-less <style> element at run time, which is exactly
          // why the canvas CSP keeps 'unsafe-inline' in style-src.
          runes: true,
          css: 'injected',
          dev: !production,
        },
      }),
    ],
  });

  if (watch) {
    await ctx.watch();
    return;
  }
  await ctx.rebuild();
  await ctx.dispose();
}

// CLI entry: `node webview/canvas/build.mjs [--watch] [--production]`
if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  await buildCanvas({
    watch: process.argv.includes('--watch'),
    production: process.argv.includes('--production'),
  });
}
