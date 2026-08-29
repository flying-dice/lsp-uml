/**
 * The canvas's state reducer: `(state, inbound message) -> state`.
 *
 * Pure, DOM-free, and the only place that decides what an inbound message does,
 * so the interesting behaviour is testable under bare vitest without booting
 * Svelte (webview/canvas/src/state.test.ts). `App.svelte` owns exactly one
 * `$state` cell holding a {@link CanvasState} and pipes every validated message
 * through {@link reduce}.
 *
 * ## Revisions
 *
 * `model` messages carry a monotonic revision (src/canvas/canvasPanel.ts:79-84).
 * A message whose revision is not strictly newer than the one on screen is
 * dropped. That is not paranoia: the panel answers `ready` with the current
 * model *and* pushes on `update`, so a canvas that becomes visible during a
 * re-harvest can legitimately receive the two out of order.
 */

import type { CanvasInbound, CanvasThemeKind } from '../../../src/canvasBridge/protocol';
import type { UmlModel } from '../../../src/ir';
import type { CanvasGraph } from './graph';
import { EMPTY_GRAPH, buildGraph } from './graph';

export interface CanvasState {
  /** The revision of the model on screen; -1 before anything has arrived. */
  readonly revision: number;
  readonly model: UmlModel | undefined;
  readonly graph: CanvasGraph;
  readonly theme: CanvasThemeKind;
}

/**
 * Before the host says otherwise, assume dark: the webview's own `--vscode-*`
 * variables already carry the real colours, so this only steers the handful of
 * decisions CSS cannot make, and dark is the majority default.
 */
export const INITIAL_STATE: CanvasState = {
  revision: -1,
  model: undefined,
  graph: EMPTY_GRAPH,
  theme: 'dark',
};

export function reduce(state: CanvasState, message: CanvasInbound): CanvasState {
  switch (message.type) {
    case 'theme':
      return message.kind === state.theme ? state : { ...state, theme: message.kind };
    case 'model':
      if (message.revision <= state.revision) {
        return state;
      }
      return {
        ...state,
        revision: message.revision,
        model: message.model,
        graph: buildGraph(message.model),
      };
  }
}

/** Has anything been delivered yet? Drives the "waiting for a model" empty state. */
export function isEmpty(state: CanvasState): boolean {
  return state.model === undefined;
}
