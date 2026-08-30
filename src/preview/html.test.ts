import { describe, expect, it } from 'vitest';

import { BOOT_ELEMENT_ID as CLIENT_BOOT_ELEMENT_ID } from '../../webview/preview/src/boot';
import { BOOT_ELEMENT_ID, escapeHtml, renderPreviewHtml } from './html';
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
  previewUri: 'https://file+.vscode-resource/out/media/preview/preview.js',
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
  it('loads viz-global as a classic script before the client module', () => {
    const document = html();
    const viz = document.indexOf(PARAMS.vizUri);
    const client = document.indexOf(PARAMS.previewUri);
    expect(viz).toBeGreaterThan(-1);
    expect(client).toBeGreaterThan(-1);
    // Viz.js must define window.Viz before the client imports the engine.
    expect(viz).toBeLessThan(client);
    expect(document).toContain(`<script nonce="NONCE123" src="${PARAMS.vizUri}"></script>`);
  });

  it('points one nonce-bearing module script at the built client bundle', () => {
    // The client is a real bundle (webview/preview/, out/media/preview/preview.js),
    // not an inline string: that is what lets it import ./protocol.ts.
    expect(html()).toContain(
      `<script type="module" nonce="NONCE123" src="${PARAMS.previewUri}"></script>`,
    );
    expect(html()).not.toContain('acquireVsCodeApi()');
  });

  it('embeds the source twice: as JSON for the client and escaped for the pane', () => {
    const document = html();
    expect(document).toContain(
      `<script type="application/json" id="${BOOT_ELEMENT_ID}" nonce="NONCE123">` +
        '{"source":"@startuml\\nclass \\"Book\\" as Book\\n@enduml\\n",' +
        `"plantumlUri":"${PARAMS.plantumlUri}"}</script>`,
    );
    expect(document).toContain(
      '<pre class="source" id="source" hidden>@startuml\nclass &quot;Book&quot; as Book\n@enduml\n</pre>',
    );
  });

  it('agrees with the client on where the boot payload lives', () => {
    // The two ends of a handshake nothing else checks: the host writes the
    // element, webview/preview/src/main.ts reads it by the same id.
    expect(BOOT_ELEMENT_ID).toBe(CLIENT_BOOT_ELEMENT_ID);
  });

  it('carries the engine URI in the boot payload rather than in a script body', () => {
    // It used to be interpolated as `const PLANTUML_URI = …` into the inline
    // controller. There is no script body to interpolate into any more.
    const document = html();
    expect(document).toContain(`"plantumlUri":"${PARAMS.plantumlUri}"`);
    expect(document).not.toContain('const PLANTUML_URI');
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
  });

  it('ships the zoom, source-toggle and copy controls the card asks for', () => {
    const document = html();
    for (const id of ['zoom-in', 'zoom-out', 'zoom-reset', 'toggle-source', 'copy-source']) {
      expect(document).toContain(`id="${id}"`);
    }
    // The elements the client looks up by id (webview/preview/src/main.ts).
    for (const id of ['diagram', 'source', 'status', 'zoom-label']) {
      expect(document).toContain(`id="${id}"`);
    }
  });

  it('shows the source text and the loading notice before any script runs', () => {
    // A hidden preview is torn down and re-evaluates this HTML on reveal, so
    // the document has to stand on its own with no host round trip.
    const document = html();
    expect(document).toContain('Loading the PlantUML engine&hellip;');
    expect(document).toContain('class "Book" as Book'.replace(/"/g, '&quot;'));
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
});
