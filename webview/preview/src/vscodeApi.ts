/**
 * `acquireVsCodeApi`, typed to this bridge.
 *
 * The host injects this global into every webview; it may be called **once per
 * page**, which is why the handle is acquired at boot and threaded through
 * rather than re-acquired where it is needed.
 *
 * `postMessage` takes a {@link PreviewOutbound} and nothing else — that single
 * type annotation is what makes it impossible to post the hand-written message
 * literals the inline controller was full of.
 */

import type { PreviewOutbound } from '../../../src/preview/protocol';

export interface PreviewVsCodeApi {
  postMessage(message: PreviewOutbound): void;
  getState(): unknown;
  setState(state: unknown): void;
}

/**
 * Acquire the host handle, or a no-op stand-in when there is no host — which
 * happens only outside a webview (a story, a scratch page). A stand-in keeps
 * the client's boot path identical in both cases instead of guarding every
 * `postMessage` call site.
 */
export function acquirePreviewApi(): PreviewVsCodeApi {
  const acquire = (globalThis as { acquireVsCodeApi?: () => PreviewVsCodeApi }).acquireVsCodeApi;
  if (typeof acquire === 'function') {
    return acquire();
  }
  let state: unknown = undefined;
  return {
    postMessage: () => undefined,
    getState: () => state,
    setState: (next: unknown) => {
      state = next;
    },
  };
}
