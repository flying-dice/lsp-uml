/**
 * Shapes shared by the canvas host and its (vscode-free) HTML builder.
 */

import type { CanvasExportFormat } from '../canvasBridge';
import type { CallGraph, SourceLocation, UmlModel } from '../ir';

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
 * Both exist because of a boundary: the canvas asking to "Expand Related Types"
 * or to follow a truncated call means *harvesting*, and a webview panel is a
 * delivery adapter that must not reach for the `SymbolSource` /
 * `CallGraphSource` ports (or, worse, a provider command). So the panel
 * forwards the request and the composition root points it at the use case that
 * owns the port — `src/app/canvasCommand.ts` for entities,
 * `src/app/sequenceDiagramCommand.ts` for calls.
 */
export interface CanvasPanelHandlers {
  /**
   * The webview asked for `entityId`'s neighbourhood. Fire-and-forget: the
   * enlarged model comes back through {@link CanvasPanel.update} at a new
   * revision, like any other model.
   */
  readonly onExpandEntity?: (entityId: string) => void;
  /**
   * The webview asked to follow a call the walk stopped at
   * (features/generate-sequence-diagram.feature, decisions/14). Same shape:
   * fire-and-forget, and the deeper graph returns through
   * {@link CanvasPanel.updateCallGraph}.
   */
  readonly onExpandCall?: (callNodeId: string, location: SourceLocation) => void;
}

/** The unsubscribe handle returned by {@link CanvasPanel.onDidDispose}. */
export interface CanvasSubscription {
  dispose(): void;
}

export interface CanvasPanel {
  /**
   * Point the panel at the use cases that answer its forwarded requests
   * (card 31).
   *
   * Late-bound on purpose. The panel and the use cases are mutually referential
   * — the panel forwards `expandEntity`, the use case pushes the enlarged model
   * back through {@link CanvasPanel.update} — and something has to be
   * constructed first. Passing the handlers to the panel's factory meant the
   * composition root handing over closures that read `const`s declared further
   * down the same function: correct only because a webview message cannot
   * arrive before `activate` returns, and a `ReferenceError` from the temporal
   * dead zone the moment that stops being true. An explicit call *after* both
   * sides exist says the ordering out loud instead of relying on it.
   *
   * Until it is called, forwarded requests are dropped — which is the right
   * behaviour for a panel nobody has claimed yet.
   */
  setHandlers(handlers: CanvasPanelHandlers): void;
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
  /**
   * The sequence-diagram twin of {@link CanvasPanel.show}: open (or reuse) the
   * panel and draw `graph` as a sequence diagram
   * (decisions/14-canvas-sequence-layout.md).
   *
   * A second verb rather than a `show(payload)` union because the two IR
   * structures are independent and the call sites are: the class-diagram use
   * case has never heard of a `CallGraph` and must not have to name one to
   * open a canvas.
   */
  showCallGraph(graph: CallGraph, title: string): void;
  /** Push a new call graph into an already-open canvas. No-op when closed. */
  updateCallGraph(graph: CallGraph): void;
  /**
   * Retitle an open panel without touching its content. No-op when closed.
   *
   * This trio — `setTitle`, `onDidDispose`, `isOpen` — is what a diagram
   * session needs from a panel and nothing more
   * (boards/project-backlog/23; `PlantumlPreview` grew the same three in card
   * 08, src/preview/types.ts:46-55). They are on the port rather than on the
   * panel class so the session's target adapter (src/app/canvasTarget.ts)
   * stays `vscode`-free.
   */
  setTitle(title: string): void;
  /**
   * Fires when the panel closes — whether the user closed the tab or
   * {@link CanvasPanel.dispose} did. Listeners survive a later `show`, which
   * opens a fresh panel.
   */
  onDidDispose(listener: () => void): CanvasSubscription;
  /** True while a panel exists. */
  readonly isOpen: boolean;
  /**
   * Ask the webview for the picture it is showing, at the layout it is showing
   * it in (boards/project-backlog/11, features/export.feature).
   *
   * The round trip is not an implementation detail: after the user drags a
   * node, its position lives in svelte-flow's node array inside the webview and
   * the host has never been told. Only the webview can answer "what is on
   * screen". `undefined` when there is nothing to hand back — no panel, a
   * hidden one, no model yet, or a rasterisation that failed. Never rejects.
   */
  exportImage(format: CanvasExportFormat, scale: number): Promise<string | undefined>;
  /** Close the panel, if any. Registered as a disposable by the factory. */
  dispose(): void;
}
