/**
 * Host-side plumbing shared by both webview delivery adapters
 * (`src/preview/`, `src/canvas/`). Nothing here imports `vscode` or the DOM.
 */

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
