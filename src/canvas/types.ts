/**
 * Shapes shared by the canvas host and its (vscode-free) HTML builder.
 */

import type { UmlModel } from '../ir';

export interface CanvasHtmlParams {
  /** Per-load CSP nonce; must differ every time the HTML is written. */
  readonly nonce: string;
  /** `webview.cspSource` — the origin the webview serves local assets from. */
  readonly cspSource: string;
  /** `asWebviewUri` of `out/media/canvas/canvas.js`. */
  readonly scriptUri: string;
  /** `asWebviewUri` of `out/media/canvas/canvas.css`. */
  readonly styleUri: string;
  /** Panel title, used as the document title. */
  readonly title: string;
}

/**
 * The canvas panel's public surface. The composition root (`src/extension.ts`)
 * owns the instance; the use case in `src/app/canvasCommand.ts` calls
 * {@link CanvasPanel.show}.
 *
 * Deliberately the same three verbs as `PlantumlPreview` (src/preview/types.ts)
 * — the two render targets are interchangeable delivery adapters, and
 * features/render-targets.feature expects to be able to swap between them.
 */
/**
 * The host-side reactions the panel cannot decide for itself.
 *
 * Only one so far, and it exists because of a boundary: the canvas asking to
 * "Expand Related Types" means *harvesting*, and a webview panel is a delivery
 * adapter that must not reach for the `SymbolSource` port (or, worse, a
 * provider command). So the panel forwards the request and the composition root
 * points it at the use case in `src/app/canvasCommand.ts`, which owns the port.
 */
export interface CanvasPanelHandlers {
  /**
   * The webview asked for `entityId`'s neighbourhood. Fire-and-forget: the
   * enlarged model comes back through {@link CanvasPanel.update} at a new
   * revision, like any other model.
   */
  readonly onExpandEntity?: (entityId: string) => void;
}

export interface CanvasPanel {
  /**
   * Create the panel if needed, reveal it beside the editor, retitle it and
   * draw `model`. Safe to call repeatedly — one panel is reused.
   */
  show(model: UmlModel, title: string): void;
  /**
   * Push a new model into an already-open canvas. A no-op when no panel is
   * open — unlike `show`, this never opens one.
   */
  update(model: UmlModel): void;
  /** Close the panel, if any. Registered as a disposable by the factory. */
  dispose(): void;
}
