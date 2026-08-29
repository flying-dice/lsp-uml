import { describe, expect, it } from 'vitest';

import { escapeHtml, renderCanvasHtml } from './html';
import type { CanvasHtmlParams } from './types';

const PARAMS: CanvasHtmlParams = {
  nonce: 'NONCE123',
  cspSource: 'vscode-resource://abc',
  scriptUri: 'https://file+.vscode-resource/out/media/canvas/canvas.js',
  styleUri: 'https://file+.vscode-resource/out/media/canvas/canvas.css',
  title: 'Canvas — library.ts',
};

function html(overrides: Partial<CanvasHtmlParams> = {}): string {
  return renderCanvasHtml({ ...PARAMS, ...overrides });
}

function csp(document: string): string {
  return /content="([^"]+)"/.exec(document)?.[1] ?? '';
}

describe('renderCanvasHtml — content security policy', () => {
  it('denies everything by default and allows only the webview origin', () => {
    const policy = csp(html());
    expect(policy).toContain('default-src &#39;none&#39;');
    expect(policy).toContain('img-src vscode-resource://abc data:');
    expect(policy).toContain('font-src vscode-resource://abc');
    expect(policy).toContain('style-src vscode-resource://abc &#39;unsafe-inline&#39;');
  });

  it('admits the nonce plus the webview origin as script sources', () => {
    const policy = csp(html());
    expect(policy).toContain('script-src &#39;nonce-NONCE123&#39; vscode-resource://abc');
    // <cspSource> in script-src arrived with card 10 and pays for exactly one
    // thing: the blob: shim worker `importScripts()`-ing elk-worker.js, which
    // CSP governs through the *document's* script-src
    // (decisions/09-canvas-elk-worker-loading.md). Still no WASM here, unlike
    // the PlantUML preview.
    expect(policy).not.toContain('wasm-unsafe-eval');
  });

  it('opens worker-src for the elk layout worker, and only for it', () => {
    const policy = csp(html());
    expect(policy).toContain('worker-src vscode-resource://abc blob:');
    // `blob:` is scoped to worker-src. A blob: script or style source would be
    // a genuinely different (and much worse) posture.
    expect(policy).not.toMatch(/script-src[^;]*blob:/);
    expect(policy).not.toMatch(/style-src[^;]*blob:/);
    expect(policy).not.toMatch(/img-src[^;]*blob:/);
  });

  it('never reaches the network: no connect-src, no remote origin anywhere', () => {
    const policy = csp(html());
    expect(policy).not.toContain('connect-src');
    expect(policy).not.toMatch(/https?:\/\/(?!file\+)/);
    expect(policy).not.toContain('*');
  });
});

describe('renderCanvasHtml — document', () => {
  it('loads exactly the two built assets, and nothing else', () => {
    const document = html();
    expect(document).toContain(`href="${PARAMS.styleUri}"`);
    expect(document).toContain(`src="${PARAMS.scriptUri}"`);
    const scripts = document.match(/<script\b[^>]*>/g) ?? [];
    expect(scripts).toHaveLength(1);
    expect(scripts[0]).toContain('type="module"');
    expect(scripts[0]).toContain('nonce="NONCE123"');
  });

  it('carries no inline script or style of its own', () => {
    const document = html();
    expect(document).not.toContain('<style');
    // The single <script> is a src= reference, so it has no body to inline.
    expect(document).not.toMatch(/<script[^>]*>[^<]/);
  });

  it('provides the mount point the app looks for', () => {
    expect(html()).toContain('id="canvas-root"');
  });

  it('escapes the title into the document title', () => {
    expect(html({ title: 'Canvas — <b>&x</b>' })).toContain(
      '<title>Canvas — &lt;b&gt;&amp;x&lt;/b&gt;</title>',
    );
  });
});

describe('escapeHtml', () => {
  it('neutralises every character that could break out of markup', () => {
    expect(escapeHtml(`<script>"x" & 'y'</script>`)).toBe(
      '&lt;script&gt;&quot;x&quot; &amp; &#39;y&#39;&lt;/script&gt;',
    );
  });
});
