/**
 * The 3D view's webview document, built as a pure function so it can be
 * unit-tested without a webview (or a VS Code process) in sight — the same
 * shape as src/canvas/html.ts and src/preview/html.ts.
 *
 * ## CSP posture, and why it is *stricter* than the canvas's
 *
 * `default-src 'none'` and then, per directive:
 *
 * - `script-src 'nonce-…'` — the nonce and nothing else. Unlike the canvas
 *   (decisions/10) there is no worker to start, so `<cspSource>` never appears
 *   in `script-src`, and there is **no `worker-src` and no `blob:` anywhere**.
 * - `style-src 'nonce-…'` — the chrome's stylesheet is a nonce'd `<style>`
 *   element written below, so the canvas's one concession — `'unsafe-inline'`,
 *   which svelte-flow's inline `transform` attributes force
 *   (docs/11-canvas-architecture.md) — is **not** needed here. A WebGL scene
 *   has no laid-out DOM to position: everything moves inside the `<canvas>`.
 *   Labels are canvas-texture sprites for exactly this reason
 *   (decisions/16-3d-system-view.md, "Consequences") rather than `CSS2DRenderer`
 *   objects, which would position with inline styles and drag
 *   `'unsafe-inline'` back in.
 * - `img-src <cspSource> data:` — `data:` because sprite labels are drawn on an
 *   offscreen 2D canvas and uploaded as textures.
 * - `font-src <cspSource>`.
 * - **no `connect-src`**, so the page cannot reach the network at all, and no
 *   remote origin appears anywhere in the policy. three.js is bundled into
 *   `three-view.js`, never fetched.
 *
 * Everything `<cspSource>` admits is a file this extension built: the panel's
 * `localResourceRoots` is `out/media/three` and nothing else.
 *
 * ## Why the chrome is here and not in the bundle
 *
 * The legend and the controls hint are static text. Writing them into the
 * document means they are on screen from the first paint, before WebGL has
 * initialised and even if it never does: a machine with no GPU shows an
 * explanation, not a black rectangle. The bundle fills in the palette swatches,
 * the counts, the notes and the disclosure once a scene arrives.
 *
 * ## Why the disclosure is *not* here
 *
 * The static-call disclosure panel is written empty, and painted from
 * `scene.meta.staticCallDisclosure` by `webview/three/src/chrome.ts`
 * (boards/project-backlog/31, KISS 0.5). `Scene3dMeta` carries that sentence on
 * the data precisely so "a renderer cannot ship without it" — and
 * `src/threeBridge/protocol.ts:146-160` enforces it, rejecting any scene whose
 * `meta.staticCallDisclosure` is missing or empty. Interpolating the imported
 * `STATIC_CALL_DISCLOSURE` constant here defeated that: the caveat appeared
 * whether or not the scene carried one, so the guard could only ever fail
 * *silently correct*. Now the panel is empty until a scene supplies the
 * sentence, which is what the guard is guarding. It still survives a machine
 * with no WebGL: `createStage` degrades rather than throwing, and `draw()` paints
 * the chrome before it touches the renderer.
 */

import { escapeHtml } from '../webviewRpc/htmlShell';
import type { ThreeHtmlParams } from './types';

// One escaper, shared with src/preview/html.ts and src/canvas/html.ts, which
// had character-for-character copies of it. Re-exported under this module's
// name so existing importers (./index.ts, ./html.test.ts) did not have to move.
export { escapeHtml };

/**
 * The chrome's stylesheet. Nonce'd, so `style-src` never needs
 * `'unsafe-inline'`. Every colour is a `--vscode-*` variable with a literal
 * fallback, the same rule `webview/canvas/src/app.css` follows.
 */
const CHROME_CSS = `
:root { color-scheme: light dark; }
html, body { height: 100%; margin: 0; overflow: hidden; }
body {
  background: var(--vscode-editor-background, #1e1e1e);
  color: var(--vscode-editor-foreground, #d4d4d4);
  font-family: var(--vscode-font-family, system-ui, sans-serif);
  font-size: var(--vscode-font-size, 13px);
}
#three-root { position: absolute; inset: 0; }
#three-root canvas { display: block; width: 100%; height: 100%; }
.panel {
  position: absolute;
  background: var(--vscode-editorWidget-background, rgba(30, 30, 30, 0.86));
  color: var(--vscode-editorWidget-foreground, #d4d4d4);
  border: 1px solid var(--vscode-editorWidget-border, rgba(128, 128, 128, 0.35));
  border-radius: 6px;
  padding: 10px 12px;
  max-width: 22rem;
  line-height: 1.45;
}
#legend { top: 12px; left: 12px; }
#status { bottom: 12px; left: 12px; max-width: 32rem; }
#disclosure {
  top: 12px;
  right: 12px;
  max-width: 24rem;
  border-color: var(--vscode-inputValidation-warningBorder, #b89500);
}
#disclosure .title {
  font-weight: 600;
  display: block;
  margin-bottom: 4px;
  color: var(--vscode-inputValidation-warningForeground, var(--vscode-editorWidget-foreground, #d4d4d4));
}
.legend-row { display: flex; align-items: center; gap: 8px; margin: 3px 0; }
.swatch { width: 10px; height: 10px; border-radius: 50%; flex: 0 0 auto; }
.swatch.line { height: 0; border-top: 2px solid currentColor; border-radius: 0; width: 16px; }
.swatch.dashed { border-top-style: dashed; }
.muted { opacity: 0.75; }
h2 { font-size: 1em; margin: 0 0 6px; font-weight: 600; }
ul { margin: 6px 0 0; padding-left: 1.1rem; }
li { margin: 2px 0; }
#failure { display: none; color: var(--vscode-errorForeground, #f48771); margin-top: 6px; }
`;

/** The full 3D view document. Deterministic for a given set of params. */
export function renderThreeHtml(params: ThreeHtmlParams): string {
  const { nonce, cspSource, scriptUri, title } = params;

  const csp = [
    "default-src 'none'",
    `img-src ${cspSource} data:`,
    `font-src ${cspSource}`,
    `style-src 'nonce-${nonce}'`,
    `script-src 'nonce-${nonce}'`,
  ].join('; ');

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="${escapeHtml(csp)}" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(title)}</title>
<style nonce="${nonce}">${CHROME_CSS}</style>
</head>
<body>
<div id="three-root"></div>
<section class="panel" id="legend" aria-label="Legend">
<h2>3D system view <span class="muted">(experimental)</span></h2>
<div id="counts" class="muted">Waiting for the scene…</div>
<div class="legend-row"><span class="swatch" id="swatch-class"></span>class</div>
<div class="legend-row"><span class="swatch" id="swatch-struct"></span>struct</div>
<div class="legend-row"><span class="swatch" id="swatch-interface"></span>interface</div>
<div class="legend-row"><span class="swatch" id="swatch-trait"></span>trait</div>
<div class="legend-row"><span class="swatch" id="swatch-enum"></span>enum</div>
<div class="legend-row"><span class="swatch" id="swatch-unknown"></span>kind the server did not report</div>
<div class="legend-row"><span class="swatch" id="swatch-ghost"></span>«external» — referenced, never harvested</div>
<div class="legend-row"><span class="swatch line"></span>inheritance / association</div>
<div class="legend-row"><span class="swatch line dashed"></span>implementation / dependency</div>
<div class="legend-row"><span class="swatch" id="swatch-flow"></span>call flow — pulses run from caller to callee</div>
<div class="muted">Sphere size is member count. Wireframe means partially harvested. Drag to orbit, scroll to zoom, right-drag to pan, click a sphere to open it.</div>
<div id="failure">This view needs WebGL, and this window could not create a WebGL context.</div>
</section>
<section class="panel" id="disclosure" aria-label="What the pulses mean">
<span class="title">What the pulses are not</span>
<span id="disclosure-text">Waiting for the scene…</span>
</section>
<section class="panel" id="status" aria-label="Caveats" hidden></section>
<script type="module" nonce="${nonce}" src="${escapeHtml(scriptUri)}"></script>
</body>
</html>
`;
}
