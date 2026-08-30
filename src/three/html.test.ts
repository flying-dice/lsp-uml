/**
 * The 3D view's document and its CSP (boards/project-backlog/30).
 *
 * The negative assertions are the point. `src/canvas/html.test.ts` proves the
 * canvas's policy; this one additionally proves the two things the 3D view
 * *does not* need and must never quietly acquire:
 *
 * - **no `'unsafe-inline'`** anywhere — the canvas's one concession, forced by
 *   svelte-flow's inline `transform` attributes, and avoided here by drawing
 *   labels as canvas-texture sprites instead of `CSS2DRenderer` objects;
 * - **no `worker-src` and no `blob:`** — there is no layout worker to start.
 *
 * It also asserts the static-call disclosure *panel* is in the document and
 * cannot be dismissed — decision 16 requires it on screen on a machine where
 * WebGL never initialises — while the sentence itself is deliberately NOT here:
 * it is painted from `scene.meta.staticCallDisclosure` by
 * `webview/three/src/chrome.ts` (boards/project-backlog/31, KISS 0.5), which is
 * what makes `src/threeBridge/protocol.ts`'s "no disclosure, no scene" guard
 * load-bearing instead of decorative.
 */

import { describe, expect, it } from 'vitest';

import { STATIC_CALL_DISCLOSURE } from '../ir';
import { escapeHtml, renderThreeHtml } from './html';

const PARAMS = {
  nonce: 'abc123nonce',
  cspSource: 'https://file+.vscode-resource.vscode-cdn.net',
  scriptUri: 'https://file+.vscode-resource.vscode-cdn.net/out/media/three/three-view.js',
  title: '3D — media.ts',
};

function policy(html: string): string {
  const match = /content="([^"]*)"/.exec(html);
  return (match?.[1] ?? '').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
}

describe('renderThreeHtml', () => {
  it('is deterministic for a given set of params', () => {
    expect(renderThreeHtml(PARAMS)).toBe(renderThreeHtml(PARAMS));
  });

  it('loads the bundle as a nonce-carrying module', () => {
    const html = renderThreeHtml(PARAMS);
    expect(html).toContain(`<script type="module" nonce="${PARAMS.nonce}"`);
    expect(html).toContain('out/media/three/three-view.js');
  });

  it('mounts a root element for the renderer', () => {
    expect(renderThreeHtml(PARAMS)).toContain('id="three-root"');
  });

  it('escapes the title', () => {
    const html = renderThreeHtml({ ...PARAMS, title: '3D — <script>x</script>' });
    expect(html).not.toContain('<script>x</script>');
    expect(html).toContain('&lt;script&gt;');
  });
});

describe('the CSP', () => {
  const csp = policy(renderThreeHtml(PARAMS));

  it('starts from default-src none', () => {
    expect(csp).toContain("default-src 'none'");
  });

  it('admits scripts by nonce alone — no cspSource, unlike the canvas', () => {
    // The canvas needs `<cspSource>` in script-src for the elk worker's
    // importScripts (decisions/10). Nothing here starts a worker.
    expect(csp).toContain(`script-src 'nonce-${PARAMS.nonce}'`);
    expect(csp).not.toMatch(new RegExp(`script-src[^;]*${PARAMS.cspSource.replace(/[.+]/g, '\\$&')}`));
  });

  it('admits the chrome stylesheet by nonce, with no unsafe-inline', () => {
    expect(csp).toContain(`style-src 'nonce-${PARAMS.nonce}'`);
    expect(csp).not.toContain("'unsafe-inline'");
  });

  it('has no worker-src and no blob:', () => {
    expect(csp).not.toContain('worker-src');
    expect(csp).not.toContain('blob:');
  });

  it('has no connect-src, so the page cannot reach the network', () => {
    // three.js is bundled, never fetched — decision 16, "Consequences".
    expect(csp).not.toContain('connect-src');
  });

  it('names no remote origin and no wildcard', () => {
    expect(csp).not.toContain('*');
    expect(csp).not.toMatch(/https:\/\/(?!file\+)/);
  });

  it('has no wasm-unsafe-eval', () => {
    expect(csp).not.toContain('wasm-unsafe-eval');
  });

  it('allows data: images, for the sprite label textures', () => {
    expect(csp).toContain(`img-src ${PARAMS.cspSource} data:`);
  });
});

describe('the chrome written into the document', () => {
  const html = renderThreeHtml(PARAMS);

  it('reserves the disclosure panel but does not write the sentence itself', () => {
    // The shell must NOT interpolate STATIC_CALL_DISCLOSURE. `Scene3dMeta`
    // carries that sentence so a scene cannot be drawn without it, and
    // `isThreeScene` rejects a scene that lacks it — a hard-coded copy in the
    // document made the caveat appear whether or not the scene had one, so the
    // guard could never actually bite. `webview/three/src/chrome.ts`
    // `paintDisclosure` fills this element from `meta.staticCallDisclosure`.
    expect(html).toContain('id="disclosure-text"');
    expect(html).not.toContain(STATIC_CALL_DISCLOSURE);
    expect(html).not.toMatch(/not observed execution/);
  });

  it('has no way to dismiss the disclosure', () => {
    const section = /<section class="panel" id="disclosure"[\s\S]*?<\/section>/.exec(html)?.[0] ?? '';
    expect(section).not.toContain('<button');
    expect(section).not.toContain('hidden');
  });

  it('says the view is experimental', () => {
    expect(html).toMatch(/experimental/i);
  });

  it('explains what a sphere, a line and a pulse mean', () => {
    expect(html).toMatch(/Sphere size is member count/);
    expect(html).toMatch(/Wireframe means partially harvested/);
    expect(html).toMatch(/pulses run from caller to callee/);
  });

  it('explains the controls', () => {
    expect(html).toMatch(/Drag to orbit, scroll to zoom/);
  });

  it('has a pre-written WebGL failure line', () => {
    expect(html).toContain('id="failure"');
    expect(html).toMatch(/needs WebGL/);
  });

  it('carries no inline style attribute of its own', () => {
    // Everything is classes plus one nonce'd <style>; an inline `style="…"`
    // here would be silently dropped by the policy above.
    const body = html.slice(html.indexOf('<body>'));
    expect(body).not.toMatch(/\sstyle="/);
  });
});

describe('escapeHtml', () => {
  it('escapes the five dangerous characters', () => {
    expect(escapeHtml(`<&>"'`)).toBe('&lt;&amp;&gt;&quot;&#39;');
  });
});
