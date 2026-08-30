/**
 * The canvas webview's document, built as a pure function so it can be
 * unit-tested without a webview (or a VS Code process) in sight — the same
 * shape as src/preview/html.ts.
 *
 * The difference from the preview is that this page has *no inline logic at
 * all*. The preview inlines its controller as a string because there was no
 * webview build target; the canvas has one (webview/canvas/build.mjs), so the
 * whole app is two files — `canvas.js` and `canvas.css` — under
 * `out/media/canvas/`, referenced through `asWebviewUri`.
 *
 * ## CSP posture (docs/11-canvas-architecture.md)
 *
 * `default-src 'none'` and then, per directive:
 *
 * - `script-src 'nonce-…' <cspSource>` — the nonce covers `canvas.js`;
 *   `<cspSource>` is there for exactly one thing, the elk layout worker
 *   (decisions/09-canvas-elk-worker-loading.md). The worker is started from a
 *   `blob:` shim that `importScripts()` the real `elk-worker.js`, and
 *   `importScripts` inside a `blob:` worker is governed by *this* document's
 *   `script-src`. Still no `'wasm-unsafe-eval'`: unlike the preview, nothing
 *   here is WebAssembly.
 * - `worker-src <cspSource> blob:` — `blob:` for the shim that actually runs,
 *   `<cspSource>` so a direct `new Worker(asWebviewUri(...))` becomes legal the
 *   day VS Code stops serving webview assets from a foreign origin.
 * - `style-src <cspSource> 'unsafe-inline'` — `<cspSource>` for canvas.css.
 *   `'unsafe-inline'` is the one concession, and it is unavoidable: svelte-flow
 *   positions every node and the viewport with inline `style="transform: …"`
 *   attributes, which CSP counts as inline styles. Without it the graph renders
 *   as a stack of nodes at 0,0.
 * - `img-src <cspSource> data:` and `font-src <cspSource>` — local assets only.
 * - **no `connect-src`**, so the page cannot reach the network at all, and no
 *   remote origin appears anywhere in the policy.
 *
 * Everything `<cspSource>` admits is a file this extension built: the panel's
 * `localResourceRoots` is `out/media/canvas` and nothing else
 * (src/canvas/canvasPanel.ts:147).
 */

import { escapeHtml } from '../webviewRpc/htmlShell';
import type { CanvasHtmlParams } from './types';

// One escaper, shared with src/preview/html.ts and src/three/html.ts, which had
// character-for-character copies of it. Re-exported under this module's name so
// existing importers (./index.ts, ./html.test.ts) did not have to move.
export { escapeHtml };

/** The full canvas document. Deterministic for a given set of params. */
export function renderCanvasHtml(params: CanvasHtmlParams): string {
  const { nonce, cspSource, scriptUri, styleUri, title } = params;

  const csp = [
    "default-src 'none'",
    `img-src ${cspSource} data:`,
    `font-src ${cspSource}`,
    `style-src ${cspSource} 'unsafe-inline'`,
    `script-src 'nonce-${nonce}' ${cspSource}`,
    `worker-src ${cspSource} blob:`,
  ].join('; ');

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="${escapeHtml(csp)}" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(title)}</title>
<link rel="stylesheet" href="${escapeHtml(styleUri)}" />
</head>
<body>
<div id="canvas-root"></div>
<script type="module" nonce="${nonce}" src="${escapeHtml(scriptUri)}"></script>
</body>
</html>
`;
}
