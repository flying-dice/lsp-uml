/**
 * The preview webview's document, built as a pure function so it can be
 * unit-tested without a webview (or a VS Code process) in sight.
 *
 * Everything the page needs is passed in: the nonce, the webview's CSP source,
 * and `asWebviewUri`-resolved URIs for the two engine assets. This module knows
 * nothing about `vscode`.
 *
 * ## The rendering path (verified, not assumed — see decisions/05)
 *
 * `@plantuml/core` is the official TeaVM JavaScript build of PlantUML. It is a
 * **browser** module: it needs a DOM, so it runs *here*, in the webview, not in
 * the extension host. `viz-global.js` (Graphviz via Viz.js, WebAssembly) must be
 * loaded as a classic script first; `plantuml.js` is then imported as an ES
 * module and `renderToString(lines, onSuccess, onError, { dark })` hands back an
 * SVG string, in a dark palette when asked.
 *
 * ## CSP
 *
 * `default-src 'none'` with per-directive allowances:
 * - `script-src 'nonce-…' <cspSource> 'wasm-unsafe-eval'` — the nonce covers our
 *   own two script tags; `<cspSource>` is needed because an ES module's imports
 *   cannot inherit a nonce; `'wasm-unsafe-eval'` is **required** — without it
 *   Viz.js fails with `WebAssembly.instantiate() … violates the following
 *   Content Security policy directive`.
 * - `style-src <cspSource> 'unsafe-inline'`, `img-src <cspSource> data:` — the
 *   engine emits inline styles and data-URI images inside its SVG.
 * - no `connect-src`: the WebAssembly binary is inlined as a data URI, so the
 *   page makes no network requests at all. Rendering is fully offline.
 *
 * ## Failure behaviour
 *
 * If the engine cannot load, the page says so, reveals the source pane and
 * posts `renderFailed` — the PlantUML text stays available even when the
 * picture does not (decision 03's guarantee). A *syntax* problem is different:
 * PlantUML does not call the error callback for one, it renders its own
 * explanatory error diagram, which is left alone as the better message.
 */

import type { PreviewHtmlParams } from './types';

/** Escape text destined for element content or a double-quoted attribute. */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Embed a value in a `<script type="application/json">` block. `</` is broken up
 * because an HTML parser ends the element at the first `</script`, whatever the
 * JSON around it says.
 */
function embedJson(value: unknown): string {
  return JSON.stringify(value).replace(/<\//g, '<\\/');
}

/** The full preview document. Deterministic for a given set of params. */
export function renderPreviewHtml(params: PreviewHtmlParams): string {
  const { nonce, cspSource, plantumlUri, vizUri, source, title } = params;

  const csp = [
    "default-src 'none'",
    `img-src ${cspSource} data:`,
    `font-src ${cspSource}`,
    `style-src ${cspSource} 'unsafe-inline'`,
    `script-src 'nonce-${nonce}' ${cspSource} 'wasm-unsafe-eval'`,
  ].join('; ');

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="${escapeHtml(csp)}" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(title)}</title>
<style nonce="${nonce}">
${STYLES}
</style>
</head>
<body>
<div class="toolbar">
  <button type="button" id="zoom-out" title="Zoom out">&minus;</button>
  <button type="button" id="zoom-reset" title="Reset zoom"><span id="zoom-label">100%</span></button>
  <button type="button" id="zoom-in" title="Zoom in">+</button>
  <span class="spacer"></span>
  <button type="button" id="toggle-source">Show source</button>
  <button type="button" id="copy-source">Copy PlantUML source</button>
</div>
<p class="status" id="status" role="status">Loading the PlantUML engine&hellip;</p>
<div class="panes">
  <div class="viewport" id="viewport"><div class="diagram" id="diagram"></div></div>
  <pre class="source" id="source" hidden>${escapeHtml(source)}</pre>
</div>
<script type="application/json" id="uml-source" nonce="${nonce}">${embedJson({ source })}</script>
<script nonce="${nonce}" src="${escapeHtml(vizUri)}"></script>
<script type="module" nonce="${nonce}">
const PLANTUML_URI = ${embedJson(plantumlUri)};
${SCRIPT}
</script>
</body>
</html>
`;
}

/**
 * Every colour is a VS Code theme variable, so the preview follows the editor
 * theme live — including the diagram itself, which is re-rendered in PlantUML's
 * dark palette when the host switches to a dark or high-contrast theme.
 */
const STYLES = `:root { color-scheme: light dark; }
body {
  margin: 0;
  padding: 0;
  background: var(--vscode-editor-background);
  color: var(--vscode-editor-foreground);
  font-family: var(--vscode-font-family);
  font-size: var(--vscode-font-size);
}
.toolbar {
  position: sticky;
  top: 0;
  z-index: 1;
  display: flex;
  gap: 4px;
  align-items: center;
  padding: 6px 8px;
  background: var(--vscode-editorWidget-background, var(--vscode-editor-background));
  border-bottom: 1px solid var(--vscode-editorWidget-border, transparent);
}
.toolbar .spacer { flex: 1; }
button {
  background: var(--vscode-button-secondaryBackground, var(--vscode-button-background));
  color: var(--vscode-button-secondaryForeground, var(--vscode-button-foreground));
  border: none;
  border-radius: 2px;
  padding: 3px 10px;
  font-family: inherit;
  font-size: inherit;
  cursor: pointer;
}
button:hover { background: var(--vscode-button-secondaryHoverBackground, var(--vscode-button-hoverBackground)); }
button:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: 1px; }
#zoom-label { display: inline-block; min-width: 3.5em; }
.status {
  margin: 0;
  padding: 6px 10px;
  color: var(--vscode-descriptionForeground);
  white-space: pre-wrap;
}
.status:empty { display: none; }
.status.error {
  color: var(--vscode-errorForeground);
  background: var(--vscode-inputValidation-errorBackground, transparent);
}
.panes { display: flex; align-items: flex-start; gap: 0; }
.viewport { flex: 1; overflow: auto; padding: 12px; }
.diagram { transform-origin: 0 0; }
.diagram svg { display: block; max-width: none; }
.source {
  flex: 1;
  max-width: 50%;
  margin: 0;
  padding: 12px;
  overflow: auto;
  white-space: pre;
  font-family: var(--vscode-editor-font-family, monospace);
  font-size: var(--vscode-editor-font-size, inherit);
  border-left: 1px solid var(--vscode-editorWidget-border, var(--vscode-panel-border, transparent));
}
.source[hidden] { display: none; }`;

/**
 * The webview controller. Kept inline (with a nonce) rather than shipped as a
 * separate bundle: there is no webview build target yet, and inlining keeps the
 * whole page under one nonce. It is a plain ES module string, so it is not
 * type-checked — hence its deliberate simplicity.
 */
const SCRIPT = `const vscode = acquireVsCodeApi();
const saved = vscode.getState() || {};
let zoom = typeof saved.zoom === 'number' ? saved.zoom : 1;
let showSource = saved.showSource === true;
let source = JSON.parse(document.getElementById('uml-source').textContent).source;
let renderToString = null;

const diagram = document.getElementById('diagram');
const sourcePane = document.getElementById('source');
const status = document.getElementById('status');
const zoomLabel = document.getElementById('zoom-label');
const toggleButton = document.getElementById('toggle-source');

const ZOOM_MIN = 0.2;
const ZOOM_MAX = 5;

function saveState() {
  vscode.setState({ zoom: zoom, showSource: showSource });
}

function applyZoom() {
  diagram.style.transform = 'scale(' + zoom + ')';
  zoomLabel.textContent = Math.round(zoom * 100) + '%';
}

function setZoom(next) {
  zoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(next * 100) / 100));
  applyZoom();
  saveState();
}

function applySourceVisibility() {
  sourcePane.hidden = !showSource;
  toggleButton.textContent = showSource ? 'Hide source' : 'Show source';
}

function setStatus(text, isError) {
  status.textContent = text;
  status.classList.toggle('error', isError === true);
}

function isDark() {
  const cls = document.body.classList;
  return cls.contains('vscode-dark') || cls.contains('vscode-high-contrast');
}

function fail(message) {
  setStatus(message, true);
  diagram.innerHTML = '';
  showSource = true;
  applySourceVisibility();
  saveState();
  vscode.postMessage({ type: 'renderFailed', message: message });
}

function renderNow() {
  sourcePane.textContent = source;
  if (renderToString === null) {
    return;
  }
  setStatus('Rendering\\u2026', false);
  renderToString(
    source.split(/\\r\\n|\\r|\\n/),
    function (svg) {
      diagram.innerHTML = svg;
      setStatus('', false);
    },
    function (error) {
      fail('PlantUML could not render this diagram: ' + String(error));
    },
    { dark: isDark() }
  );
}

document.getElementById('zoom-in').addEventListener('click', function () { setZoom(zoom * 1.25); });
document.getElementById('zoom-out').addEventListener('click', function () { setZoom(zoom / 1.25); });
document.getElementById('zoom-reset').addEventListener('click', function () { setZoom(1); });
toggleButton.addEventListener('click', function () {
  showSource = !showSource;
  applySourceVisibility();
  saveState();
});
document.getElementById('copy-source').addEventListener('click', function () {
  vscode.postMessage({ type: 'copySource' });
});

window.addEventListener('message', function (event) {
  const message = event.data;
  if (message && message.type === 'render' && typeof message.source === 'string') {
    source = message.source;
    renderNow();
  }
});

// The host swaps body classes when the colour theme changes; re-render so the
// diagram's own palette follows it.
let wasDark = isDark();
new MutationObserver(function () {
  if (isDark() !== wasDark) {
    wasDark = isDark();
    renderNow();
  }
}).observe(document.body, { attributes: true, attributeFilter: ['class'] });

applyZoom();
applySourceVisibility();
sourcePane.textContent = source;

import(PLANTUML_URI).then(
  function (engine) {
    renderToString = engine.renderToString;
    renderNow();
  },
  function (error) {
    fail('The PlantUML engine could not be loaded: ' + String(error) + '. Showing the source instead.');
  }
);

vscode.postMessage({ type: 'ready' });`;
