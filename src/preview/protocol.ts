/**
 * The typed message bridge between the extension host and the preview webview
 * (CLAUDE.md hard boundary 3: the webview talks to the host only through this).
 *
 * Pure types plus one guard — no `vscode`, so both sides can share it and the
 * guard is unit-testable under bare vitest.
 */

/**
 * The image formats the preview can hand back (boards/project-backlog/11).
 *
 * Both are produced *in the webview*, because that is the only place the
 * rendered picture exists: `@plantuml/core` runs there and the host holds
 * nothing but the `.puml` text (decisions/05, src/preview/html.ts:9-18). `svg`
 * is the engine's own output verbatim; `png` is that SVG rasterised through a
 * `<canvas>`.
 */
export type PreviewExportFormat = 'svg' | 'png';

/** Host → webview. */
export type PreviewInbound =
  | {
      readonly type: 'render';
      /** PlantUML source, exactly as the emitter produced it. */
      readonly source: string;
    }
  /**
   * "Hand me the picture you are showing." Answered with exactly one
   * `exportResult` or `exportFailed` carrying the same `requestId` — the host
   * may have more than one export in flight (a slow PNG and a fast SVG), and
   * correlating on the id is cheaper than serialising them.
   */
  | {
      readonly type: 'requestExport';
      readonly requestId: string;
      readonly format: PreviewExportFormat;
      /** Raster multiplier for `png`; ignored for `svg`. */
      readonly scale: number;
    };

/** Webview → host. */
export type PreviewOutbound =
  /** The webview booted and restored its persisted state. */
  | { readonly type: 'ready' }
  /** The user pressed "Copy PlantUML source"; the host owns the clipboard. */
  | { readonly type: 'copySource' }
  /** Rendering failed; the webview has already shown the source-text fallback. */
  | { readonly type: 'renderFailed'; readonly message: string }
  /**
   * The picture, as text: SVG markup for `svg`, base64 (no data-URI prefix)
   * for `png`. Base64 rather than a byte array because `postMessage` between a
   * webview and the host is a JSON channel — a `Uint8Array` arrives as an
   * object with numeric keys and costs ~7 bytes per byte to encode.
   */
  | {
      readonly type: 'exportResult';
      readonly requestId: string;
      readonly format: PreviewExportFormat;
      readonly data: string;
    }
  /** Nothing to export (the engine has not rendered yet), or rasterising failed. */
  | { readonly type: 'exportFailed'; readonly requestId: string; readonly message: string };

const EXPORT_FORMATS: readonly string[] = ['svg', 'png'];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/**
 * Host → webview. The inline controller does its own narrow checks (it is a
 * plain script string, not type-checked), so this exists for the host's own
 * call sites and for the tests that pin the shape.
 */
export function isPreviewInbound(value: unknown): value is PreviewInbound {
  if (!isRecord(value)) {
    return false;
  }
  if (value.type === 'render') {
    return typeof value.source === 'string';
  }
  return (
    value.type === 'requestExport' &&
    typeof value.requestId === 'string' &&
    value.requestId.length > 0 &&
    typeof value.format === 'string' &&
    EXPORT_FORMATS.includes(value.format) &&
    typeof value.scale === 'number' &&
    Number.isFinite(value.scale) &&
    value.scale > 0
  );
}

/**
 * Messages arrive from the webview as `unknown`. Anything that fails this guard
 * is ignored rather than trusted.
 */
export function isPreviewOutbound(value: unknown): value is PreviewOutbound {
  if (!isRecord(value)) {
    return false;
  }
  const { type } = value;
  if (type === 'ready' || type === 'copySource') {
    return true;
  }
  if (type === 'renderFailed') {
    return typeof value.message === 'string';
  }
  if (type === 'exportResult') {
    return (
      typeof value.requestId === 'string' &&
      value.requestId.length > 0 &&
      typeof value.format === 'string' &&
      EXPORT_FORMATS.includes(value.format) &&
      typeof value.data === 'string' &&
      // An empty payload is a failure wearing a success's clothes: the host
      // would happily write a zero-byte `.svg`.
      value.data.length > 0
    );
  }
  return (
    type === 'exportFailed' &&
    typeof value.requestId === 'string' &&
    value.requestId.length > 0 &&
    typeof value.message === 'string'
  );
}

// ---------------------------------------------------------------------------
// Constructors
// ---------------------------------------------------------------------------

export function renderMessage(source: string): PreviewInbound {
  return { type: 'render', source };
}

export function requestExportMessage(
  requestId: string,
  format: PreviewExportFormat,
  scale: number,
): PreviewInbound {
  return { type: 'requestExport', requestId, format, scale };
}
