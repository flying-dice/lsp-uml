/**
 * The webview half of the 3D view's message bridge.
 *
 * This is the *only* module in the 3D app that talks to the extension host
 * (CLAUDE.md boundary 3). Everything it sends and receives is defined by
 * `src/threeBridge/protocol.ts`; nothing here invents a message shape.
 *
 * The VS Code API object is a parameter rather than the `acquireVsCodeApi`
 * global, which is what makes the module testable under bare vitest with a
 * five-line fake (webview/three/src/bridge.test.ts) — the same arrangement
 * `webview/canvas/src/bridge.ts` uses, and for the same reason: the global may
 * only be called once per page.
 */

import type { ThreeInbound, ThreePersistedState } from '../../../src/threeBridge/protocol';
import {
  isThreeInbound,
  threeReadyMessage,
  threeRevealLocationMessage,
  threeStateChangedMessage,
} from '../../../src/threeBridge/protocol';
import type { SourceLocation } from '../../../src/ir';

/** The slice of `acquireVsCodeApi()` the 3D view uses. */
export interface VsCodeApi {
  postMessage(message: unknown): void;
  getState(): unknown;
  setState(state: unknown): void;
}

export interface ThreeBridge {
  /**
   * The state restored from `getState()` at construction. Empty when the view
   * is opening for the first time, or when the persisted blob is unrecognisable
   * (an older build's shape) — a bad restore must never stop the view booting.
   */
  readonly restored: ThreePersistedState;
  /** Validate an inbound `message` event payload; `undefined` if it is not ours. */
  accept(raw: unknown): ThreeInbound | undefined;
  /** Tell the host we are listening. The host answers with theme + scene. */
  ready(): void;
  /** Ask the host to open a source location in the editor. */
  revealLocation(location: SourceLocation): void;
  /**
   * Persist a state patch through `setState` and mirror it to the host. The
   * merge is shallow and drops `undefined` values.
   */
  persist(patch: Partial<ThreePersistedState>): ThreePersistedState;
}

export function createThreeBridge(api: VsCodeApi): ThreeBridge {
  let state = restoreState(api);

  return {
    get restored() {
      return state;
    },

    accept(raw: unknown): ThreeInbound | undefined {
      return isThreeInbound(raw) ? raw : undefined;
    },

    ready(): void {
      api.postMessage(threeReadyMessage());
    },

    revealLocation(location: SourceLocation): void {
      api.postMessage(threeRevealLocationMessage(location));
    },

    persist(patch: Partial<ThreePersistedState>): ThreePersistedState {
      const next: ThreePersistedState = { ...state };
      const merged: Record<string, unknown> = { ...next };
      for (const [key, value] of Object.entries(patch)) {
        if (value === undefined) {
          delete merged[key];
        } else {
          merged[key] = value;
        }
      }
      state = merged as ThreePersistedState;
      api.setState(state);
      api.postMessage(threeStateChangedMessage(state));
      return state;
    },
  };
}

/**
 * Read `getState()` and keep it only if it still looks like this build's shape.
 * A restore that does not match is discarded rather than trusted: the view must
 * still boot after an extension update replaced the bundle under a hidden tab.
 */
function restoreState(api: VsCodeApi): ThreePersistedState {
  let raw: unknown;
  try {
    raw = api.getState();
  } catch {
    return {};
  }
  if (typeof raw !== 'object' || raw === null) {
    return {};
  }
  const candidate = raw as Record<string, unknown>;
  const state: Record<string, unknown> = {};
  const camera = candidate.camera;
  if (
    typeof camera === 'object' &&
    camera !== null &&
    ['x', 'y', 'z'].every((axis) => Number.isFinite((camera as Record<string, unknown>)[axis]))
  ) {
    state.camera = camera;
  }
  if (typeof candidate.animating === 'boolean') {
    state.animating = candidate.animating;
  }
  return state as ThreePersistedState;
}
