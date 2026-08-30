/**
 * Delivery adapter: the interactive canvas panel (boards/project-backlog/09).
 *
 * Like `src/preview/`, this is a delivery mechanism rather than a renderer, so
 * it may import `vscode` — see the header of ./canvasPanel.ts.
 *
 * The composition root needs only `createCanvasPanel`. The message bridge it
 * speaks lives in `src/canvasBridge/`, shared verbatim with the webview app.
 */

export type {
  CanvasHtmlParams,
  CanvasPanel,
  CanvasPanelHandlers,
  CanvasSubscription,
} from './types';
export { escapeHtml, renderCanvasHtml } from './html';
export { CANVAS_VIEW_TYPE, createCanvasPanel } from './canvasPanel';
