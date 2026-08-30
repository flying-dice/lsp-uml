/**
 * Host-side plumbing shared by every webview delivery adapter
 * (`src/preview/`, `src/canvas/`, `src/three/`).
 *
 * Two halves, and the split matters:
 *
 * - **`vscode`-free** — ./pendingRequests.ts, ./bridgeGuards.ts,
 *   ./themeKind.ts. These are compiled into the browser bundles too: the
 *   bridge protocols import the guards and the theme vocabulary, and the
 *   webviews import the protocols. They are reached by their own module paths,
 *   never through this barrel.
 * - **host-only** — ./panelHelpers.ts, which does import `vscode` because
 *   revealing a location and reading the colour theme are host operations.
 *
 * This barrel re-exports both halves and is therefore host-only itself.
 */

export type { WebviewThemeKind } from './themeKind';
export { WEBVIEW_THEME_KINDS, isWebviewThemeKind } from './themeKind';
export {
  isFiniteNumber,
  isPositionLike,
  isRangeLike,
  isRecord,
  isSourceLocationLike,
  isVersioned,
} from './bridgeGuards';
export { createNonce, embedJson, escapeHtml } from './htmlShell';
export { activeWebviewThemeKind, revealLocation, webviewThemeKindOf } from './panelHelpers';

export type {
  PendingRequest,
  PendingRequests,
  PendingRequestsOptions,
  RequestScheduler,
  TimerHandle,
} from './pendingRequests';
export {
  DEFAULT_REQUEST_TIMEOUT_MS,
  createPendingRequests,
  globalRequestScheduler,
} from './pendingRequests';
