/**
 * The typed message bridge between the extension host and the preview webview
 * (CLAUDE.md hard boundary 3: the webview talks to the host only through this).
 *
 * Pure types plus one guard — no `vscode`, so both sides can share it and the
 * guard is unit-testable under bare vitest.
 */

/** Host → webview. */
export type PreviewInbound = {
  readonly type: 'render';
  /** PlantUML source, exactly as the emitter produced it. */
  readonly source: string;
};

/** Webview → host. */
export type PreviewOutbound =
  /** The webview booted and restored its persisted state. */
  | { readonly type: 'ready' }
  /** The user pressed "Copy PlantUML source"; the host owns the clipboard. */
  | { readonly type: 'copySource' }
  /** Rendering failed; the webview has already shown the source-text fallback. */
  | { readonly type: 'renderFailed'; readonly message: string };

/**
 * Messages arrive from the webview as `unknown`. Anything that fails this guard
 * is ignored rather than trusted.
 */
export function isPreviewOutbound(value: unknown): value is PreviewOutbound {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const { type } = value as { type?: unknown };
  if (type === 'ready' || type === 'copySource') {
    return true;
  }
  return (
    type === 'renderFailed' && typeof (value as { message?: unknown }).message === 'string'
  );
}
