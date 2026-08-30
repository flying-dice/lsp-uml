/**
 * The 3D system view — the experimental third webview
 * (boards/project-backlog/30, decisions/16-3d-system-view.md).
 *
 * The composition root constructs the panel; `src/app/threeViewCommand.ts`
 * drives it. The webview half lives in `webview/three/` and the two talk only
 * through `src/threeBridge/`.
 */

export { renderThreeHtml, escapeHtml } from './html';
export { createThreePanel } from './threePanel';
export type { ThreeHtmlParams, ThreePanel, ThreeSubscription } from './types';
