/**
 * The preview webview's document, built as a pure function so it can be
 * unit-tested without a webview (or a VS Code process) in sight.
 *
 * Everything the page needs is passed in: the nonce, the webview's CSP source,
 * and `asWebviewUri`-resolved URIs for the engine assets and the client bundle.
 * This module knows nothing about `vscode`.
 *
 * ## What this file used to be
 *
 * A shell **and** the entire preview client — zoom, state persistence, the
 * render loop, SVG/PNG export and message handling — as a ~240-line untyped
 * JavaScript template literal (`const SCRIPT = \`…\``). Because a string cannot
 * import anything, that client hand-wrote every protocol message as an object
 * literal and re-implemented the inbound guard as a pair of `typeof` checks, so
 * `./protocol.ts` typed the host's half of a two-sided bridge and the webview's
 * half was on trust.
 *
 * The client is a real TypeScript bundle now — `webview/preview/`, built to
 * `out/media/preview/preview.js` by webview/preview/build.mjs the same way the
 * canvas and 3D apps are built — and it imports `./protocol.ts` directly. What
 * is left here is the shell: the CSP, the chrome, the styles, and the boot
 * payload. Same page, same behaviour, one `<script src>` instead of a string.
 *
 * ## The rendering path (verified, not assumed — see decisions/05)
 *
 * `@plantuml/core` is the official TeaVM JavaScript build of PlantUML. It is a
 * **browser** module: it needs a DOM, so it runs in the webview, not in the
 * extension host. `viz-global.js` (Graphviz via Viz.js, WebAssembly) must be
 * loaded as a classic script first; `plantuml.js` is then imported as an ES
 * module by the client and `renderToString(lines, onSuccess, onError, { dark })`
 * hands back an SVG string, in a dark palette when asked.
 *
 * The tag order below is what guarantees the "first" — a classic `<script>`
 * with no `defer` runs during parsing, and a `<script type="module">` is
 * deferred to after it, whichever way round they are written.
 *
 * ## CSP
 *
 * `default-src 'none'` with per-directive allowances:
 * - `script-src 'nonce-…' <cspSource> 'wasm-unsafe-eval'` — the nonce covers our
 *   own script tags; `<cspSource>` is needed because an ES module's imports
 *   cannot inherit a nonce (which is what admits `preview.js`'s dynamic import
 *   of the engine); `'wasm-unsafe-eval'` is **required** — without it Viz.js
 *   fails with `WebAssembly.instantiate() … violates the following Content
 *   Security policy directive`.
 * - `style-src <cspSource> 'unsafe-inline'`, `img-src <cspSource> data:` — the
 *   engine emits inline styles and data-URI images inside its SVG, and the PNG
 *   export loads the serialised SVG through a `data:` URI.
 * - no `connect-src`: the WebAssembly binary is inlined as a data URI, so the
 *   page makes no network requests at all. Rendering is fully offline.
 *
 * ## Failure behaviour
 *
 * If the engine cannot load, the page says so, reveals the source pane and
 * posts `renderFailed` — the PlantUML text stays available even when the
 * picture does not (decision 03's guarantee). A *syntax* problem is different:
 * PlantUML does not call the error callback for one, it renders its own
 * explanatory error diagram, which is left alone as the better message. That
 * logic lives in webview/preview/src/client.ts now.
 */

import { embedJson, escapeHtml } from '../webviewRpc/htmlShell';
import type { PreviewHtmlParams } from './types';

// One escaper, shared with src/canvas/html.ts and src/three/html.ts, which had
// character-for-character copies of it. Re-exported under this module's name so
// existing importers (./index.ts, ./html.test.ts) did not have to move.
export { escapeHtml };

/**
 * The `id` of the boot payload block. Must match
 * `webview/preview/src/boot.ts`'s `BOOT_ELEMENT_ID` — the two are the only ends
 * of this handshake, and the preview unit tests assert they agree.
 */
export const BOOT_ELEMENT_ID = 'preview-boot';

/** The full preview document. Deterministic for a given set of params. */
export function renderPreviewHtml(params: PreviewHtmlParams): string {
  const { nonce, cspSource, plantumlUri, previewUri, vizUri, source, title } = params;

  const csp = [
    "default-src 'none'",
    `img-src ${cspSource} data:`,
    `font-src ${cspSource}`,
    `style-src ${cspSource} 'unsafe-inline'`,
    `script-src 'nonce-${nonce}' ${cspSource} 'wasm-unsafe-eval'`,
  ].join('; ');

  // The engine URI travels in the boot payload rather than being interpolated
  // into a script body, because there is no script body to interpolate into any
  // more. The source travels twice on purpose: as JSON for the client, and
  // escaped into the pane so the text is on screen before any JavaScript runs.
  const boot = embedJson({ source, plantumlUri });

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
<script type="application/json" id="${BOOT_ELEMENT_ID}" nonce="${nonce}">${boot}</script>
<script nonce="${nonce}" src="${escapeHtml(vizUri)}"></script>
<script type="module" nonce="${nonce}" src="${escapeHtml(previewUri)}"></script>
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
