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

  it('admits only the nonce as a script source — the bundle is self-contained', () => {
    const policy = csp(html());
    expect(policy).toContain('script-src &#39;nonce-NONCE123&#39;');
    // Unlike the PlantUML preview there are no dynamic imports and no WASM, so
    // neither the cspSource nor 'wasm-unsafe-eval' belongs in script-src.
    expect(policy).not.toMatch(/script-src[^;]*vscode-resource/);
    expect(policy).not.toContain('wasm-unsafe-eval');
  });

  it('never reaches the network: no connect-src, no remote origin anywhere', () => {
    const policy = csp(html());
    expect(policy).not.toContain('connect-src');
    expect(policy).not.toMatch(/https?:\/\/(?!file\+)/);
    expect(policy).not.toContain('*');
  });

  it('does not yet open worker-src — card 10 adds it with elkjs', () => {
    expect(csp(html())).not.toContain('worker-src');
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
