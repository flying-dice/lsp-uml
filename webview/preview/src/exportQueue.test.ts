/**
 * The export race: a request that arrives before the engine has drawn anything.
 *
 * This is the piece of preview logic most worth a test and least amenable to
 * one before card 31 — the whole rule was three lines inside an `if (svg ===
 * null)` in a template literal, and the closest the old suite could get was
 * `expect(document).toContain('queuedExports.push(')`.
 */

import { describe, expect, it } from 'vitest';

import { ExportQueue, decideExport } from './exportQueue';

describe('decideExport', () => {
  it('serves immediately when there is a picture', () => {
    expect(decideExport(true, false)).toBe('serve');
    // Even after a past failure: a later render cleared it and drew something.
    expect(decideExport(true, true)).toBe('serve');
  });

  it('queues while the engine is still loading, rather than refusing', () => {
    // The host allows 30 seconds; a cold engine plus a first render fits.
    expect(decideExport(false, false)).toBe('queue');
  });

  it('fails at once when the engine has given up, rather than timing out', () => {
    expect(decideExport(false, true)).toBe('fail');
  });
});

describe('ExportQueue', () => {
  const request = (requestId: string) => ({ requestId, format: 'svg' as const, scale: 1 });

  it('starts empty', () => {
    expect(new ExportQueue().size).toBe(0);
    expect(new ExportQueue().drain()).toEqual([]);
  });

  it('flushes in the order the requests arrived', () => {
    const queue = new ExportQueue();
    queue.push(request('a'));
    queue.push(request('b'));
    expect(queue.size).toBe(2);
    expect(queue.drain().map((r) => r.requestId)).toEqual(['a', 'b']);
  });

  it('empties itself as it drains, so one request is never answered twice', () => {
    // Exactly one exportResult or exportFailed per requestId is the protocol's
    // contract (src/preview/protocol.ts) — a double flush would break it.
    const queue = new ExportQueue();
    queue.push(request('a'));
    expect(queue.drain()).toHaveLength(1);
    expect(queue.size).toBe(0);
    expect(queue.drain()).toEqual([]);
  });

  it('hands back a snapshot, so a flush that re-queues cannot loop', () => {
    const queue = new ExportQueue();
    queue.push(request('a'));
    const drained = queue.drain();
    queue.push(request('b'));
    expect(drained.map((r) => r.requestId)).toEqual(['a']);
  });

  it('keeps each request whole — the format and scale the host asked for', () => {
    const queue = new ExportQueue();
    queue.push({ requestId: 'r', format: 'png', scale: 4 });
    expect(queue.drain()[0]).toEqual({ requestId: 'r', format: 'png', scale: 4 });
  });
});
