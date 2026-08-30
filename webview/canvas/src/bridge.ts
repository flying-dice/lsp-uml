/**
 * The webview half of the canvas message bridge.
 *
 * This is the *only* module in the canvas app that talks to the extension host
 * (CLAUDE.md boundary 3). Everything it sends and receives is defined by the
 * shared protocol in `src/canvasBridge/protocol.ts`; nothing here invents a
 * message shape of its own.
 *
 * The VS Code API object is taken as a parameter rather than reached for
 * through the `acquireVsCodeApi` global, which is what makes the whole module
 * testable under bare vitest with a five-line fake
 * (webview/canvas/src/bridge.test.ts). `main.ts` is the one place that calls
 * the global — and it may only be called once per page, which is the other
 * reason to acquire it exactly once at the top and inject it from there.
 */

import type {
  CanvasExportFormat,
  CanvasInbound,
  CanvasPersistedState,
} from '../../../src/canvasBridge/protocol';
import {
  expandCallMessage,
  expandEntityMessage,
  exportFailedMessage,
  exportResultMessage,
  isCanvasInbound,
  readyMessage,
  revealLocationMessage,
  stateChangedMessage,
} from '../../../src/canvasBridge/protocol';
import type { SourceLocation } from '../../../src/ir';

/** The slice of `acquireVsCodeApi()` the canvas uses. */
export interface VsCodeApi {
  postMessage(message: unknown): void;
  getState(): unknown;
  setState(state: unknown): void;
}

export interface CanvasBridge {
  /**
   * The state restored from `getState()` at construction. Empty when the webview
   * is opening for the first time, or when the persisted blob is unrecognisable
   * (an older build's shape) — a bad restore must never stop the canvas booting.
   */
  readonly restored: CanvasPersistedState;
  /** Validate an inbound `message` event payload; `undefined` if it is not ours. */
  accept(raw: unknown): CanvasInbound | undefined;
  /** Tell the host we are listening. The host answers with theme + model. */
  ready(): void;
  /** Ask the host to open a source location in the editor. */
  revealLocation(location: SourceLocation): void;
  /**
   * Ask the host to harvest this entity's file and merge the result into the
   * model — features/canvas-interaction.feature's "Pull in related types on
   * demand". The answer arrives as an ordinary `model` message at a new
   * revision, so nothing here has to wait for it.
   */
  expandEntity(entityId: string): void;
  /**
   * Ask the host to follow a call the walk stopped at and merge what it finds
   * into the sequence diagram — features/generate-sequence-diagram.feature's
   * "Expanding depth from within the diagram". The deeper graph arrives as an
   * ordinary `callGraph` message at a new revision.
   */
  expandCall(callNodeId: string, location: SourceLocation): void;
  /**
   * Answer a `requestExport` with the picture
   * (boards/project-backlog/11). `data` is SVG markup or base64 PNG; the host
   * turns it into bytes and runs the save dialog.
   */
  exportResult(requestId: string, format: CanvasExportFormat, data: string): void;
  /** Answer a `requestExport` that could not be served. Exactly one or the other. */
  exportFailed(requestId: string, message: string): void;
  /**
   * Persist a state patch through `setState` and mirror it to the host. The
   * merge is shallow and drops `undefined` values, so
   * `persist({ selectedEntityId: undefined })` clears the selection.
   */
  persist(patch: Partial<CanvasPersistedState>): CanvasPersistedState;
}

export function createBridge(api: VsCodeApi): CanvasBridge {
  let state = restoreState(api);

  return {
    get restored() {
      return state;
    },

    accept(raw: unknown): CanvasInbound | undefined {
      return isCanvasInbound(raw) ? raw : undefined;
    },

    ready(): void {
      api.postMessage(readyMessage());
    },

    revealLocation(location: SourceLocation): void {
      api.postMessage(revealLocationMessage(location));
    },

    expandEntity(entityId: string): void {
      api.postMessage(expandEntityMessage(entityId));
    },

    expandCall(callNodeId: string, location: SourceLocation): void {
      api.postMessage(expandCallMessage(callNodeId, location));
    },

    exportResult(requestId: string, format: CanvasExportFormat, data: string): void {
      api.postMessage(exportResultMessage(requestId, format, data));
    },

    exportFailed(requestId: string, message: string): void {
      api.postMessage(exportFailedMessage(requestId, message));
    },

    persist(patch: Partial<CanvasPersistedState>): CanvasPersistedState {
      const next: CanvasPersistedState = { ...state };
      const merged: Record<string, unknown> = { ...next };
      for (const [key, value] of Object.entries(patch)) {
        if (value === undefined) {
          delete merged[key];
        } else {
          merged[key] = value;
        }
      }
      state = merged as CanvasPersistedState;
      api.setState(state);
      api.postMessage(stateChangedMessage(state));
      return state;
    },
  };
}

/**
 * `getState()` returns whatever the previous incarnation of this webview wrote —
 * possibly from an older extension version. Anything unexpected is discarded
 * rather than trusted.
 */
function restoreState(api: VsCodeApi): CanvasPersistedState {
  const raw: unknown = api.getState();
  if (typeof raw !== 'object' || raw === null) {
    return {};
  }
  const candidate = raw as Record<string, unknown>;
  const restored: {
    viewport?: CanvasPersistedState['viewport'];
    selectedEntityId?: string;
    collapsedEntityIds?: readonly string[];
  } = {};

  const viewport = candidate.viewport;
  if (
    typeof viewport === 'object' &&
    viewport !== null &&
    isFiniteNumber((viewport as Record<string, unknown>).x) &&
    isFiniteNumber((viewport as Record<string, unknown>).y) &&
    isFiniteNumber((viewport as Record<string, unknown>).zoom)
  ) {
    restored.viewport = viewport as CanvasPersistedState['viewport'];
  }
  if (typeof candidate.selectedEntityId === 'string') {
    restored.selectedEntityId = candidate.selectedEntityId;
  }
  const collapsed = candidate.collapsedEntityIds;
  if (Array.isArray(collapsed) && collapsed.every((id) => typeof id === 'string')) {
    restored.collapsedEntityIds = collapsed as readonly string[];
  }
  return restored;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}
