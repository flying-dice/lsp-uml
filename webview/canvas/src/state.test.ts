import { describe, expect, it } from 'vitest';

import {
  callGraphMessage,
  modelMessage,
  requestExportMessage,
  themeMessage,
} from '../../../src/canvasBridge/protocol';
import {
  COMPLETENESS_FULL,
  createCallGraph,
  createModel,
  makeEntityId,
  makeParticipantId,
} from '../../../src/ir';
import type { CallGraph, UmlModel } from '../../../src/ir';
import { gridLayout, planLayout } from './graph';
import {
  INITIAL_STATE,
  initialState,
  isCollapsed,
  isEmpty,
  isSequence,
  prunePositions,
  reduce,
  withCollapsedToggled,
  withLayout,
  withPositions,
} from './state';

const URI = 'file:///work/src/library.ts';

function modelWith(names: readonly string[], members = 0): UmlModel {
  return createModel({
    entities: names.map((name) => ({
      id: makeEntityId(URI, name),
      name,
      qualifiedName: name,
      kind: 'class' as const,
      members: Array.from({ length: members }, (_, index) => ({
        name: `m${index}`,
        kind: 'method' as const,
        location: {
          uri: URI,
          range: { start: { line: index + 2, character: 2 }, end: { line: index + 2, character: 9 } },
        },
      })),
      location: {
        uri: URI,
        range: { start: { line: 0, character: 0 }, end: { line: 1, character: 0 } },
      },
      completeness: COMPLETENESS_FULL,
    })),
    meta: { generatedAt: '2026-08-30T00:00:00.000Z' },
  });
}

describe('reduce — model', () => {
  it('stores the model and its derived graph', () => {
    const next = reduce(INITIAL_STATE, modelMessage(modelWith(['Book', 'Shelf']), 1));
    expect(next.revision).toBe(1);
    expect(next.graph.nodes).toHaveLength(2);
    expect(isEmpty(next)).toBe(false);
  });

  it('ignores a model that is not newer than the one on screen', () => {
    // The panel answers `ready` with the current model *and* pushes on
    // `update`, so a canvas that becomes visible mid-harvest can genuinely see
    // these out of order (src/canvas/canvasPanel.ts:79-84).
    const shown = reduce(INITIAL_STATE, modelMessage(modelWith(['Book', 'Shelf']), 7));
    const stale = reduce(shown, modelMessage(modelWith(['Old']), 6));
    expect(stale).toBe(shown);
    const same = reduce(shown, modelMessage(modelWith(['Old']), 7));
    expect(same).toBe(shown);
  });

  it('accepts the next revision', () => {
    const shown = reduce(INITIAL_STATE, modelMessage(modelWith(['Book']), 7));
    const next = reduce(shown, modelMessage(modelWith(['Book', 'Shelf']), 8));
    expect(next.revision).toBe(8);
    expect(next.graph.nodes).toHaveLength(2);
  });

  it('keeps the theme across a model change', () => {
    const dark = reduce(INITIAL_STATE, themeMessage('high-contrast'));
    const next = reduce(dark, modelMessage(modelWith(['Book']), 1));
    expect(next.theme).toBe('high-contrast');
  });
});

describe('reduce — theme', () => {
  it('records the new theme kind', () => {
    expect(reduce(INITIAL_STATE, themeMessage('light')).theme).toBe('light');
    expect(reduce(INITIAL_STATE, themeMessage('high-contrast-light')).theme).toBe(
      'high-contrast-light',
    );
  });

  it('returns the same object when the theme did not actually change', () => {
    // Identity matters: `state` is a Svelte `$state` cell, and reassigning an
    // equal-but-new object would re-run every effect that reads it.
    const same = reduce(INITIAL_STATE, themeMessage(INITIAL_STATE.theme));
    expect(same).toBe(INITIAL_STATE);
  });

  it('leaves an already-delivered model alone', () => {
    const shown = reduce(INITIAL_STATE, modelMessage(modelWith(['Book']), 3));
    const themed = reduce(shown, themeMessage('light'));
    expect(themed.revision).toBe(3);
    expect(themed.graph).toBe(shown.graph);
  });
});

describe('isEmpty', () => {
  it('is true until the first diagram arrives', () => {
    expect(isEmpty(INITIAL_STATE)).toBe(true);
    expect(isEmpty(reduce(INITIAL_STATE, themeMessage('light')))).toBe(true);
    expect(isEmpty(reduce(INITIAL_STATE, modelMessage(modelWith([]), 1)))).toBe(false);
    expect(isEmpty(reduce(INITIAL_STATE, callGraphMessage(callGraph(), 1)))).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Card 28: the second kind of picture
// ---------------------------------------------------------------------------

const SERVICE = makeParticipantId(URI, 'LendingService');
const CATALOG = makeParticipantId(URI, 'Catalog');
const CHECKOUT = `${SERVICE}.checkout@3:2`;
const FIND = `${CATALOG}.find@9:2`;

function callGraph(): CallGraph {
  return createCallGraph({
    root: CHECKOUT,
    participants: [
      { id: SERVICE, name: 'LendingService', kind: 'entity', isExternal: false },
      { id: CATALOG, name: 'Catalog', kind: 'entity', isExternal: false },
    ],
    nodes: [
      { id: CHECKOUT, participantId: SERVICE, symbolName: 'checkout', isExternal: false },
      { id: FIND, participantId: CATALOG, symbolName: 'find', isExternal: false },
    ],
    calls: [{ from: CHECKOUT, to: FIND, depth: 1, order: 0 }],
    meta: { generatedAt: '2026-08-30T00:00:00.000Z', maxDepth: 3 },
  });
}

describe('reduce — callGraph', () => {
  it('stores the graph and its finished layout', () => {
    const next = reduce(INITIAL_STATE, callGraphMessage(callGraph(), 1));
    expect(next.revision).toBe(1);
    expect(next.kind).toBe('callgraph');
    expect(isSequence(next)).toBe(true);
    expect(next.sequence.lifelines).toHaveLength(2);
    expect(next.sequence.messages).toHaveLength(1);
  });

  it('never enters a layout phase — the geometry is already final', () => {
    // No elk on this path (decisions/14), so there is no window in which the
    // picture on screen is provisional and nothing to say "laying out…" about.
    expect(reduce(INITIAL_STATE, callGraphMessage(callGraph(), 1)).layout).toBe('idle');
  });

  it('ignores a graph that is not newer than the diagram on screen', () => {
    const shown = reduce(INITIAL_STATE, callGraphMessage(callGraph(), 5));
    expect(reduce(shown, callGraphMessage(callGraph(), 5))).toBe(shown);
    expect(reduce(shown, callGraphMessage(callGraph(), 4))).toBe(shown);
  });

  it('replaces a class diagram rather than sitting alongside it — one panel, one diagram', () => {
    const classDiagram = reduce(INITIAL_STATE, modelMessage(modelWith(['Book']), 1));
    const sequence = reduce(classDiagram, callGraphMessage(callGraph(), 2));
    expect(sequence.model).toBeUndefined();
    expect(sequence.graph.nodes).toEqual([]);
    expect(sequence.callGraph).toBeDefined();

    const backToClass = reduce(sequence, modelMessage(modelWith(['Book']), 3));
    expect(backToClass.callGraph).toBeUndefined();
    expect(backToClass.sequence.lifelines).toEqual([]);
    expect(isSequence(backToClass)).toBe(false);
  });

  it('shares the revision counter with models, so neither can overwrite the other late', () => {
    const sequence = reduce(INITIAL_STATE, callGraphMessage(callGraph(), 7));
    // A `model` message that lost the race must not win it now.
    expect(reduce(sequence, modelMessage(modelWith(['Book']), 6))).toBe(sequence);
  });

  it('keeps no node positions — there is no user-owned layout to keep', () => {
    const dragged = withPositions(reduce(INITIAL_STATE, modelMessage(modelWith(['Book']), 1)), {
      [makeEntityId(URI, 'Book')]: { x: 40, y: 80 },
    });
    expect(reduce(dragged, callGraphMessage(callGraph(), 2)).positions).toEqual({});
  });

  it('leaves the theme alone', () => {
    const light = reduce(INITIAL_STATE, themeMessage('light'));
    expect(reduce(light, callGraphMessage(callGraph(), 1)).theme).toBe('light');
  });
});

// ---------------------------------------------------------------------------
// Card 10: layout phase and collapse persistence
// ---------------------------------------------------------------------------

const BOOK = makeEntityId(URI, 'Book');

describe('reduce — layout phase', () => {
  it('starts idle and asks for a layout as soon as a model lands', () => {
    expect(INITIAL_STATE.layout).toBe('idle');
    expect(reduce(INITIAL_STATE, modelMessage(modelWith(['Book']), 1)).layout).toBe('laying-out');
  });

  it('draws a new model on the previous layout so nothing jumps to the origin', () => {
    // The whole point of pinning: an expansion re-sends the *enlarged* model,
    // and everything the user was already looking at must stay put while elk
    // places the newcomers (features/canvas-interaction.feature).
    const first = reduce(INITIAL_STATE, modelMessage(modelWith(['Book']), 1));
    const laid = withLayout(first, { [BOOK]: { x: 120, y: 240 } }, 'ready');

    const second = reduce(laid, modelMessage(modelWith(['Book', 'Shelf']), 2));
    const book = second.graph.nodes.find((node) => node.id === BOOK);
    expect(book?.position).toEqual({ x: 120, y: 240 });
    expect(second.layout).toBe('laying-out');
    // ...and the next plan pins Book and places Shelf alone.
    const plan = planLayout(second.graph, second.positions);
    expect(plan.mode).toBe('incremental');
    expect(plan.nodes).toHaveLength(1);
  });

  it('rebuilds the graph against the collapsed set the user restored', () => {
    const restored = initialState([BOOK]);
    const next = reduce(restored, modelMessage(modelWith(['Book'], 4), 1));
    const node = next.graph.nodes[0];
    expect(node?.data.collapsed).toBe(true);
    // The collapsed height is what elk is told about, so a restored-collapsed
    // canvas is laid out at the size it is actually drawn.
    expect(planLayout(next.graph).nodes[0]?.height).toBe(node?.height);
  });
});

describe('withLayout', () => {
  it('positions the graph, records the positions, and marks the phase ready', () => {
    const shown = reduce(INITIAL_STATE, modelMessage(modelWith(['Book']), 1));
    const laid = withLayout(shown, { [BOOK]: { x: 5, y: 6 } }, 'ready');
    expect(laid.layout).toBe('ready');
    expect(laid.layoutNote).toBeUndefined();
    expect(laid.positions).toEqual({ [BOOK]: { x: 5, y: 6 } });
    expect(laid.graph.nodes[0]?.position).toEqual({ x: 5, y: 6 });
  });

  it('keeps the reason when it had to fall back to the grid', () => {
    const shown = reduce(INITIAL_STATE, modelMessage(modelWith(['Book']), 1));
    const laid = withLayout(shown, gridLayout(shown.graph.nodes), 'fallback', 'no Worker');
    expect(laid.layout).toBe('fallback');
    expect(laid.layoutNote).toBe('no Worker');
  });
});

describe('withCollapsedToggled', () => {
  it('toggles one entity in and out of the collapsed set', () => {
    const shown = reduce(INITIAL_STATE, modelMessage(modelWith(['Book'], 3), 1));
    expect(isCollapsed(shown, BOOK)).toBe(false);

    const shut = withCollapsedToggled(shown, BOOK);
    expect(shut.collapsed).toEqual([BOOK]);
    expect(isCollapsed(shut, BOOK)).toBe(true);

    const open = withCollapsedToggled(shut, BOOK);
    expect(open.collapsed).toEqual([]);
  });

  it('shrinks the node without re-running layout or moving anything', () => {
    const shown = withLayout(
      reduce(INITIAL_STATE, modelMessage(modelWith(['Book'], 3), 1)),
      { [BOOK]: { x: 40, y: 80 } },
      'ready',
    );
    const shut = withCollapsedToggled(shown, BOOK);

    expect(shut.layout).toBe('ready');
    expect(shut.positions).toEqual(shown.positions);
    expect(shut.graph.nodes[0]?.position).toEqual({ x: 40, y: 80 });
    expect(shut.graph.nodes[0]?.height).toBeLessThan(shown.graph.nodes[0]?.height ?? 0);
  });

  it('still records the intent before any model has arrived', () => {
    const shut = withCollapsedToggled(INITIAL_STATE, BOOK);
    expect(shut.collapsed).toEqual([BOOK]);
    expect(shut.graph).toBe(INITIAL_STATE.graph);
  });

  it('survives into the next model, because collapse is by entity id', () => {
    const shut = withCollapsedToggled(
      reduce(INITIAL_STATE, modelMessage(modelWith(['Book'], 2), 1)),
      BOOK,
    );
    const next = reduce(shut, modelMessage(modelWith(['Book', 'Shelf'], 2), 2));
    expect(next.graph.nodes.find((node) => node.id === BOOK)?.data.collapsed).toBe(true);
    expect(next.graph.nodes.find((node) => node.id !== BOOK)?.data.collapsed).toBe(false);
  });
});

describe('initialState', () => {
  it('seeds the collapsed set from what the webview persisted', () => {
    expect(initialState([BOOK]).collapsed).toEqual([BOOK]);
    expect(INITIAL_STATE.collapsed).toEqual([]);
  });
});

/**
 * features/live-update.feature's `@canvas` scenario, and the half of it that is
 * decidable without a browser (boards/project-backlog/23).
 *
 * A session refresh is an *ordinary whole model* at revision + 1 — the host has
 * never been told where any node is, so it cannot send a delta. Keeping the
 * user's arrangement is therefore entirely this module's job.
 */
describe('canvas layout survives a session refresh', () => {
  const SHELF = makeEntityId(URI, 'Shelf');

  /** A canvas the user has laid out and then dragged. */
  function arranged() {
    const first = reduce(INITIAL_STATE, modelMessage(modelWith(['Book', 'Shelf']), 1));
    const laid = withLayout(first, { [BOOK]: { x: 0, y: 0 }, [SHELF]: { x: 300, y: 0 } }, 'ready');
    // The user drags Book far away. svelte-flow mutates its own node array, so
    // App.svelte hands the new positions back through `withPositions`.
    return withPositions(laid, { [BOOK]: { x: -400, y: 900 }, [SHELF]: { x: 300, y: 0 } });
  }

  it('keeps the positions of nodes that survive a refresh, dragged ones included', () => {
    const refreshed = reduce(arranged(), modelMessage(modelWith(['Book', 'Shelf']), 2));

    const book = refreshed.graph.nodes.find((node) => node.id === BOOK);
    expect(book?.position).toEqual({ x: -400, y: 900 });
    // And the layout pass has nothing left to do — every id was already placed.
    expect(planLayout(refreshed.graph, refreshed.positions).mode).toBe('none');
  });

  it('lays out only the entities the refresh added', () => {
    const refreshed = reduce(arranged(), modelMessage(modelWith(['Book', 'Shelf', 'Loan']), 2));

    const plan = planLayout(refreshed.graph, refreshed.positions);
    expect(plan.mode).toBe('incremental');
    expect(plan.nodes.map((node) => node.id)).toEqual([makeEntityId(URI, 'Loan')]);
    expect(Object.keys(plan.pinned).sort()).toEqual([BOOK, SHELF].sort());
  });

  it('drops the positions of entities the refresh deleted', () => {
    // A `positions` map that only grows would hold a deleted class's space
    // empty for the rest of the session, and pin coordinates nothing occupies.
    const refreshed = reduce(arranged(), modelMessage(modelWith(['Book']), 2));

    expect(Object.keys(refreshed.positions)).toEqual([BOOK]);
    expect(refreshed.positions[BOOK]).toEqual({ x: -400, y: 900 });
  });

  it('leaves the identity of `positions` alone when nothing was dropped', () => {
    const before = arranged();
    const after = reduce(before, modelMessage(modelWith(['Book', 'Shelf']), 2));
    expect(after.positions).toBe(before.positions);
  });

  it('prunePositions keeps only what the graph still has', () => {
    const graph = reduce(INITIAL_STATE, modelMessage(modelWith(['Book']), 1)).graph;
    expect(prunePositions({ [BOOK]: { x: 1, y: 2 }, gone: { x: 9, y: 9 } }, graph)).toEqual({
      [BOOK]: { x: 1, y: 2 },
    });
  });

  it('treats an export request as a question, not a state change', () => {
    const shown = reduce(INITIAL_STATE, modelMessage(modelWith(['Book']), 1));
    expect(reduce(shown, requestExportMessage('req-1', 'svg', 2))).toBe(shown);
  });
});
