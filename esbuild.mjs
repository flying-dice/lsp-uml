import { context } from 'esbuild';
import { copyFile, mkdir } from 'node:fs/promises';

import { buildCanvas } from './webview/canvas/build.mjs';
import { buildPreview } from './webview/preview/build.mjs';
import { buildThreeView } from './webview/three/build.mjs';

const watch = process.argv.includes('--watch');
const production = process.argv.includes('--production');

/**
 * Webview assets: the PlantUML engine (decisions/05). `@plantuml/core` is a
 * browser ES module — it needs a DOM, so it runs inside the preview webview,
 * not in the extension host, and it is copied rather than bundled. It lands in
 * `out/media/` because `.vscodeignore` excludes `node_modules/**` from the
 * VSIX but ships `out/`.
 */
const assets = [
  ['node_modules/@plantuml/core/plantuml.js', 'out/media/plantuml/plantuml.js'],
  ['node_modules/@plantuml/core/viz-global.js', 'out/media/plantuml/viz-global.js'],
];

await mkdir('out/media/plantuml', { recursive: true });
await Promise.all(assets.map(([from, to]) => copyFile(from, to)));

/**
 * Three bundles, all CommonJS because the VS Code extension host `require`s them.
 * `vscode` is always external: it is injected by the host, never installed.
 * The integration bundles keep mocha/@vscode/test-electron external so they
 * resolve from node_modules at run time rather than being inlined.
 */
const bundles = [
  {
    entryPoints: ['src/extension.ts'],
    outfile: 'out/extension.js',
    external: ['vscode'],
  },
  {
    entryPoints: ['src/test/integration/index.ts'],
    outfile: 'out/test/integration/index.js',
    external: ['vscode', 'mocha'],
  },
  {
    entryPoints: ['src/test/integration/runTests.ts'],
    outfile: 'out/test/integration/runTests.js',
    external: ['vscode', '@vscode/test-electron'],
  },
];

const shared = {
  bundle: true,
  format: 'cjs',
  platform: 'node',
  target: 'node20',
  sourcemap: !production,
  minify: production,
  logLevel: 'info',
};

const contexts = await Promise.all(bundles.map((b) => context({ ...shared, ...b })));

if (watch) {
  await Promise.all(contexts.map((c) => c.watch()));
} else {
  await Promise.all(contexts.map(async (c) => {
    await c.rebuild();
    await c.dispose();
  }));
}

/**
 * The canvas webview app (boards/project-backlog/09) — a browser ES module plus
 * a stylesheet, so it needs its own esbuild+Tailwind pass rather than another
 * entry in `bundles` above. Driving it from here rather than chaining npm
 * scripts is what keeps `npm run build -- --production` and `npm run watch`
 * meaning the same thing for both halves of the extension.
 */
await buildCanvas({ watch, production });

/**
 * The experimental 3D system view (boards/project-backlog/30,
 * decisions/16-3d-system-view.md) — a second browser ES module, bundling
 * three.js. Driven from here for the same reason the canvas is: so that
 * `npm run build -- --production` and `npm run watch` mean the same thing for
 * every half of the extension.
 */
await buildThreeView({ watch, production });

/**
 * The preview webview's client (boards/project-backlog/31). It used to be a
 * template literal inside src/preview/html.ts, which is why it had no build
 * entry and no types; it is a browser ES module like the other two now, driven
 * from here for the same reason they are — so `npm run build -- --production`
 * and `npm run watch` mean the same thing for every half of the extension.
 */
await buildPreview({ watch, production });
