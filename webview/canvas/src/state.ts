/**
 * The canvas's state: `(state, event) -> state`, all of it pure and DOM-free so
 * the interesting behaviour is testable under bare vitest without booting
 * Svelte (webview/canvas/src/state.test.ts). `App.svelte` owns exactly one
 * `$state` cell holding a {@link CanvasState} and pipes every validated message
 * — and every user gesture that changes the picture — through the functions
 * here.
 *
 * ## Revisions
 *
 * `model` messages carry a monotonic revision (src/canvas/canvasPanel.ts:79-84).
 * A message whose revision is not strictly newer than the one on screen is
 * dropped. That is not paranoia: the panel answers `ready` with the current
 * model *and* pushes on `update`, so a canvas that becomes visible during a
 * re-harvest can legitimately receive the two out of order. It is also what
 * makes "Expand Related Types" safe — the enlarged model comes back as an
 * ordinary `model` at revision + 1.
 *
 * ## Layout is a phase, not a value
 *
 * elk runs in a worker, so a new model is on screen *before* it is laid out.
 * {@link CanvasState.layout} names that gap so the UI can say "laying out…"
 * instead of flashing a pile of boxes at the origin: a new model is drawn on
 * the positions the previous layout produced (`positions`), which for a pure
 * expansion means every node the user was already looking at does not move at
 * all, and only the newcomers arrive when elk answers.
 *
 * ## Two kinds of picture (card 28)
 *
 * The canvas draws either a class diagram from a `UmlModel` or a sequence
 * diagram from a `CallGraph` (decisions/14-canvas-sequence-layout.md).
 * {@link CanvasState.kind} says which, and the two never coexist: a `callGraph`
 * message replaces whatever was on screen and vice versa, because one panel
 * shows one diagram. The revision counter is shared, so a late `model` can
 * never overwrite a newer sequence diagram.
 *
 * The sequence side has no layout *phase* at all — `sequenceLayout.ts` is a
 * pure function with no worker behind it, so the picture is finished the moment
 * the message is reduced.
 *
 * ## Collapse does not re-run layout
 *
 * Collapsing a node only ever makes it smaller, and the layout it sits in was
 * computed for the larger box — so the picture stays legible and nothing has to
 * move. Re-running elk on every collapse would rearrange the whole diagram
 * under the user's cursor for no gain. The collapsed set *is* fed into
 * {@link buildGraph} before a layout run, so a canvas restored with nodes
 * already collapsed is laid out at its real size.
 */

import type { CanvasInbound, CanvasThemeKind } from '../../../src/canvasBridge/protocol';
import type { CallGraph, UmlModel } from '../../../src/ir';
import type { CanvasGraph, XY } from './graph';
import { EMPTY_GRAPH, buildGraph, positionGraph } from './graph';
import type { SequenceLayout } from './sequenceLayout';
import { EMPTY_SEQUENCE_LAYOUT, buildSequenceLayout } from './sequenceLayout';

/**
 * - `idle` — nothing to lay out yet.
 * - `laying-out` — elk is working; the picture on screen is provisional.
 * - `ready` — elk placed everything on screen.
 * - `fallback` — elk could not run; the deterministic grid is what you see.
 */
export type LayoutPhase = 'idle' | 'laying-out' | 'ready' | 'fallback';

/** Which of the two diagrams the canvas is showing — see the header. */
export type CanvasKind = 'none' | 'model' | 'callgraph';

export interface CanvasState {
  /** The revision of the diagram on screen; -1 before anything has arrived. */
  readonly revision: number;
  readonly kind: CanvasKind;
  readonly model: UmlModel | undefined;
  readonly graph: CanvasGraph;
  /** The call graph on screen, when {@link CanvasState.kind} is `callgraph`. */
  readonly callGraph: CallGraph | undefined;
  /** Its finished geometry. Pure, synchronous, and never laid out by elk. */
  readonly sequence: SequenceLayout;
  readonly theme: CanvasThemeKind;
  /** Entity ids whose member compartment is hidden. Persisted across a hide. */
  readonly collapsed: readonly string[];
  /** The last layout's answer, keyed by node id. Seeds the next one's pinning. */
  readonly positions: Readonly<Record<string, XY>>;
  readonly layout: LayoutPhase;
  /** Why layout fell back, for the caveat list. Empty unless `layout` is `fallback`. */
  readonly layoutNote: string | undefined;
}

/**
 * Before the host says otherwise, assume dark: the webview's own `--vscode-*`
 * variables already carry the real colours, so this only steers the handful of
 * decisions CSS cannot make, and dark is the majority default.
 */
export function initialState(collapsed: readonly string[] = []): CanvasState {
  return {
    revision: -1,
    kind: 'none',
    model: undefined,
    graph: EMPTY_GRAPH,
    callGraph: undefined,
    sequence: EMPTY_SEQUENCE_LAYOUT,
    theme: 'dark',
    collapsed,
    positions: {},
    layout: 'idle',
    layoutNote: undefined,
  };
}

export const INITIAL_STATE: CanvasState = initialState();

export function reduce(state: CanvasState, message: CanvasInbound): CanvasState {
  switch (message.type) {
    case 'theme':
      return message.kind === state.theme ? state : { ...state, theme: message.kind };
    case 'requestExport':
      // Export is a question, not a state change: `App.svelte` answers it out
      // of the graph and the live node positions. Nothing here moves.
      return state;
    case 'model': {
      if (message.revision <= state.revision) {
        return state;
      }
      const graph = buildGraph(message.model, { collapsed: new Set(state.collapsed) });
      // Positions survive a whole-model refresh for every id that survived it
      // — features/live-update.feature's "nodes that still exist keep my
      // positions" (boards/project-backlog/23). Ids that vanished are dropped
      // rather than kept: a `positions` map that only ever grows would pin a
      // deleted class's coordinates for the rest of the session and, worse,
      // hold that space empty in every later `planLayout`.
      const positions = prunePositions(state.positions, graph);
      return {
        ...state,
        revision: message.revision,
        kind: 'model',
        model: message.model,
        // Draw on last known positions immediately; elk refines them next.
        graph: positionGraph(graph, positions),
        positions,
        // One panel shows one diagram: arriving here means any sequence diagram
        // that was on screen has been replaced, not hidden.
        callGraph: undefined,
        sequence: EMPTY_SEQUENCE_LAYOUT,
        layout: 'laying-out',
        layoutNote: undefined,
      };
    }
    case 'callGraph': {
      if (message.revision <= state.revision) {
        return state;
      }
      // No `laying-out` phase and no pinned positions: the geometry is a pure
      // function of the graph (decisions/14), so the same graph always redraws
      // identically and there is nothing for the user to have moved.
      return {
        ...state,
        revision: message.revision,
        kind: 'callgraph',
        callGraph: message.graph,
        sequence: buildSequenceLayout(message.graph),
        model: undefined,
        graph: EMPTY_GRAPH,
        positions: {},
        layout: 'idle',
        layoutNote: undefined,
      };
    }
  }
}

/** Keep only the positions of nodes `graph` still has. */
export function prunePositions(
  positions: Readonly<Record<string, XY>>,
  graph: CanvasGraph,
): Readonly<Record<string, XY>> {
  const alive: Record<string, XY> = {};
  let dropped = false;
  for (const node of graph.nodes) {
    const at = positions[node.id];
    if (at !== undefined) {
      alive[node.id] = at;
    }
  }
  for (const id of Object.keys(positions)) {
    if (alive[id] === undefined) {
      dropped = true;
      break;
    }
  }
  return dropped ? alive : positions;
}

/**
 * Record where the nodes actually are, after the user dragged them.
 *
 * This is the other half of "the canvas keeps my layout": svelte-flow owns the
 * node array and mutates a node's `position` in place on a drag, so without
 * this the session's next refresh would pin every node to where *elk* last put
 * it and quietly undo the user's arrangement. `graph` is deliberately left
 * alone — the nodes are already where they are on screen, and re-seeding
 * svelte-flow's array from a rebuilt graph mid-interaction would fight the
 * user's cursor.
 */
export function withPositions(
  state: CanvasState,
  positions: Readonly<Record<string, XY>>,
): CanvasState {
  return { ...state, positions };
}

/** Apply a finished layout. `positions` is the whole picture, pinned included. */
export function withLayout(
  state: CanvasState,
  positions: Readonly<Record<string, XY>>,
  phase: 'ready' | 'fallback',
  note?: string,
): CanvasState {
  return {
    ...state,
    graph: positionGraph(state.graph, positions),
    positions,
    layout: phase,
    layoutNote: phase === 'fallback' ? note : undefined,
  };
}

/**
 * Toggle one node's member compartment. Rebuilds the graph so the node's box
 * shrinks or grows, and re-uses the positions already on screen — see the
 * header for why this deliberately does not re-run elk.
 */
export function withCollapsedToggled(state: CanvasState, entityId: string): CanvasState {
  const collapsed = state.collapsed.includes(entityId)
    ? state.collapsed.filter((id) => id !== entityId)
    : [...state.collapsed, entityId];

  if (state.model === undefined) {
    return { ...state, collapsed };
  }

  const graph = buildGraph(state.model, { collapsed: new Set(collapsed) });
  return { ...state, collapsed, graph: positionGraph(graph, state.positions) };
}

export function isCollapsed(state: CanvasState, entityId: string): boolean {
  return state.collapsed.includes(entityId);
}

/** Has anything been delivered yet? Drives the "waiting for a diagram" empty state. */
export function isEmpty(state: CanvasState): boolean {
  return state.kind === 'none';
}

/** Is the canvas showing a sequence diagram? Routes `App.svelte`'s two views. */
export function isSequence(state: CanvasState): boolean {
  return state.kind === 'callgraph';
}
