import { describe, expect, it } from 'vitest';

import { escapeHtml, renderPreviewHtml } from './html';
import {
  isPreviewInbound,
  isPreviewOutbound,
  renderMessage,
  requestExportMessage,
} from './protocol';
import type { PreviewHtmlParams } from './types';

const PARAMS: PreviewHtmlParams = {
  nonce: 'NONCE123',
  cspSource: 'vscode-resource://abc',
  plantumlUri: 'https://file+.vscode-resource/out/media/plantuml/plantuml.js',
  vizUri: 'https://file+.vscode-resource/out/media/plantuml/viz-global.js',
  source: '@startuml\nclass "Book" as Book\n@enduml\n',
  title: 'UML — library.ts',
};

function html(overrides: Partial<PreviewHtmlParams> = {}): string {
  return renderPreviewHtml({ ...PARAMS, ...overrides });
}

describe('escapeHtml', () => {
  it('neutralises every character that could break out of markup', () => {
    expect(escapeHtml(`<script>"x" & 'y'</script>`)).toBe(
      '&lt;script&gt;&quot;x&quot; &amp; &#39;y&#39;&lt;/script&gt;',
    );
  });
});

describe('renderPreviewHtml — content security policy', () => {
  it('locks everything down to the webview origin and the nonce', () => {
    const csp = /content="([^"]+)"/.exec(html())?.[1] ?? '';
    expect(csp).toContain("default-src &#39;none&#39;");
    expect(csp).toContain(`script-src &#39;nonce-NONCE123&#39; vscode-resource://abc`);
    expect(csp).toContain('img-src vscode-resource://abc data:');
    expect(csp).toContain('style-src vscode-resource://abc');
    // No connect-src at all: the WASM binary is a data URI, so the page never
    // reaches the network. Rendering is offline by construction.
    expect(csp).not.toContain('connect-src');
  });

  it("keeps 'wasm-unsafe-eval', without which Viz.js cannot instantiate", () => {
    expect(html()).toContain("&#39;wasm-unsafe-eval&#39;");
  });

  it('puts the nonce on every script and style element', () => {
    const document = html();
    const tags = document.match(/<(?:script|style)\b[^>]*>/g) ?? [];
    expect(tags.length).toBeGreaterThanOrEqual(4);
    for (const tag of tags) {
      expect(tag).toContain('nonce="NONCE123"');
    }
  });
});

describe('renderPreviewHtml — assets and source', () => {
  it('loads viz-global as a classic script before the engine module', () => {
    const document = html();
    const viz = document.indexOf(PARAMS.vizUri);
    const engine = document.indexOf(PARAMS.plantumlUri);
    expect(viz).toBeGreaterThan(-1);
    expect(engine).toBeGreaterThan(-1);
    // Viz.js must define window.Viz before the engine module runs.
    expect(viz).toBeLessThan(engine);
    expect(document).toContain(`<script nonce="NONCE123" src="${PARAMS.vizUri}"></script>`);
  });

  it('embeds the source twice: as JSON for the engine and escaped for the pane', () => {
    const document = html();
    expect(document).toContain(
      '<script type="application/json" id="uml-source" nonce="NONCE123">{"source":"@startuml\\nclass \\"Book\\" as Book\\n@enduml\\n"}</script>',
    );
    expect(document).toContain(
      '<pre class="source" id="source" hidden>@startuml\nclass &quot;Book&quot; as Book\n@enduml\n</pre>',
    );
  });

  it('cannot be closed early by a source containing </script>', () => {
    const document = html({ source: '@startuml\n\' </script><script>alert(1)</script>\n@enduml' });
    expect(document).not.toContain('<script>alert(1)</script>');
    expect(document).toContain('<\\/script>');
    expect(document).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  });

  it('escapes the title into the document title', () => {
    expect(html({ title: 'a & b <c>' })).toContain('<title>a &amp; b &lt;c&gt;</title>');
  });

  it('is deterministic for identical params', () => {
    expect(html()).toBe(html());
  });
});

describe('renderPreviewHtml — theming and controls', () => {
  it('colours itself from VS Code theme variables rather than fixed colours', () => {
    const document = html();
    expect(document).toContain('background: var(--vscode-editor-background)');
    expect(document).toContain('color: var(--vscode-editor-foreground)');
    // The diagram itself follows the theme: PlantUML renders its own dark palette.
    expect(document).toContain("cls.contains('vscode-dark')");
    expect(document).toContain('{ dark: isDark() }');
  });

  it('ships the zoom, source-toggle and copy controls the card asks for', () => {
    const document = html();
    for (const id of ['zoom-in', 'zoom-out', 'zoom-reset', 'toggle-source', 'copy-source']) {
      expect(document).toContain(`id="${id}"`);
    }
    expect(document).toContain("diagram.style.transform = 'scale(' + zoom + ')'");
    expect(document).toContain("vscode.postMessage({ type: 'copySource' })");
  });

  it('persists only cheap view state, per the no-retainContextWhenHidden policy', () => {
    const document = html();
    expect(document).toContain('vscode.setState({ zoom: zoom, showSource: showSource })');
    expect(document).toContain('vscode.getState()');
  });

  it('falls back to the source pane when the engine fails to load', () => {
    const document = html();
    expect(document).toContain('The PlantUML engine could not be loaded: ');
    expect(document).toContain('PlantUML could not render this diagram: ');
    expect(document).toContain("vscode.postMessage({ type: 'renderFailed', message: message })");
  });
});

describe('isPreviewOutbound', () => {
  it('accepts the three webview messages', () => {
    expect(isPreviewOutbound({ type: 'ready' })).toBe(true);
    expect(isPreviewOutbound({ type: 'copySource' })).toBe(true);
    expect(isPreviewOutbound({ type: 'renderFailed', message: 'boom' })).toBe(true);
  });

  it('rejects anything else, including near-misses', () => {
    expect(isPreviewOutbound(null)).toBe(false);
    expect(isPreviewOutbound('ready')).toBe(false);
    expect(isPreviewOutbound({})).toBe(false);
    expect(isPreviewOutbound({ type: 'render', source: 'x' })).toBe(false);
    expect(isPreviewOutbound({ type: 'renderFailed' })).toBe(false);
    expect(isPreviewOutbound({ type: 'renderFailed', message: 7 })).toBe(false);
  });
});

/**
 * The export round trip (boards/project-backlog/11, features/export.feature).
 * The SVG only exists inside the webview, so the host has to ask for it and
 * wait — which makes these the first request/response messages on this bridge.
 */
describe('the preview export protocol', () => {
  it('round-trips a render and an export request through the inbound guard', () => {
    expect(isPreviewInbound(renderMessage('@startuml\n@enduml'))).toBe(true);
    for (const format of ['svg', 'png'] as const) {
      expect(isPreviewInbound(requestExportMessage('req-1', format, 2))).toBe(true);
    }
  });

  it('rejects an export request with no id, an unknown format, or a nonsense scale', () => {
    const good = requestExportMessage('req-1', 'png', 2);
    expect(isPreviewInbound({ ...good, requestId: '' })).toBe(false);
    expect(isPreviewInbound({ ...good, format: 'pdf' })).toBe(false);
    expect(isPreviewInbound({ ...good, scale: 0 })).toBe(false);
    // NaN and Infinity survive a JSON round trip as null, which is not finite.
    expect(isPreviewInbound({ ...good, scale: null })).toBe(false);
    expect(isPreviewInbound({ type: 'render' })).toBe(false);
  });

  it('accepts an export result and a failure, and refuses an empty payload', () => {
    expect(
      isPreviewOutbound({ type: 'exportResult', requestId: 'r', format: 'svg', data: '<svg/>' }),
    ).toBe(true);
    expect(isPreviewOutbound({ type: 'exportFailed', requestId: 'r', message: 'not yet' })).toBe(
      true,
    );
    // A zero-byte "success" would be written to disk and look like an export.
    expect(
      isPreviewOutbound({ type: 'exportResult', requestId: 'r', format: 'svg', data: '' }),
    ).toBe(false);
    expect(
      isPreviewOutbound({ type: 'exportResult', requestId: '', format: 'svg', data: '<svg/>' }),
    ).toBe(false);
    expect(
      isPreviewOutbound({ type: 'exportResult', requestId: 'r', format: 'pdf', data: '<svg/>' }),
    ).toBe(false);
    expect(isPreviewOutbound({ type: 'exportFailed', requestId: 'r' })).toBe(false);
  });

  it('serialises the rendered SVG and answers exactly one message per request', () => {
    const document = html();
    // The page must hand back the *engine's own* SVG element, not a re-render:
    // that is what makes "the export reflects exactly what is rendered" true.
    expect(document).toContain("diagram.querySelector('svg')");
    expect(document).toContain('new XMLSerializer().serializeToString(clone)');
    expect(document).toContain("vscode.postMessage({ type: 'exportResult'");
    expect(document).toContain("type: 'exportFailed'");
  });

  it('rasterises PNG through a data: URI so the canvas stays untainted', () => {
    const document = html();
    expect(document).toContain("'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(text)");
    expect(document).toContain("canvas.toDataURL('image/png')");
    // img-src in the CSP is what makes that data: URI loadable at all.
    expect(document).toContain('img-src vscode-resource://abc data:');
  });

  it('queues an export that arrives before the engine has rendered anything', () => {
    // Otherwise "Export" pressed a second after the panel opened would fail on
    // a diagram that is about to appear. The host's timeout is the real bound.
    const document = html();
    expect(document).toContain('queuedExports.push(');
    expect(document).toContain('flushExports()');
  });
});
