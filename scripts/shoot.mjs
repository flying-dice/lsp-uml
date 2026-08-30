/**
 * `npm run shoot` — render the storefront gallery from real harvest dumps.
 *
 * The second half of the capture pipeline. `npm run capture`
 * (src/test/integration/capture.ts) runs a live language server inside a real
 * VS Code and writes the `UmlModel`s, `CallGraph`s and `Scene3dModel`s it
 * actually produced to JSON. This script renders those exact dumps through the
 * production emitters and the production webview bundles, in a headless
 * Chromium, and writes `images/*.png`.
 *
 * ## The rule the two halves exist to enforce
 *
 * A screenshot on the listing page is a claim about what the extension does. So
 * no picture here is allowed to be drawn from a fixture: the model always comes
 * from a server, and the pixels always come from the code that ships. Card 32's
 * review caught the alternative — hand-built models showing `+`/`-`/`#`
 * visibility glyphs no provider reports, `<<external>>` stubs the hierarchy pass
 * cannot emit, and an `<<external>>` sequence participant that the shipped
 * default (`lsp-uml.sequence.includeExternal: false`) filters out.
 *
 * ## Why a browser
 *
 * Both render targets *are* browsers. `@plantuml/core` is a TeaVM build that
 * runs in the webview, and the canvas is a Svelte app. Anything that rendered
 * them another way would be measuring a different program. The documents are the
 * real ones too — `renderCanvasHtml`, `renderPreviewHtml` and `renderThreeHtml`,
 * CSP and all. The two things a webview host supplies and a plain page does not
 * (the `acquireVsCodeApi` handle and the `--vscode-*` theme variables) are
 * injected before load, which is exactly what VS Code does.
 */

import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdir, readFile, readdir, stat } from 'node:fs/promises';

import { build } from 'esbuild';
import { chromium } from 'playwright';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DUMPS = process.env.LSP_UML_CAPTURE_DIR ?? path.join(ROOT, '.vscode-test', 'capture');
const IMAGES = process.env.LSP_UML_IMAGES_DIR ?? path.join(ROOT, 'images');
const MEDIA = path.join(ROOT, 'out', 'media');

/** Viewport width every shot is composed for; matches the gallery's 1400px. */
const WIDTH = 1400;

/**
 * `LSP_UML_SHOTS=self-harvest,sequence-canvas` renders only those files. The
 * PlantUML engine takes the best part of a minute to boot, so re-shooting one
 * canvas picture while composing it should not pay for the whole gallery.
 */
const ONLY = (process.env.LSP_UML_SHOTS ?? '')
  .split(',')
  .map((name) => name.trim())
  .filter((name) => name !== '');
const wanted = (file) => ONLY.length === 0 || ONLY.includes(file.replace(/\.png$/u, ''));

// ---------------------------------------------------------------------------
// The production modules, bundled for Node
// ---------------------------------------------------------------------------

/**
 * `emit.ts`, `html.ts` and the two protocol modules are pure TypeScript with no
 * `vscode` import — that is a deliberate property of this codebase, and it is
 * what lets this script call the very functions the extension calls instead of
 * reimplementing them.
 */
async function loadProduction() {
  // Not into `out/`: that directory ships in the vsix, and a bundle only this
  // script imports has no business in a published package.
  const outfile = path.join(ROOT, '.vscode-test', 'shoot-production.mjs');
  await build({
    stdin: {
      contents: `
        export { emitClassDiagram } from './src/render/plantuml/emit';
        export { emitSequenceDiagram } from './src/render/plantuml/emitSequence';
        export { renderPreviewHtml } from './src/preview/html';
        export { renderCanvasHtml } from './src/canvas/html';
        export { renderThreeHtml } from './src/three/html';
        export { callGraphMessage, modelMessage, themeMessage } from './src/canvasBridge/protocol';
        export { sceneMessage, threeThemeMessage } from './src/threeBridge/protocol';
      `,
      resolveDir: ROOT,
      loader: 'ts',
    },
    bundle: true,
    format: 'esm',
    platform: 'node',
    outfile,
    logLevel: 'warning',
  });
  return import(`${outfile}?t=${Date.now()}`);
}

// ---------------------------------------------------------------------------
// A static origin for the webview assets
// ---------------------------------------------------------------------------

const CONTENT_TYPES = {
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
};

/**
 * Serves `out/media/**` plus whatever documents this run generated. One origin
 * for both, because the webview documents point `<script type="module">` at the
 * bundles and a module import across origins would be blocked before CSP even
 * spoke.
 */
async function serve(documents) {
  const server = http.createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://localhost');
    const generated = documents.get(url.pathname);
    if (generated !== undefined) {
      response.writeHead(200, { 'content-type': CONTENT_TYPES['.html'] });
      response.end(generated);
      return;
    }
    const file = path.join(MEDIA, path.normalize(url.pathname).replace(/^(\.\.[/\\])+/u, ''));
    readFile(file).then(
      (body) => {
        response.writeHead(200, {
          'content-type': CONTENT_TYPES[path.extname(file)] ?? 'application/octet-stream',
        });
        response.end(body);
      },
      () => {
        response.writeHead(404).end('not found');
      },
    );
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  return { origin, close: () => new Promise((resolve) => server.close(resolve)) };
}

// ---------------------------------------------------------------------------
// The two things a webview host supplies
// ---------------------------------------------------------------------------

/**
 * VS Code's own Dark Modern values for the `--vscode-*` variables the webviews
 * read, lifted from `.storybook/vscode-theme.css` rather than restated — one
 * file defines "what the host would have injected", and both the Storybook run
 * and this script consult it.
 */
async function darkThemeVariables() {
  const css = await readFile(path.join(ROOT, '.storybook', 'vscode-theme.css'), 'utf8');
  const block = css.slice(css.indexOf(":root[data-vscode-theme='dark']"));
  const body = block.slice(block.indexOf('{') + 1, block.indexOf('}'));
  const variables = {};
  for (const declaration of body.split(';')) {
    const at = declaration.indexOf(':');
    if (at > 0) {
      variables[declaration.slice(0, at).trim()] = declaration.slice(at + 1).trim();
    }
  }
  return variables;
}

/**
 * Stand in for the webview host: publish `acquireVsCodeApi`, paint the theme
 * variables onto the document element, and record everything the page posts
 * back so a shot can wait for the `ready` handshake instead of sleeping.
 *
 * Injected through `addInitScript`, which runs before any page script — the same
 * ordering guarantee VS Code gives — and is not subject to the document's CSP,
 * so the real `renderCanvasHtml` policy is exercised unweakened.
 */
function hostShim(variables) {
  return `(() => {
    window.__posted = [];
    window.acquireVsCodeApi = () => ({
      postMessage: (message) => { window.__posted.push(message); },
      getState: () => undefined,
      setState: () => undefined,
    });
    const paint = () => {
      for (const [name, value] of Object.entries(${JSON.stringify(variables)})) {
        document.documentElement.style.setProperty(name, value);
      }
      document.documentElement.dataset.vscodeTheme = 'dark';
      // What VS Code puts on the body; the preview client reads it to choose
      // PlantUML's palette (webview/preview/src/theme.ts).
      document.body?.classList.add('vscode-body', 'vscode-dark');
    };
    if (document.documentElement) { paint(); }
    document.addEventListener('DOMContentLoaded', paint);
  })();`;
}

// ---------------------------------------------------------------------------
// Shot helpers
// ---------------------------------------------------------------------------

const dump = async (name) => JSON.parse(await readFile(path.join(DUMPS, name), 'utf8'));

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function shot(page, file, options = {}) {
  await mkdir(IMAGES, { recursive: true });
  const target = path.join(IMAGES, file);
  await (options.locator ?? page).screenshot({ path: target });
  console.log(`[shoot] ${file} — ${((await stat(target)).size / 1024).toFixed(0)} KB`);
}

/** Wait until the canvas app has laid out and drawn `expected` nodes. */
async function canvasSettled(page, expected) {
  await page.waitForFunction(
    (count) => document.querySelectorAll('.svelte-flow__node').length >= count,
    expected,
    { timeout: 60_000 },
  );
  // elk runs in a worker and svelte-flow animates the fit; both are short and
  // neither exposes a completion event to the outside.
  await wait(1_500);
}

// ---------------------------------------------------------------------------
// PlantUML
// ---------------------------------------------------------------------------

const PLANTUML_HARNESS = (origin) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8" /><title>shoot</title>
<style>
  html, body { margin: 0; background: #1f1f1f; }
  #frame { display: inline-block; padding: 28px; background: #1f1f1f; }
  #frame svg { display: block; }
</style>
</head>
<body>
<div id="frame"></div>
<script src="${origin}/plantuml/viz-global.js"></script>
<script type="module">
import { renderToString } from '${origin}/plantuml/plantuml.js';
window.__draw = (source) =>
  new Promise((resolve, reject) =>
    renderToString(source.split('\\n'), (svg) => {
      document.getElementById('frame').innerHTML = svg;
      resolve(svg);
    }, reject, { dark: true }));
window.__engineReady = true;
</script>
</body></html>`;

async function plantumlPage(context, origin) {
  const page = await context.newPage();
  await page.goto(`${origin}/page/plantuml`);
  await page.waitForFunction(() => window.__engineReady === true, undefined, { timeout: 120_000 });
  return page;
}

async function drawPlantuml(page, source, file) {
  const svg = await page.evaluate((text) => window.__draw(text), source);
  if (/Syntax Error/iu.test(svg)) {
    throw new Error(`${file}: PlantUML rejected the source`);
  }
  await shot(page, file, { locator: page.locator('#frame') });
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  const production = await loadProduction();
  const variables = await darkThemeVariables();

  const corpusModel = await dump('corpus-src.json');
  /**
   * The PlantUML class figure is a *smaller* scope than the canvas one, because
   * PlantUML lays a class diagram out in rows and cannot be told to wrap: the
   * eleven-type corpus renders 3097px wide and the seven-type domain folder
   * 2425px, and both downscale into a listing page as grey. Four types with a
   * real edge between them is the biggest scope that still renders at a width a
   * README can show at something near 1:1.
   */
  const classModel = await dump(process.env.LSP_UML_CLASS_DUMP ?? 'model-src-preview.json');
  const classTitle = process.env.LSP_UML_CLASS_TITLE ?? 'src/preview';
  /**
   * The self-harvest figure is a *folder*, not the whole tree. `model-src.json`
   * is 185 real types and the canvas fits them into the viewport at zoom 0.2,
   * where a member row is four pixels tall: true, and unreadable, which is not a
   * screenshot. `src/harvest` is the same extension, the same server and the
   * same code path at a size a reader can actually read.
   */
  const selfModel = await dump(process.env.LSP_UML_SELF_DUMP ?? 'model-src-harvest.json');
  const selfHeight = Number(process.env.LSP_UML_SELF_HEIGHT ?? 1400);
  const checkout = await dump('corpus-calls-checkout.json');
  /** The canvas sequence figure: a real self-harvest walk at the shipped defaults. */
  const canvasCalls = await dump(process.env.LSP_UML_SEQ_DUMP ?? 'calls-buildScene3dModel.json');
  /**
   * Narrower than the gallery's 1400 on purpose. A three-lifeline diagram is
   * about 340px of drawing, and `fitView` caps at zoom 1.1, so a 1400px frame
   * would be three quarters empty background. Shrinking the frame instead of
   * blowing up the diagram keeps the pixels honest: this is the canvas at the
   * zoom it actually uses.
   */
  const seqWidth = Number(process.env.LSP_UML_SEQ_WIDTH ?? 900);
  const seqHeight = Number(process.env.LSP_UML_SEQ_HEIGHT ?? 800);
  const scene = await dump('corpus-scene.json');

  const classSource = production.emitClassDiagram(classModel, { title: classTitle });
  const sequenceSource = production.emitSequenceDiagram(checkout.graph, {
    title: checkout.callable.qualifiedName,
  });

  const documents = new Map();
  const { origin, close } = await serve(documents);
  documents.set('/page/plantuml', PLANTUML_HARNESS(origin));
  documents.set(
    '/page/canvas',
    production.renderCanvasHtml({
      nonce: 'shootnonce',
      cspSource: origin,
      scriptUri: `${origin}/canvas/canvas.js`,
      styleUri: `${origin}/canvas/canvas.css`,
      title: 'LSP UML canvas',
    }),
  );
  documents.set(
    '/page/preview',
    production.renderPreviewHtml({
      nonce: 'shootnonce',
      cspSource: origin,
      plantumlUri: `${origin}/plantuml/plantuml.js`,
      vizUri: `${origin}/plantuml/viz-global.js`,
      previewUri: `${origin}/preview/preview.js`,
      source: classSource,
      title: classTitle,
    }),
  );
  documents.set(
    '/page/three',
    production.renderThreeHtml({
      nonce: 'shootnonce',
      cspSource: origin,
      scriptUri: `${origin}/three/three-view.js`,
      title: 'LSP UML 3D',
    }),
  );

  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: WIDTH, height: 900 } });
  await context.addInitScript(hostShim(variables));

  try {
    // --- PlantUML: a real corpus harvest, and a real self-harvest ------------
    if (wanted('class-diagram.png') || wanted('sequence-diagram.png')) {
      const uml = await plantumlPage(context, origin);
      if (wanted('class-diagram.png')) {
        await drawPlantuml(uml, classSource, 'class-diagram.png');
      }
      if (wanted('sequence-diagram.png')) {
        await drawPlantuml(uml, sequenceSource, 'sequence-diagram.png');
      }
      await uml.close();
    }

    // --- The canvas, on the corpus harvest -----------------------------------
    if (wanted('canvas.png')) {
      const canvas = await context.newPage();
      await canvas.goto(`${origin}/page/canvas`);
      await canvas.evaluate(
        ([model, theme]) => {
          window.postMessage(theme, '*');
          window.postMessage(model, '*');
        },
        [production.modelMessage(corpusModel, 1), production.themeMessage('dark')],
      );
      await canvasSettled(canvas, corpusModel.entities.length);
      await shot(canvas, 'canvas.png');
      await canvas.close();
    }

    // --- The canvas, on one folder of lsp-uml's own src -----------------------
    if (wanted('self-harvest.png')) {
      const self = await context.newPage();
      await self.setViewportSize({ width: WIDTH, height: selfHeight });
      await self.goto(`${origin}/page/canvas`);
      await self.evaluate(
        ([model, theme]) => {
          window.postMessage(theme, '*');
          window.postMessage(model, '*');
        },
        [production.modelMessage(selfModel, 1), production.themeMessage('dark')],
      );
      await canvasSettled(self, Math.min(selfModel.entities.length, 100));
      await shot(self, 'self-harvest.png');
      await self.close();
    }

    // --- The canvas, on a real sequence walk ----------------------------------
    if (wanted('sequence-canvas.png')) {
      const sequence = await context.newPage();
      await sequence.setViewportSize({ width: seqWidth, height: seqHeight });
      await sequence.goto(`${origin}/page/canvas`);
      await sequence.evaluate(
        ([graph, theme]) => {
          window.postMessage(theme, '*');
          window.postMessage(graph, '*');
        },
        [production.callGraphMessage(canvasCalls.graph, 1), production.themeMessage('dark')],
      );
      // No elk here: the sequence geometry is a pure function of the graph
      // (decisions/14), so the lifelines are final as soon as they exist.
      await sequence.waitForSelector('[data-testid="sequence-view"]', { timeout: 60_000 });
      await sequence.waitForFunction(
        (count) => document.querySelectorAll('.svelte-flow__node').length >= count,
        canvasCalls.graph.participants.length,
        { timeout: 60_000 },
      );
      await wait(1_500);
      await shot(sequence, 'sequence-canvas.png');
      await sequence.close();
    }

    // --- The preview panel, source pane open ---------------------------------
    if (wanted('preview-panel.png')) {
      const preview = await context.newPage();
      await preview.setViewportSize({ width: WIDTH, height: 640 });
      await preview.goto(`${origin}/page/preview`);
      await preview.waitForSelector('#diagram svg', { timeout: 120_000 });
      await preview.click('#toggle-source');
      // Two clicks of the zoom-out button: at 100% the diagram is wider than the
      // half-pane the source view leaves it, and a clipped diagram in a figure
      // about a panel reads as a broken panel.
      await preview.click('#zoom-out');
      await preview.click('#zoom-out');
      await wait(500);
      await shot(preview, 'preview-panel.png');
      await preview.close();
    }

    // --- The 3D view ----------------------------------------------------------
    if (wanted('3d-view.png')) {
      const three = await context.newPage();
      await three.setViewportSize({ width: WIDTH, height: 760 });
      await three.goto(`${origin}/page/three`);
      await three.evaluate(
        ([message, theme]) => {
          window.postMessage(theme, '*');
          window.postMessage(message, '*');
        },
        [production.sceneMessage(scene, 1), production.threeThemeMessage('dark')],
      );
      await wait(4_000);
      await shot(three, '3d-view.png');
      await three.close();
    }
  } finally {
    await browser.close();
    await close();
  }

  console.log(`[shoot] gallery written to ${IMAGES}`);
  console.log(`[shoot] contents: ${(await readdir(IMAGES)).join(', ')}`);
}

main().catch((error) => {
  console.error('[shoot] failed:', error);
  process.exit(1);
});
