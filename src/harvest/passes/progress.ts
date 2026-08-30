/**
 * The harvest's progress counter, shared by every pass.
 *
 * A harvest cannot know its total up front: the signature pass's size depends
 * on how many members the structural pass found bare, and the hierarchy pass's
 * on how many types it found at all. So the total is an estimate that
 * *sharpens*, and each pass calls {@link ProgressReporter.retotal} as it learns
 * its own size. Consumers must treat every event's `total` as current, not fixed
 * — `vscode.window.withProgress` renders that as steady motion rather than a bar
 * that lies.
 */

import type { HarvestProgress } from '../../ir/ports';

export interface ProgressReporter {
  readonly total: number;
  step(label: string): void;
  retotal(total: number): void;
}

export function makeProgressReporter(
  onProgress: ((progress: HarvestProgress) => void) | undefined,
  total: number,
): ProgressReporter {
  let completed = 0;
  let currentTotal = total;
  return {
    get total() {
      return currentTotal;
    },
    retotal(next: number) {
      currentTotal = Math.max(next, completed);
    },
    step(label: string) {
      completed += 1;
      onProgress?.({ completed, total: Math.max(currentTotal, completed), label });
    },
  };
}
