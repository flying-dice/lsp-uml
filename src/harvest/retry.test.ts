/**
 * Unit tests for the async control primitives.
 *
 * `sleep` is injected everywhere so backoff is exercised without the tests
 * actually waiting; the assertions on the recorded delays are what prove the
 * ladder is exponential and capped.
 */

import { describe, expect, it, vi } from 'vitest';

import {
  TimeoutError,
  isNonEmptyArray,
  mapWithConcurrency,
  retryUntil,
  withTimeout,
} from './retry';

/** Records the delays it is asked for instead of waiting for them. */
function recordingSleep(): { sleep: (ms: number) => Promise<void>; delays: number[] } {
  const delays: number[] = [];
  return {
    delays,
    sleep: (ms) => {
      delays.push(ms);
      return Promise.resolve();
    },
  };
}

describe('withTimeout', () => {
  it('passes a fast result through', async () => {
    await expect(withTimeout(() => Promise.resolve(42), 1_000, 'fast')).resolves.toBe(42);
  });

  it('rejects with a labelled TimeoutError when the budget elapses', async () => {
    const hang = () => new Promise<never>(() => {});
    await expect(withTimeout(hang, 5, 'vscode.executeDocumentSymbolProvider')).rejects.toThrow(
      TimeoutError,
    );
    await expect(withTimeout(hang, 5, 'documentSymbols')).rejects.toThrow(/documentSymbols/);
  });

  it('propagates the operation’s own rejection unchanged', async () => {
    const boom = new Error('provider exploded');
    await expect(withTimeout(() => Promise.reject(boom), 1_000, 'x')).rejects.toBe(boom);
  });

  it('clears the timer on success so nothing keeps the loop alive', async () => {
    const clear = vi.spyOn(globalThis, 'clearTimeout');
    await withTimeout(() => Promise.resolve('ok'), 1_000, 'x');
    expect(clear).toHaveBeenCalled();
    clear.mockRestore();
  });
});

describe('retryUntil', () => {
  it('returns on the first satisfactory answer without sleeping', async () => {
    const { sleep, delays } = recordingSleep();
    const outcome = await retryUntil(
      () => Promise.resolve([1, 2]),
      isNonEmptyArray,
      [],
      { sleep },
    );
    expect(outcome).toEqual({ value: [1, 2], degraded: false });
    // No sleep at all is the assertion that matters: one attempt happened.
    expect(delays).toEqual([]);
  });

  it('rides out a cold server that answers empty, then succeeds', async () => {
    // The observed tsserver behaviour: first call empty, second call answers.
    const answers = [[], [], ['MediaItem']];
    let call = 0;
    const { sleep, delays } = recordingSleep();
    const outcome = await retryUntil(
      () => Promise.resolve(answers[call++] ?? []),
      isNonEmptyArray,
      [],
      { sleep, initialDelayMs: 100 },
    );
    expect(outcome.value).toEqual(['MediaItem']);
    expect(outcome.degraded).toBe(false);
    // Two sleeps — so three attempts — and the second one doubled.
    expect(delays).toEqual([100, 200]);
  });

  it('doubles the delay up to the cap', async () => {
    // The factor is fixed at 2 and no longer an option — no call site ever set
    // one (boards/project-backlog/31). What callers do vary is the two ends:
    // where the backoff starts and where it stops.
    const { sleep, delays } = recordingSleep();
    await retryUntil(() => Promise.resolve([]), isNonEmptyArray, [], {
      sleep,
      attempts: 6,
      initialDelayMs: 100,
      maxDelayMs: 400,
    });
    expect(delays).toEqual([100, 200, 400, 400, 400]);
  });

  it('reports degraded rather than throwing when every attempt is empty', async () => {
    // The re-export barrel: legitimately empty, indistinguishable from cold.
    const { sleep } = recordingSleep();
    const outcome = await retryUntil(() => Promise.resolve([]), isNonEmptyArray, [], {
      sleep,
      attempts: 3,
    });
    expect(outcome).toEqual({ value: [], degraded: true });
  });

  it('swallows thrown errors and keeps trying', async () => {
    let call = 0;
    const { sleep } = recordingSleep();
    const outcome = await retryUntil(
      () => {
        call += 1;
        if (call < 3) {
          return Promise.reject(new Error(`attempt ${call} failed`));
        }
        return Promise.resolve(['ok']);
      },
      isNonEmptyArray,
      [],
      { sleep },
    );
    // Two rejections, then a success: the run neither throws nor degrades, and
    // `call === 3` is the proof it kept going rather than short-circuiting.
    expect(outcome.value).toEqual(['ok']);
    expect(outcome.degraded).toBe(false);
    expect(call).toBe(3);
  });

  it('falls back to the supplied value when nothing ever succeeded', async () => {
    const { sleep } = recordingSleep();
    const outcome = await retryUntil(
      () => Promise.reject(new Error('no provider')),
      isNonEmptyArray,
      ['fallback'],
      { sleep, attempts: 2 },
    );
    expect(outcome.value).toEqual(['fallback']);
    expect(outcome.degraded).toBe(true);
  });

  it('treats a per-attempt timeout as a failed attempt, not a failed run', async () => {
    let call = 0;
    const { sleep } = recordingSleep();
    const outcome = await retryUntil(
      () => {
        call += 1;
        return call === 1 ? new Promise<string[]>(() => {}) : Promise.resolve(['late']);
      },
      isNonEmptyArray,
      [],
      { sleep, timeoutMs: 10 },
    );
    // The first attempt never settles; `withTimeout` abandons it and the run
    // goes on to the second, which is exactly what "a failed attempt, not a
    // failed run" means.
    expect(outcome.value).toEqual(['late']);
    expect(outcome.degraded).toBe(false);
    expect(call).toBe(2);
  });
});

describe('isNonEmptyArray', () => {
  it('accepts only non-empty arrays', () => {
    expect(isNonEmptyArray(['a'])).toBe(true);
    expect(isNonEmptyArray([])).toBe(false);
    // `undefined` is what a provider returns when it has nothing to say.
    expect(isNonEmptyArray(undefined)).toBe(false);
    expect(isNonEmptyArray(null)).toBe(false);
  });
});

describe('mapWithConcurrency', () => {
  it('preserves input order in the output', async () => {
    const results = await mapWithConcurrency([5, 1, 3], 2, async (n) => {
      await new Promise((resolve) => setTimeout(resolve, n));
      return n * 2;
    });
    expect(results).toEqual([10, 2, 6]);
  });

  it('never exceeds the concurrency limit', async () => {
    let inFlight = 0;
    let peak = 0;
    await mapWithConcurrency([...Array(20).keys()], 3, async () => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await Promise.resolve();
      inFlight -= 1;
      return null;
    });
    expect(peak).toBeLessThanOrEqual(3);
  });

  it('handles an empty list and a nonsense limit', async () => {
    expect(await mapWithConcurrency([], 4, async () => 1)).toEqual([]);
    expect(await mapWithConcurrency([1, 2], 0, async (n) => n)).toEqual([1, 2]);
  });

  it('preserves undefined items rather than stopping short on them', async () => {
    const items = [1, undefined, 3];
    expect(await mapWithConcurrency(items, 2, async (item) => item ?? 'gap')).toEqual([
      1,
      'gap',
      3,
    ]);
  });

  it('propagates a worker rejection', async () => {
    await expect(
      mapWithConcurrency([1, 2], 2, async () => {
        throw new Error('worker failed');
      }),
    ).rejects.toThrow('worker failed');
  });
});
