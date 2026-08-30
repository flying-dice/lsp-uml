/**
 * The "export arrived before there was a picture" rule, on its own.
 *
 * The host gives an export 30 seconds (src/webviewRpc/pendingRequests.ts); a
 * cold engine load plus a first render fits inside that. So an export requested
 * a moment after the panel opened is **queued**, not refused, and flushed by the
 * next successful render. If the engine has already failed there is nothing to
 * wait for and the request is failed immediately.
 *
 * That three-way decision was an `if (svg === null) { if (engineFailed) … }`
 * buried in the inline controller. It is the one piece of preview logic with a
 * genuine race in it, so it is worth being able to test.
 */

import type { PreviewExportFormat } from '../../../src/preview/protocol';

export interface PendingExport {
  readonly requestId: string;
  readonly format: PreviewExportFormat;
  readonly scale: number;
}

/**
 * - `serve` — there is a rendered SVG; answer now.
 * - `queue` — no picture *yet*; hold the request for the next render.
 * - `fail` — the engine gave up, so no picture is coming. Answering `exportFailed`
 *   now is what stops the host sitting out its full timeout.
 */
export type ExportDecision = 'serve' | 'queue' | 'fail';

export function decideExport(hasRenderedSvg: boolean, engineFailed: boolean): ExportDecision {
  if (hasRenderedSvg) {
    return 'serve';
  }
  return engineFailed ? 'fail' : 'queue';
}

/**
 * Requests waiting for a first render. A plain FIFO; `drain` empties it in one
 * step so a flush that itself re-queues (it cannot today, but a future engine
 * that renders asynchronously could) can never loop.
 */
export class ExportQueue {
  private pending: PendingExport[] = [];

  get size(): number {
    return this.pending.length;
  }

  push(request: PendingExport): void {
    this.pending.push(request);
  }

  /** Take everything queued and empty the queue, in that order. */
  drain(): readonly PendingExport[] {
    const queued = this.pending;
    this.pending = [];
    return queued;
  }
}
