import { describe, expect, it, vi } from 'vitest';

import type { RequestScheduler, TimerHandle } from './pendingRequests';
import { createPendingRequests } from './pendingRequests';

/** A scheduler whose timers only fire when the test says so. */
function manualScheduler(): RequestScheduler & { fire(): void; pending: number } {
  const timers = new Map<number, () => void>();
  let next = 1;
  return {
    setTimeout(handler: () => void): TimerHandle {
      const id = next++;
      timers.set(id, handler);
      return id;
    },
    clearTimeout(handle: TimerHandle): void {
      timers.delete(handle as number);
    },
    fire(): void {
      for (const [id, handler] of [...timers]) {
        timers.delete(id);
        handler();
      }
    },
    get pending(): number {
      return timers.size;
    },
  };
}

function requests(scheduler: RequestScheduler) {
  let n = 0;
  return createPendingRequests<string>({ scheduler, newId: () => `req-${(n += 1)}` });
}

describe('pending webview requests', () => {
  it('resolves the waiter that opened the matching id', async () => {
    const scheduler = manualScheduler();
    const pending = requests(scheduler);

    const first = pending.open();
    const second = pending.open();
    expect(pending.size).toBe(2);

    expect(pending.settle(second.requestId, '<svg id="two"/>')).toBe(true);
    expect(pending.settle(first.requestId, '<svg id="one"/>')).toBe(true);

    // Out-of-order answers land on the right waiter — which is the whole point
    // of carrying a requestId on a channel that has no other correlation.
    await expect(first.answer).resolves.toBe('<svg id="one"/>');
    await expect(second.answer).resolves.toBe('<svg id="two"/>');
    expect(pending.size).toBe(0);
    expect(scheduler.pending).toBe(0);
  });

  it('answers a failure with undefined rather than a rejection', async () => {
    const scheduler = manualScheduler();
    const pending = requests(scheduler);
    const request = pending.open();

    expect(pending.fail(request.requestId)).toBe(true);
    await expect(request.answer).resolves.toBeUndefined();
  });

  it('times out a webview that never answers', async () => {
    const scheduler = manualScheduler();
    const pending = requests(scheduler);
    const request = pending.open();

    scheduler.fire();

    await expect(request.answer).resolves.toBeUndefined();
    expect(pending.size).toBe(0);
    // A late answer to a timed-out request is reported as unknown, not applied.
    expect(pending.settle(request.requestId, '<svg/>')).toBe(false);
  });

  it('ignores an answer to an id it never issued', () => {
    const pending = requests(manualScheduler());
    expect(pending.settle('forged', '<svg/>')).toBe(false);
    expect(pending.fail('forged')).toBe(false);
  });

  it('abandons everything when the panel closes, without waiting for timeouts', async () => {
    const scheduler = manualScheduler();
    const pending = requests(scheduler);
    const first = pending.open();
    const second = pending.open();

    pending.abandonAll();

    await expect(first.answer).resolves.toBeUndefined();
    await expect(second.answer).resolves.toBeUndefined();
    expect(pending.size).toBe(0);
    // The timers go with them; a fired-later timer must not resolve twice.
    expect(scheduler.pending).toBe(0);
  });

  it('abandons one request — the "postMessage was not delivered" path', async () => {
    const scheduler = manualScheduler();
    const pending = requests(scheduler);
    const kept = pending.open();
    const dropped = pending.open();

    pending.abandon(dropped.requestId);

    await expect(dropped.answer).resolves.toBeUndefined();
    expect(pending.size).toBe(1);
    pending.settle(kept.requestId, 'ok');
    await expect(kept.answer).resolves.toBe('ok');
  });

  it('uses real timers by default', async () => {
    vi.useFakeTimers();
    try {
      const pending = createPendingRequests<string>({ timeoutMs: 10 });
      const request = pending.open();
      vi.advanceTimersByTime(10);
      await expect(request.answer).resolves.toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });
});
