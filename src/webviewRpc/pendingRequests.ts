/**
 * Request/response correlation over a one-way `postMessage` channel
 * (boards/project-backlog/11, features/export.feature).
 *
 * Both webviews are fire-and-forget pipes: the host posts a message, the
 * webview posts one back, and nothing in between ties the two together. Export
 * is the first exchange that genuinely needs an *answer* — the picture exists
 * only inside the webview (`@plantuml/core` renders in the preview; the canvas
 * holds the node positions the user dragged), so the host has to ask and wait.
 *
 * This module is that waiting, and nothing else. It is deliberately
 * `vscode`-free and shared by both delivery adapters, so the correlation, the
 * timeout and the "the panel closed mid-request" path are one implementation
 * with one set of tests (./pendingRequests.test.ts) rather than two.
 *
 * ## Why every failure resolves rather than rejects
 *
 * A missing answer is an ordinary outcome here — a hidden webview, an engine
 * that has not finished loading, a user who closed the tab — not an exception.
 * Callers turn `undefined` into a sentence for the user, and a promise that
 * cannot reject is a promise no call site can forget to catch.
 */

export type TimerHandle = unknown;

/** Injectable timers, so the timeout is testable without waiting for one. */
export interface RequestScheduler {
  setTimeout(handler: () => void, ms: number): TimerHandle;
  clearTimeout(handle: TimerHandle): void;
}

/** Reads the globals lazily, so `vi.useFakeTimers()` swaps them out too. */
export const globalRequestScheduler: RequestScheduler = {
  setTimeout: (handler, ms) => globalThis.setTimeout(handler, ms),
  clearTimeout: (handle) => {
    globalThis.clearTimeout(handle as ReturnType<typeof globalThis.setTimeout>);
  },
};

/**
 * Long enough for a cold `@plantuml/core` to load its ~5 MB engine, boot
 * Graphviz-in-WebAssembly and render a large diagram; short enough that a
 * webview which will never answer does not hang the command for ever.
 */
export const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;

export interface PendingRequestsOptions {
  readonly timeoutMs?: number;
  readonly scheduler?: RequestScheduler;
  /** Ids are opaque; injectable so tests get predictable ones. */
  readonly newId?: () => string;
}

export interface PendingRequest<T> {
  readonly requestId: string;
  /** Resolves with the answer, or `undefined` on timeout/abandon/failure. */
  readonly answer: Promise<T | undefined>;
}

export interface PendingRequests<T> {
  /** Open a request. The timer starts now. */
  open(): PendingRequest<T>;
  /** Deliver an answer. Ignored when the id is unknown (a late or forged reply). */
  settle(requestId: string, value: T): boolean;
  /** The webview said it could not answer. Resolves the waiter with `undefined`. */
  fail(requestId: string): boolean;
  /** Abandon one request — the caller could not even deliver its message. */
  abandon(requestId: string): void;
  /** Abandon everything: the panel closed, or the host is shutting down. */
  abandonAll(): void;
  readonly size: number;
}

export function createPendingRequests<T>(
  options: PendingRequestsOptions = {},
): PendingRequests<T> {
  const scheduler = options.scheduler ?? globalRequestScheduler;
  const timeoutMs = options.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
  const newId = options.newId ?? defaultId;

  interface Entry {
    readonly resolve: (value: T | undefined) => void;
    readonly timer: TimerHandle;
  }

  const entries = new Map<string, Entry>();

  function close(requestId: string): ((value: T | undefined) => void) | undefined {
    const entry = entries.get(requestId);
    if (entry === undefined) {
      return undefined;
    }
    entries.delete(requestId);
    scheduler.clearTimeout(entry.timer);
    return entry.resolve;
  }

  return {
    open(): PendingRequest<T> {
      const requestId = newId();
      let resolve!: (value: T | undefined) => void;
      const answer = new Promise<T | undefined>((settleWith) => {
        resolve = settleWith;
      });
      const timer = scheduler.setTimeout(() => {
        entries.delete(requestId);
        resolve(undefined);
      }, timeoutMs);
      entries.set(requestId, { resolve, timer });
      return { requestId, answer };
    },

    settle(requestId: string, value: T): boolean {
      const resolve = close(requestId);
      if (resolve === undefined) {
        return false;
      }
      resolve(value);
      return true;
    },

    fail(requestId: string): boolean {
      const resolve = close(requestId);
      if (resolve === undefined) {
        return false;
      }
      resolve(undefined);
      return true;
    },

    abandon(requestId: string): void {
      close(requestId)?.(undefined);
    },

    abandonAll(): void {
      for (const requestId of [...entries.keys()]) {
        close(requestId)?.(undefined);
      }
    },

    get size(): number {
      return entries.size;
    },
  };
}

function defaultId(): string {
  return globalThis.crypto.randomUUID();
}
