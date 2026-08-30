/**
 * The frame loop's state machine — the part of the 3D view that decides whether
 * the GPU is doing work.
 *
 * Worth testing precisely because it is invisible: every failure mode here is
 * "the picture looks right and the fan is on".
 */

import { describe, expect, it } from 'vitest';

import { createRenderLoop } from './renderLoop';

/** A `requestAnimationFrame` that runs when told to, so time is a variable. */
function manualScheduler() {
  const queue: (() => void)[] = [];
  return {
    schedule: (callback: () => void) => {
      queue.push(callback);
    },
    /** Run every frame currently queued. Returns how many ran. */
    flush(): number {
      const pending = queue.splice(0);
      for (const callback of pending) {
        callback();
      }
      return pending.length;
    },
    get pending(): number {
      return queue.length;
    },
  };
}

describe('createRenderLoop', () => {
  it('draws frames while the frame callback asks for more', () => {
    const scheduler = manualScheduler();
    let frames = 0;
    const loop = createRenderLoop({
      schedule: scheduler.schedule,
      frame: () => {
        frames += 1;
        return frames < 3;
      },
    });

    loop.start();
    scheduler.flush();
    scheduler.flush();
    scheduler.flush();

    expect(frames).toBe(3);
    expect(loop.running).toBe(false);
    // Nothing left queued: the loop wound itself down rather than spinning.
    expect(scheduler.pending).toBe(0);
  });

  it('stops scheduling the moment nothing is animating', () => {
    const scheduler = manualScheduler();
    const loop = createRenderLoop({ schedule: scheduler.schedule, frame: () => false });
    loop.start();
    scheduler.flush();
    expect(scheduler.pending).toBe(0);
    expect(loop.running).toBe(false);
  });

  it('is idempotent: a second start does not double the frame rate', () => {
    const scheduler = manualScheduler();
    let frames = 0;
    const loop = createRenderLoop({
      schedule: scheduler.schedule,
      frame: () => {
        frames += 1;
        return true;
      },
    });

    loop.start();
    loop.start();
    loop.start();
    expect(scheduler.flush()).toBe(1);
    expect(frames).toBe(1);
  });

  it('restarts after it has wound down', () => {
    const scheduler = manualScheduler();
    let keepGoing = false;
    const loop = createRenderLoop({ schedule: scheduler.schedule, frame: () => keepGoing });

    loop.start();
    scheduler.flush();
    expect(loop.running).toBe(false);

    keepGoing = true;
    loop.start();
    expect(loop.running).toBe(true);
    expect(scheduler.pending).toBe(1);
  });

  it('stops on request, even from inside a frame', () => {
    const scheduler = manualScheduler();
    let frames = 0;
    const loop = createRenderLoop({
      schedule: scheduler.schedule,
      frame: () => {
        frames += 1;
        loop.stop();
        return true;
      },
    });

    loop.start();
    scheduler.flush();
    // The frame that was already queued ran; the next one was not scheduled.
    scheduler.flush();
    expect(frames).toBe(1);
    expect(loop.running).toBe(false);
  });

  it('drops a frame that was queued before a stop', () => {
    // The tab went away between one frame and the next.
    const scheduler = manualScheduler();
    let frames = 0;
    const loop = createRenderLoop({
      schedule: scheduler.schedule,
      frame: () => {
        frames += 1;
        return true;
      },
    });
    loop.start();
    loop.stop();
    scheduler.flush();
    expect(frames).toBe(0);
  });

  it('never schedules a frame when it cannot run — no WebGL, no work', () => {
    const scheduler = manualScheduler();
    let frames = 0;
    const loop = createRenderLoop({
      schedule: scheduler.schedule,
      canRun: () => false,
      frame: () => {
        frames += 1;
        return true;
      },
    });

    loop.start();
    expect(loop.running).toBe(false);
    expect(scheduler.pending).toBe(0);
    expect(frames).toBe(0);
  });

  it('starts once WebGL becomes available', () => {
    const scheduler = manualScheduler();
    let ready = false;
    const loop = createRenderLoop({
      schedule: scheduler.schedule,
      canRun: () => ready,
      frame: () => false,
    });
    loop.start();
    expect(loop.running).toBe(false);
    ready = true;
    loop.start();
    expect(loop.running).toBe(true);
  });
});
