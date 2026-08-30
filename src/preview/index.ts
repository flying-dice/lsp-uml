/**
 * Delivery adapter: the PlantUML preview panel (boards/project-backlog/06).
 *
 * This is the only place outside `src/harvest/` and `src/extension.ts` that
 * touches the `vscode` API, which is exactly why it is *not* under
 * `src/render/` — see the header of ./plantumlPreview.ts.
 *
 * The composition root needs only `createPlantumlPreview`.
 */

export type { PlantumlPreview, PreviewHtmlParams, PreviewSubscription } from './types';
export type { PreviewExportFormat, PreviewInbound, PreviewOutbound } from './protocol';
export {
  isPreviewInbound,
  isPreviewOutbound,
  renderMessage,
  requestExportMessage,
} from './protocol';
export { escapeHtml, renderPreviewHtml } from './html';
export { createPlantumlPreview } from './plantumlPreview';
