/**
 * Async control for provider-command calls: per-command timeouts, retry with
 * exponential backoff, and bounded concurrency.
 *
 * This module is deliberately `vscode`-free so it runs under bare vitest. It
 * exists because of three constraints documented in
 * docs/04-research-lsp-capabilities.md §5:
 *
 *  1. **Warm-up.** Provider commands return `undefined` or an empty array while
 *     the server is still indexing. There is no readiness API
 *     (vscode#169566), so the only mitigation is to retry until the result
 *     looks satisfactory, then give up and treat "still empty" as *degraded*,
 *     not failed.
 *  2. **No cancellation.** `executeCommand` takes no `CancellationToken`, so an
 *     in-flight request cannot be aborted. {@link withTimeout} therefore
 *     *abandons* a slow call rather than cancelling it — the underlying request
 *     keeps running in the host, but a hung server degrades one file instead of
 *     the whole harvest.
 *  3. **Request volume.** A workspace harvest is O(files) with several requests
 *     each. {@link mapWithConcurrency} keeps the language server from being
 *     stampeded while still beating crabviz's fully-sequential loop.
 */

/** Thrown by {@link withTimeout} when an operation outlives its budget. */
export class TimeoutError extends Error {
  constructor(
    readonly label: string,
    readonly timeoutMs: number,
  ) {
    super(`${label} timed out after ${timeoutMs}ms`);
    this.name = 'TimeoutError';
  }
}

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

/**
 * Race `operation` against a timer. Rejects with {@link TimeoutError} if the
 * budget elapses first; the timer is always cleared so a fast success never
 * keeps the event loop alive.
 */
export async function withTimeout<T>(
  operation: () => Promise<T>,
  timeoutMs: number,
  label: string,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expiry = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new TimeoutError(label, timeoutMs));
    }, timeoutMs);
  });

  try {
    return await Promise.race([operation(), expiry]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

export interface RetryOptions {
  /** Total attempts, including the first. Default 6. */
  readonly attempts?: number;
  /** Delay before the second attempt, {@link BACKOFF_FACTOR}×'d thereafter. Default 300ms. */
  readonly initialDelayMs?: number;
  /** Ceiling for the backoff delay. Default 3000ms. */
  readonly maxDelayMs?: number;
  /** Per-attempt timeout. Default 15000ms — cold jdtls/Roslyn starts are slow. */
  readonly timeoutMs?: number;
  /** Injectable for deterministic tests. */
  readonly sleep?: (ms: number) => Promise<void>;
}

/**
 * Doubling, and not configurable. It was a `factor` option; six call sites
 * across the harvest passes configure retries and not one of them ever set it
 * (boards/project-backlog/31, KISS 0.4). What those call sites *do* vary is how
 * long to wait and how many times — `initialDelayMs`, `maxDelayMs`, `attempts`,
 * `timeoutMs` — which is the shape of the question a cold language server
 * actually poses.
 */
const BACKOFF_FACTOR = 2;

const DEFAULTS = {
  attempts: 6,
  initialDelayMs: 300,
  maxDelayMs: 3_000,
  timeoutMs: 15_000,
} as const;

/**
 * Two fields left this shape in the wave-2 clean-code sprint: `attempts` (the
 * 1-based index of the attempt that produced `value`) and `errors` (the errors
 * and timeouts swallowed along the way, "for diagnostics"). Neither was ever
 * read by production code — `errors` was read nowhere at all, and `attempts`
 * only inside one probe suite's log line. What callers act on is `degraded`,
 * which they turn into a completeness flag or an `meta.notes` line; that is the
 * honest disclosure surface, and an unread `Error[]` beside it only suggested
 * there was another one.
 */
export interface RetryOutcome<T> {
  readonly value: T;
  /** True when no attempt ever satisfied `isSatisfactory` (degraded, not failed). */
  readonly degraded: boolean;
}

/**
 * Call `operation` until `isSatisfactory` accepts its result, backing off
 * exponentially between attempts.
 *
 * Never throws for a server that is merely unhelpful: a run that exhausts its
 * attempts resolves with the last observed value (or `fallback`) and
 * `degraded: true`. Callers turn that into a completeness flag or an IR note
 * rather than an error — "still empty" is the honest, documented outcome of a
 * server that does not support a capability.
 */
export async function retryUntil<T>(
  operation: () => Promise<T>,
  isSatisfactory: (value: T) => boolean,
  fallback: T,
  options: RetryOptions = {},
  label = 'provider command',
): Promise<RetryOutcome<T>> {
  const attempts = options.attempts ?? DEFAULTS.attempts;
  const maxDelayMs = options.maxDelayMs ?? DEFAULTS.maxDelayMs;
  const timeoutMs = options.timeoutMs ?? DEFAULTS.timeoutMs;
  const sleep = options.sleep ?? defaultSleep;

  let last = fallback;
  let delay = options.initialDelayMs ?? DEFAULTS.initialDelayMs;

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const value = await withTimeout(operation, timeoutMs, label);
      if (isSatisfactory(value)) {
        return { value, degraded: false };
      }
      last = value;
    } catch {
      // Swallowed on purpose: a thrown provider command and an unhelpful one are
      // the same situation to a caller, and `degraded` is how both are reported.
    }

    if (attempt < attempts) {
      await sleep(delay);
      delay = Math.min(delay * BACKOFF_FACTOR, maxDelayMs);
    }
  }

  return { value: last, degraded: true };
}

/** The everyday "a provider answered with something" predicate. */
export function isNonEmptyArray(value: unknown): boolean {
  return Array.isArray(value) && value.length > 0;
}

/**
 * Map `items` through `worker` with at most `limit` in flight, preserving input
 * order in the result. Rejections propagate — callers that want per-item
 * degradation catch inside their worker.
 */
export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const bound = Math.max(1, Math.floor(limit));
  const results = new Array<R>(items.length);
  let next = 0;

  const runner = async (): Promise<void> => {
    for (;;) {
      const index = next;
      next += 1;
      if (index >= items.length) {
        return;
      }
      // Sound under `noUncheckedIndexedAccess` given the bound check above; a
      // `!== undefined` guard would wrongly stop on a legitimately undefined item.
      results[index] = await worker(items[index] as T, index);
    }
  };

  await Promise.all(Array.from({ length: Math.min(bound, items.length) }, runner));
  return results;
}
