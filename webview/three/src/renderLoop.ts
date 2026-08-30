/**
 * The animation loop, as a small state machine rather than three module-level
 * `let`s tangled through ./main.ts's event handlers.
 *
 * The loop is deliberately *self-stopping*: a frame reports whether there is
 * any reason to draw another, and when there is not, the loop ends instead of
 * spinning `requestAnimationFrame` on a still picture. A backgrounded or
 * paused 3D view must cost no frames (decisions/16, "Consequences"), and the
 * bug this shape prevents is the one where a `stop` gets missed and the GPU
 * quietly runs for the rest of the session.
 *
 * `schedule` is injectable so the whole thing is testable without a browser
 * (./renderLoop.test.ts) — the only reason it is a parameter.
 */

export interface RenderLoop {
  /** Draw frames until {@link RenderLoopOptions.frame} says to stop. Idempotent. */
  start(): void;
  /** Stop after the current frame. Idempotent, and safe from inside a frame. */
  stop(): void;
  /** Whether frames are currently scheduled. */
  readonly running: boolean;
}

export interface RenderLoopOptions {
  /**
   * Draw one frame. Return `true` to keep the loop going — because something is
   * animating, or the user is dragging — and `false` to let it wind down.
   */
  frame(): boolean;
  /** `requestAnimationFrame`, or a fake in a test. */
  schedule?: (callback: () => void) => void;
  /**
   * Called before every `start`. `false` refuses to start at all, which is how
   * a window with no WebGL context never schedules a frame it cannot draw.
   */
  canRun?: () => boolean;
}

export function createRenderLoop(options: RenderLoopOptions): RenderLoop {
  const schedule = options.schedule ?? ((callback: () => void) => requestAnimationFrame(callback));
  const canRun = options.canRun ?? (() => true);
  let running = false;

  function tick(): void {
    if (!running) {
      return;
    }
    if (options.frame()) {
      schedule(tick);
    } else {
      running = false;
    }
  }

  return {
    get running(): boolean {
      return running;
    },
    start(): void {
      if (running || !canRun()) {
        return;
      }
      running = true;
      schedule(tick);
    },
    stop(): void {
      running = false;
    },
  };
}
