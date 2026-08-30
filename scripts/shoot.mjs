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
 * `LSP_UML_SHOTS=java-canvas,sequence-canvas` renders only those files. The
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
        export { emitActivityDiagram } from './src/render/plantuml/emitActivity';
        export { emitUseCaseDiagram } from './src/render/plantuml/emitUseCase';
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
  const canvasHeight = Number(process.env.LSP_UML_CANVAS_HEIGHT ?? 1180);
  /**
   * The PlantUML class figure is a *smaller* scope than the canvas one, because
   * PlantUML lays a class diagram out in rows and cannot be told to wrap: the
   * eleven-type corpus renders 3097px wide and the seven-type domain folder
   * 2425px, and both downscale into a listing page as grey. A single corpus
   * *file* is the biggest scope that still renders at a width a README can show
   * at something near 1:1, and `domain/media.ts` is the one that carries real
   * hierarchy edges: three types, two generalizations.
   */
  const classModel = await dump(
    process.env.LSP_UML_CLASS_DUMP ?? 'corpus-src-domain-media-ts.json',
  );
  const classTitle = process.env.LSP_UML_CLASS_TITLE ?? 'domain/media.ts';
  /**
   * The second-language figure: the **Java** corpus, harvested by jdtls.
   *
   * Its dump does not come from `capture.ts` like every other one here, because
   * a plain test host has no Java server. It comes from the matrix profile,
   * which installs `redhat.java`, forces `java.server.launchMode: Standard` and
   * waits out the Maven import already — `src/test/integration/matrix.test.ts`
   * writes `matrix-java.json` when `LSP_UML_CAPTURE_DIR` is set. Same
   * `VscodeSymbolSource`, same folder scope, a different server answering.
   */
  const javaModel = await dump(process.env.LSP_UML_JAVA_DUMP ?? 'matrix-java.json');
  const javaHeight = Number(process.env.LSP_UML_JAVA_HEIGHT ?? 1180);
  const checkout = await dump('corpus-calls-checkout.json');
  /**
   * The canvas sequence figure: the same corpus walk the PlantUML sequence
   * figure draws, so the two renderers can be compared on one call graph
   * instead of the reader having to take it on trust that they agree.
   */
  const canvasCalls = await dump(process.env.LSP_UML_SEQ_DUMP ?? 'corpus-calls-checkout.json');
  /**
   * Narrower than the gallery's 1400 on purpose. The checkout walk is about
   * 800px of drawing, and `fitView` caps at zoom 1.1, so a bigger frame would
   * only add empty background. Shrinking the frame instead of blowing up the
   * diagram keeps the pixels honest: this is the canvas at the zoom it actually
   * uses, and 1000 is the narrowest frame that still fits the header's caveat
   * sentence in full.
   */
  const seqWidth = Number(process.env.LSP_UML_SEQ_WIDTH ?? 1000);
  const seqHeight = Number(process.env.LSP_UML_SEQ_HEIGHT ?? 520);
  const scene = await dump('corpus-scene.json');

  const classSource = production.emitClassDiagram(classModel, { title: classTitle });
  const sequenceSource = production.emitSequenceDiagram(checkout.graph, {
    title: checkout.callable.qualifiedName,
  });
  /**
   * The activity figure: the *same* corpus walk as the sequence figure, drawn as
   * a call flow (boards/project-backlog/35). Deliberately the same graph — the
   * two views are one harvest, and a reader should be able to hold the pictures
   * side by side and see that they agree.
   */
  const activitySource = production.emitActivityDiagram(checkout.graph, {
    title: checkout.callable.qualifiedName,
  });
  /**
   * The use-case figure: the corpus `src/domain` boundary
   * (boards/project-backlog/34).
   *
   * `src/domain` and not `src`, because a boundary needs an *outside* to say
   * anything and this corpus's arrow points `services -> domain`. Aimed at the
   * whole tree, everything is inside the boundary and the honest answer is an
   * empty rectangle: a true diagram and a useless figure.
   */
  const useCaseModel = await dump(
    process.env.LSP_UML_USECASE_DUMP ?? 'corpus-usecases-src-domain.json',
  );
  const useCaseSource = production.emitUseCaseDiagram(useCaseModel, {
    // The exact string the command builds (src/app/useCaseDiagramCommand.ts's
    // `useCaseDiagramTitle`), em dash included, so the figure shows what the
    // product shows. It cannot be imported: that module reaches for `vscode`.
    title: `${useCaseModel.boundary.name} \u2014 derived use-case view`,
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
    // --- PlantUML: two views of the same corpus -----------------------------
    if (
      wanted('class-diagram.png') ||
      wanted('sequence-diagram.png') ||
      wanted('activity-diagram.png') ||
      wanted('use-case-diagram.png')
    ) {
      const uml = await plantumlPage(context, origin);
      if (wanted('class-diagram.png')) {
        await drawPlantuml(uml, classSource, 'class-diagram.png');
      }
      if (wanted('sequence-diagram.png')) {
        await drawPlantuml(uml, sequenceSource, 'sequence-diagram.png');
      }
      if (wanted('activity-diagram.png')) {
        await drawPlantuml(uml, activitySource, 'activity-diagram.png');
      }
      if (wanted('use-case-diagram.png')) {
        await drawPlantuml(uml, useCaseSource, 'use-case-diagram.png');
      }
      await uml.close();
    }

    // --- The canvas, on the corpus harvest -----------------------------------
    if (wanted('canvas.png')) {
      const canvas = await context.newPage();
      // Taller than the 900 default frame for the same reason the Java figure
      // is: `fitView` fits the graph to the viewport, so the apparent text size
      // in a README (which scales by width) is bought back by height alone.
      await canvas.setViewportSize({ width: WIDTH, height: canvasHeight });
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

    // --- The canvas, on the Java corpus harvested by jdtls --------------------
    if (wanted('java-canvas.png')) {
      const java = await context.newPage();
      await java.setViewportSize({ width: WIDTH, height: javaHeight });
      await java.goto(`${origin}/page/canvas`);
      await java.evaluate(
        ([model, theme]) => {
          window.postMessage(theme, '*');
          window.postMessage(model, '*');
        },
        [production.modelMessage(javaModel, 1), production.themeMessage('dark')],
      );
      await canvasSettled(java, javaModel.entities.length);
      await shot(java, 'java-canvas.png');
      await java.close();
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
      // Clicks of the zoom-out button: at 100% the diagram is wider than the
      // half-pane the source view leaves it, and a clipped diagram in a figure
      // about a panel reads as a broken panel. How many is a readability
      // trade-off against the member rows, so it is measured per scope rather
      // than fixed.
      const zooms = Number(process.env.LSP_UML_PREVIEW_ZOOMS ?? 1);
      for (let click = 0; click < zooms; click += 1) {
        await preview.click('#zoom-out');
      }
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
