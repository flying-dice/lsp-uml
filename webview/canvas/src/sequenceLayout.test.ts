/**
 * The sequence layout, under bare vitest
 * (decisions/14-canvas-sequence-layout.md).
 *
 * Everything that decides what a sequence diagram *looks like* is in
 * `./sequenceLayout.ts` and is a pure function of a `CallGraph`, so this file is
 * where the picture is actually pinned down: which column a participant gets,
 * which row a message gets, how tall a self-call's row is, where an activation
 * bar starts and stops, and what the top bar is allowed to claim.
 *
 * The five shapes the renderer has to survive each get their own block —
 * nesting, recursion, truncation, externals, empty — because each is a
 * *different* honesty requirement in
 * features/generate-sequence-diagram.feature rather than a variation on one.
 */

import { describe, expect, it } from 'vitest';

import type {
  Call,
  CallGraph,
  CallNode,
  CallParticipant,
  CreateCallGraphInput,
  SourceLocation,
} from '../../../src/ir';
import { createCallGraph, makeExternalParticipantId, makeParticipantId } from '../../../src/ir';
import {
  ACTIVATION_NEST_OFFSET,
  ACTIVATION_WIDTH,
  BOTTOM_PADDING,
  EMPTY_SEQUENCE_LAYOUT,
  FIRST_ROW_OFFSET,
  HEADER_HEIGHT,
  MIN_COLUMN_GAP,
  ROW_HEIGHT,
  SELF_LABEL_GAP,
  SELF_LOOP_WIDTH,
  SELF_ROW_EXTRA,
  buildSequenceLayout,
  lifelineWidth,
  messageId,
  messageLabelWidth,
  messageWidth,
  planActivations,
  planColumns,
  sequenceCaveats,
  sourceAnchorId,
  targetAnchorId,
} from './sequenceLayout';

// ---------------------------------------------------------------------------
// Fixture builders — a miniature of the corpus's lending domain
// ---------------------------------------------------------------------------

const SERVICE_URI = 'file:///work/src/services/lendingService.ts';
const CATALOG_URI = 'file:///work/src/services/catalog.ts';

const SERVICE = makeParticipantId(SERVICE_URI, 'LendingService');
const CATALOG = makeParticipantId(CATALOG_URI, 'Catalog');
const STORE = makeParticipantId(CATALOG_URI, 'Store');
const DATE = makeExternalParticipantId('Date');

function at(uri: string, line: number): SourceLocation {
  return { uri, range: { start: { line, character: 2 }, end: { line, character: 10 } } };
}

function participant(
  id: string,
  name: string,
  overrides: Partial<CallParticipant> = {},
): CallParticipant {
  return {
    id,
    name,
    kind: 'entity',
    isExternal: false,
    location: at(SERVICE_URI, 1),
    ...overrides,
  };
}

function node(
  id: string,
  participantId: string,
  symbolName: string,
  overrides: Partial<CallNode> = {},
): CallNode {
  return {
    id,
    participantId,
    symbolName,
    isExternal: false,
    location: at(SERVICE_URI, 3),
    ...overrides,
  };
}

function call(
  from: string,
  to: string,
  depth: number,
  order: number,
  overrides: Partial<Call> = {},
): Call {
  return { from, to, depth, order, ...overrides };
}

const CHECKOUT = `${SERVICE}.checkout@10:2`;
const FIND = `${CATALOG}.find@4:2`;
const GET = `${STORE}.get@9:2`;
const SAVE = `${SERVICE}.save@30:2`;
const SET_DATE = `${DATE}.setDate`;

/**
 * `checkout → find → get`, then `checkout → save` — the collaboration the
 * corpus actually produces, and the one the PlantUML golden files use.
 */
function checkoutGraph(overrides: Partial<CreateCallGraphInput> = {}): CallGraph {
  return createCallGraph({
    root: CHECKOUT,
    participants: [
      participant(SERVICE, 'LendingService'),
      participant(CATALOG, 'Catalog'),
      participant(STORE, 'Store'),
    ],
    nodes: [
      node(CHECKOUT, SERVICE, 'checkout'),
      node(FIND, CATALOG, 'find'),
      node(GET, STORE, 'get'),
      node(SAVE, SERVICE, 'save'),
    ],
    calls: [
      call(CHECKOUT, FIND, 1, 0, { callSite: at(SERVICE_URI, 12) }),
      call(FIND, GET, 2, 1, { callSite: at(CATALOG_URI, 6) }),
      call(CHECKOUT, SAVE, 1, 2, { callSite: at(SERVICE_URI, 14) }),
    ],
    meta: { generatedAt: '2026-08-30T00:00:00.000Z', maxDepth: 3 },
    ...overrides,
  });
}

// ---------------------------------------------------------------------------
// Columns and rows
// ---------------------------------------------------------------------------

describe('columns', () => {
  it('places lifelines in first-use order, left to right', () => {
    const layout = buildSequenceLayout(checkoutGraph());
    expect(layout.lifelines.map((lifeline) => lifeline.name)).toEqual([
      'LendingService',
      'Catalog',
      'Store',
    ]);
    expect(layout.lifelines.map((lifeline) => lifeline.column)).toEqual([0, 1, 2]);
  });

  it('orders by first *use*, not by the order the participants happen to be listed in', () => {
    // The same guarantee `participantsInFirstUseOrder` gives the PlantUML
    // emitter, so the two renderers cannot disagree about reading order.
    const shuffled = checkoutGraph({
      participants: [
        participant(STORE, 'Store'),
        participant(CATALOG, 'Catalog'),
        participant(SERVICE, 'LendingService'),
      ],
    });
    expect(buildSequenceLayout(shuffled).lifelines.map((l) => l.name)).toEqual([
      'LendingService',
      'Catalog',
      'Store',
    ]);
  });

  it('marks the root’s own lifeline, and only that one', () => {
    const layout = buildSequenceLayout(checkoutGraph());
    expect(layout.lifelines.filter((lifeline) => lifeline.isRoot).map((l) => l.name)).toEqual([
      'LendingService',
    ]);
  });

  it('gives every lifeline the full diagram height so the stems reach the bottom', () => {
    const layout = buildSequenceLayout(checkoutGraph());
    for (const lifeline of layout.lifelines) {
      expect(lifeline.height).toBe(layout.height);
    }
  });

  it('puts the stem at the centre of the box, in flow coordinates', () => {
    const layout = buildSequenceLayout(checkoutGraph());
    for (const lifeline of layout.lifelines) {
      expect(lifeline.centerX).toBe(Math.round(lifeline.x + lifeline.width / 2));
    }
  });

  it('never overlaps two boxes', () => {
    const layout = buildSequenceLayout(checkoutGraph());
    for (let index = 1; index < layout.lifelines.length; index += 1) {
      const left = layout.lifelines[index - 1];
      const right = layout.lifelines[index];
      expect(right?.x ?? 0).toBeGreaterThanOrEqual((left?.x ?? 0) + (left?.width ?? 0));
    }
  });
});

describe('planColumns', () => {
  it('starts every gap at the minimum when nothing needs more room', () => {
    const { x, centerX, total } = planColumns([100, 100, 100], []);
    expect(x).toEqual([0, 100 + MIN_COLUMN_GAP, 2 * (100 + MIN_COLUMN_GAP)]);
    expect(centerX[0]).toBe(50);
    expect(total).toBe(2 * (100 + MIN_COLUMN_GAP) + 100);
  });

  it('widens a gap so a message label fits between the two stems', () => {
    const tight = planColumns([100, 100], []);
    const wide = planColumns([100, 100], [{ from: 0, to: 1, width: 400 }]);
    const distance = (plan: ReturnType<typeof planColumns>): number =>
      (plan.centerX[1] ?? 0) - (plan.centerX[0] ?? 0);
    expect(distance(tight)).toBeLessThan(400);
    expect(distance(wide)).toBeGreaterThanOrEqual(399);
  });

  it('spreads a long-range requirement across the gaps it crosses', () => {
    const plan = planColumns([80, 80, 80], [{ from: 0, to: 2, width: 600 }]);
    const first = (plan.x[1] ?? 0) - (plan.x[0] ?? 0) - 80;
    const second = (plan.x[2] ?? 0) - (plan.x[1] ?? 0) - 80;
    // Evenly, rather than dumping the whole deficit on the first gap.
    expect(Math.abs(first - second)).toBeLessThan(2);
  });

  it('never breaks a short span while satisfying a long one', () => {
    // The reason requirements are applied in order of increasing span: gaps
    // only ever grow, so a shorter distance is monotone in a longer one's fix.
    const plan = planColumns(
      [60, 60, 60, 60],
      [
        { from: 0, to: 1, width: 300 },
        { from: 0, to: 3, width: 900 },
        { from: 2, to: 3, width: 250 },
      ],
    );
    expect((plan.centerX[1] ?? 0) - (plan.centerX[0] ?? 0)).toBeGreaterThanOrEqual(299);
    expect((plan.centerX[3] ?? 0) - (plan.centerX[2] ?? 0)).toBeGreaterThanOrEqual(249);
    expect((plan.centerX[3] ?? 0) - (plan.centerX[0] ?? 0)).toBeGreaterThanOrEqual(899);
  });

  it('ignores a requirement that spans no gap at all', () => {
    expect(planColumns([100], [{ from: 0, to: 0, width: 9_000 }]).total).toBe(100);
  });

  it('handles no columns', () => {
    expect(planColumns([], [])).toEqual({ x: [], centerX: [], total: 0 });
  });
});

describe('sizing', () => {
  it('sizes a lifeline from its name, clamped at both ends', () => {
    expect(lifelineWidth(participant(SERVICE, 'A'))).toBe(116);
    expect(lifelineWidth(participant(SERVICE, 'A'.repeat(200)))).toBe(260);
    expect(lifelineWidth(participant(SERVICE, 'LendingService'))).toBeGreaterThan(116);
  });

  it('reserves width for the «external» stereotype even on a short name', () => {
    const short = participant(DATE, 'Fs', { kind: 'external', isExternal: true });
    expect(lifelineWidth(short)).toBe(lifelineWidth(participant(DATE, 'Fs')));
  });

  it('sizes a message from its label plus arrowhead room', () => {
    expect(messageWidth('find', true)).toBeGreaterThan(messageWidth('find', false));
    expect(messageWidth('aVeryLongMethodName', true)).toBeGreaterThan(messageWidth('go', true));
  });
});

describe('rows', () => {
  it('numbers messages from 1, in call order — PlantUML’s `autonumber`', () => {
    const layout = buildSequenceLayout(checkoutGraph());
    expect(layout.messages.map((message) => message.number)).toEqual([1, 2, 3]);
    expect(layout.messages.map((message) => message.label)).toEqual(['find', 'get', 'save']);
  });

  it('reads depth-first, because that is how a sequence diagram reads', () => {
    // `find`'s own call comes before `checkout → save`, which is what the
    // harvest's pre-order `Call.order` already encodes.
    const layout = buildSequenceLayout(checkoutGraph());
    expect(layout.messages.map((m) => `${m.label}`)).toEqual(['find', 'get', 'save']);
  });

  it('sorts by Call.order rather than trusting array position', () => {
    const scrambled = checkoutGraph({
      calls: [
        call(CHECKOUT, SAVE, 1, 2),
        call(CHECKOUT, FIND, 1, 0),
        call(FIND, GET, 2, 1),
      ],
    });
    expect(buildSequenceLayout(scrambled).messages.map((m) => m.label)).toEqual([
      'find',
      'get',
      'save',
    ]);
  });

  it('spaces rows one ROW_HEIGHT apart below the header', () => {
    const layout = buildSequenceLayout(checkoutGraph());
    expect(layout.messages[0]?.y).toBe(HEADER_HEIGHT + FIRST_ROW_OFFSET);
    expect((layout.messages[1]?.y ?? 0) - (layout.messages[0]?.y ?? 0)).toBe(ROW_HEIGHT);
  });

  it('gives the diagram room below the last message', () => {
    // Three rows, the last of which is `checkout → save` on one lifeline and
    // therefore a taller self-row.
    const layout = buildSequenceLayout(checkoutGraph());
    expect(layout.height).toBe(
      HEADER_HEIGHT + FIRST_ROW_OFFSET + 3 * ROW_HEIGHT + SELF_ROW_EXTRA + BOTTOM_PADDING,
    );
  });

  it('points a message right, left, or back at its own lifeline', () => {
    const layout = buildSequenceLayout(checkoutGraph());
    expect(layout.messages.map((m) => m.direction)).toEqual(['right', 'right', 'self']);
  });

  it('reads a call back towards an earlier column as leftward', () => {
    const backwards = checkoutGraph({
      calls: [
        call(CHECKOUT, FIND, 1, 0),
        call(FIND, GET, 2, 1),
        call(GET, FIND, 3, 2),
      ],
    });
    expect(buildSequenceLayout(backwards).messages.map((m) => m.direction)).toEqual([
      'right',
      'right',
      'left',
    ]);
  });
});

// ---------------------------------------------------------------------------
// Nesting and activations
// ---------------------------------------------------------------------------

describe('activations', () => {
  it('activates the root for the whole diagram', () => {
    const layout = buildSequenceLayout(checkoutGraph());
    const service = layout.lifelines.find((l) => l.id === SERVICE);
    const root = service?.activations.find((a) => a.nodeId === CHECKOUT);
    expect(root).toBeDefined();
    expect(root?.startRow).toBe(0);
    expect(root?.endRow).toBe(2);
  });

  it('spans a callee from its own message to the last message of its subtree', () => {
    const layout = buildSequenceLayout(checkoutGraph());
    const catalog = layout.lifelines.find((l) => l.id === CATALOG);
    const find = catalog?.activations.find((a) => a.nodeId === FIND);
    // `find` is invoked at row 0 and its only child is row 1.
    expect(find?.startRow).toBe(0);
    expect(find?.endRow).toBe(1);
  });

  it('closes a leaf callee on its own row', () => {
    const layout = buildSequenceLayout(checkoutGraph());
    const store = layout.lifelines.find((l) => l.id === STORE);
    const get = store?.activations.find((a) => a.nodeId === GET);
    expect(get?.startRow).toBe(1);
    expect(get?.endRow).toBe(1);
  });

  it('steps a nested activation right when it is on the same lifeline', () => {
    // `LendingService.checkout` calls `LendingService.save`: two bars on one
    // stem, and the inner one has to be visible beside the outer one.
    const layout = buildSequenceLayout(checkoutGraph());
    const service = layout.lifelines.find((l) => l.id === SERVICE);
    const save = service?.activations.find((a) => a.nodeId === SAVE);
    expect(save?.nest).toBe(1);
    expect(save?.offset).toBe(ACTIVATION_NEST_OFFSET);
    expect(service?.activations.find((a) => a.nodeId === CHECKOUT)?.offset).toBe(0);
  });

  it('does not activate a call the walk never followed', () => {
    // `recursion` and `truncated` both mean "we stopped here"; drawing an
    // activation bar would claim work we never saw.
    const graph = checkoutGraph({
      calls: [call(CHECKOUT, FIND, 1, 0, { marker: 'truncated' })],
    });
    const layout = buildSequenceLayout(graph);
    const catalog = layout.lifelines.find((l) => l.id === CATALOG);
    expect(catalog?.activations).toEqual([]);
  });

  it('derives nesting from the caller, not from Call.depth', () => {
    // After a merge, depths are rebased (src/ir/callGraph.ts) — the caller is
    // the fact that survives, so the scan matches on it.
    const spans = planActivations(
      'root',
      [
        call('root', 'a', 99, 0),
        call('a', 'b', 4, 1),
        call('root', 'c', 1, 2),
      ],
      (id) => id,
    );
    const byNode = new Map(spans.map((span) => [span.nodeId, span]));
    expect(byNode.get('a')?.endRow).toBe(1);
    expect(byNode.get('b')?.endRow).toBe(1);
    expect(byNode.get('c')?.startRow).toBe(2);
  });

  it('produces nothing for a graph with no calls', () => {
    expect(planActivations('root', [], () => 'p')).toEqual([]);
  });

  it('gives an activation a positive height so it is drawable', () => {
    const layout = buildSequenceLayout(checkoutGraph());
    for (const lifeline of layout.lifelines) {
      for (const activation of lifeline.activations) {
        expect(activation.height).toBeGreaterThan(0);
      }
    }
  });
});

// ---------------------------------------------------------------------------
// Recursion
// ---------------------------------------------------------------------------

describe('recursion', () => {
  const SAVE_SELF = SAVE;
  const recursive = (): CallGraph =>
    checkoutGraph({
      calls: [
        call(CHECKOUT, SAVE_SELF, 1, 0, { callSite: at(SERVICE_URI, 14) }),
        call(SAVE_SELF, SAVE_SELF, 2, 1, { marker: 'recursion', callSite: at(SERVICE_URI, 33) }),
      ],
    });

  it('draws a self-message as a loop on one lifeline', () => {
    const layout = buildSequenceLayout(recursive());
    const self = layout.messages[1];
    expect(self?.direction).toBe('self');
    expect(self?.fromLifelineId).toBe(self?.toLifelineId);
  });

  it('gives a self-message a taller row so the loop does not sit on the next arrow', () => {
    const layout = buildSequenceLayout(recursive());
    const self = layout.messages[1];
    expect(self?.returnY).toBe((self?.y ?? 0) + SELF_ROW_EXTRA);
    // Both rows are self-messages here (`checkout → save` and `save → save`),
    // so both are taller.
    expect(layout.height).toBe(
      HEADER_HEIGHT + FIRST_ROW_OFFSET + 2 * (ROW_HEIGHT + SELF_ROW_EXTRA) + BOTTOM_PADDING,
    );
  });

  it('keeps the marker on the message so the view can annotate it', () => {
    expect(buildSequenceLayout(recursive()).messages[1]?.marker).toBe('recursion');
    expect(buildSequenceLayout(recursive()).summary.recursiveCalls).toBe(1);
  });

  it('anchors the loop’s two ends at different heights on the same stem', () => {
    const layout = buildSequenceLayout(recursive());
    const lifeline = layout.lifelines.find((l) => l.id === SERVICE);
    const source = lifeline?.anchors.find((a) => a.id === sourceAnchorId(1));
    const target = lifeline?.anchors.find((a) => a.id === targetAnchorId(1));
    expect(source?.y).toBeLessThan(target?.y ?? 0);
  });
});

// ---------------------------------------------------------------------------
// Where a self-message's label goes (boards/project-backlog/33)
// ---------------------------------------------------------------------------

/**
 * The bug this block exists for: a self-message has no midpoint. "The middle of
 * the message" is the stem it left from, which is where the activation bar is,
 * so a long label centred there ran back *under* its own bar and was clipped by
 * it — caught on the `emitSequenceDiagram` walk while composing card 32's
 * gallery, and rejected from it.
 *
 * The label is therefore parked past the loop, and the two things that has to
 * be true of are asserted here in geometry rather than in pixels: the box
 * starts clear of the bar, and the column pitch was widened to hold it so it
 * does not simply run into the next lifeline instead.
 */
describe('self-message labels', () => {
  /** Long enough that half of it is wider than the loop it would centre on. */
  const LONG_NAME = 'reconcileOutstandingLoansForMember';
  const LONG = `${SERVICE}.${LONG_NAME}@40:2`;
  const LONG_ON_CATALOG = `${CATALOG}.${LONG_NAME}@40:2`;

  /** `checkout` calls a long-named method on its own lifeline. */
  const longSelfCall = (marker?: Call['marker']): CallGraph =>
    checkoutGraph({
      nodes: [
        node(CHECKOUT, SERVICE, 'checkout'),
        node(FIND, CATALOG, 'find'),
        node(GET, STORE, 'get'),
        node(LONG, SERVICE, LONG_NAME),
      ],
      calls: [
        call(CHECKOUT, LONG, 1, 0, {
          callSite: at(SERVICE_URI, 14),
          ...(marker === undefined ? {} : { marker }),
        }),
      ],
    });

  /** The label box in lifeline coordinates — what the edge component draws. */
  function labelBox(
    layout: ReturnType<typeof buildSequenceLayout>,
    row: number,
  ): { readonly left: number; readonly right: number } {
    const message = layout.messages[row] as (typeof layout.messages)[number];
    const stem =
      layout.lifelines.find((lifeline) => lifeline.id === message.fromLifelineId)?.centerX ?? 0;
    const centre = stem + message.labelDx;
    return { left: centre - message.labelWidth / 2, right: centre + message.labelWidth / 2 };
  }

  /** The right-hand edge of the widest activation bar on one lifeline. */
  function activationRight(
    layout: ReturnType<typeof buildSequenceLayout>,
    lifelineId: string,
  ): number {
    const lifeline = layout.lifelines.find((each) => each.id === lifelineId);
    const offset = Math.max(0, ...(lifeline?.activations ?? []).map((each) => each.offset));
    return (lifeline?.centerX ?? 0) + offset + ACTIVATION_WIDTH / 2;
  }

  it('keeps the label box clear of the activation bar it would otherwise sit on', () => {
    const layout = buildSequenceLayout(longSelfCall());
    // The reproduction: centred on the loop, `labelDx` would be SELF_LOOP_WIDTH
    // and the box would reach back past the stem by more than a hundred pixels.
    expect((layout.messages[0]?.labelWidth ?? 0) / 2).toBeGreaterThan(SELF_LOOP_WIDTH);
    expect(labelBox(layout, 0).left).toBeGreaterThanOrEqual(activationRight(layout, SERVICE));
  });

  it('parks the label past the loop, not on top of it', () => {
    const layout = buildSequenceLayout(longSelfCall());
    const stem = layout.lifelines.find((l) => l.id === SERVICE)?.centerX ?? 0;
    expect(labelBox(layout, 0).left).toBe(stem + SELF_LOOP_WIDTH + SELF_LABEL_GAP);
  });

  it('widens the gap beside the column so the label is not simply clipped by the next one', () => {
    // z-order alone would move the label off the bar and onto the next stem.
    const layout = buildSequenceLayout(longSelfCall());
    const next = layout.lifelines.find((lifeline) => lifeline.column === 1);
    expect(labelBox(layout, 0).right).toBeLessThanOrEqual(next?.centerX ?? 0);
  });

  it('reserves room for the badges the markers add beside the name', () => {
    // `＋ expand` and `«recursive»` are each about sixty pixels of label that
    // the text estimate knows nothing about, and on a self-message they are
    // inside the reserved slot rather than overhanging an arrow.
    const plain = buildSequenceLayout(longSelfCall()).messages[0]?.labelWidth ?? 0;
    const truncated = buildSequenceLayout(longSelfCall('truncated')).messages[0]?.labelWidth ?? 0;
    const recursive = buildSequenceLayout(longSelfCall('recursion')).messages[0]?.labelWidth ?? 0;
    expect(truncated).toBeGreaterThan(plain);
    expect(recursive).toBeGreaterThan(plain);
    expect(messageLabelWidth({ label: 'find', toExternal: true })).toBeGreaterThan(
      messageLabelWidth({ label: 'find', toExternal: false }),
    );
  });

  it('counts a self-call on the last column into the diagram width', () => {
    // There is no gap to the right of the last column, so `planColumns` cannot
    // make the room and the loop and label would hang off the edge of the
    // diagram — which is the other half of "comes out clipped".
    const layout = buildSequenceLayout(
      checkoutGraph({
        participants: [participant(SERVICE, 'LendingService'), participant(CATALOG, 'Catalog')],
        nodes: [
          node(CHECKOUT, SERVICE, 'checkout'),
          node(LONG_ON_CATALOG, CATALOG, LONG_NAME),
        ],
        calls: [
          call(CHECKOUT, LONG_ON_CATALOG, 1, 0),
          call(LONG_ON_CATALOG, LONG_ON_CATALOG, 2, 1, { marker: 'recursion' }),
        ],
      }),
    );
    const last = layout.lifelines[layout.lifelines.length - 1];
    expect(last?.column).toBe(1);
    expect(layout.width).toBeGreaterThan((last?.x ?? 0) + (last?.width ?? 0));
    expect(layout.width).toBeGreaterThanOrEqual(labelBox(layout, 1).right);
  });

  it('leaves every other label on the midpoint of the two stems', () => {
    // The fix is a self-message fix; nothing else moves.
    const layout = buildSequenceLayout(checkoutGraph());
    const centreOf = (id: string): number =>
      layout.lifelines.find((lifeline) => lifeline.id === id)?.centerX ?? 0;
    for (const message of layout.messages) {
      if (message.direction === 'self') {
        continue;
      }
      expect(message.labelDx).toBe(
        (centreOf(message.toLifelineId) - centreOf(message.fromLifelineId)) / 2,
      );
    }
  });
});

// ---------------------------------------------------------------------------
// Truncation
// ---------------------------------------------------------------------------

describe('truncation', () => {
  const truncated = (): CallGraph =>
    checkoutGraph({
      calls: [
        call(CHECKOUT, FIND, 1, 0, { marker: 'truncated', callSite: at(SERVICE_URI, 12) }),
        call(CHECKOUT, SAVE, 1, 1, { callSite: at(SERVICE_URI, 14) }),
      ],
      meta: { generatedAt: '2026-08-30T00:00:00.000Z', maxDepth: 1, truncated: true },
    });

  it('still draws the message — a truncated call is not a missing one', () => {
    const layout = buildSequenceLayout(truncated());
    expect(layout.messages).toHaveLength(2);
    expect(layout.messages[0]?.marker).toBe('truncated');
  });

  it('carries the callee’s declaration, which is where an expansion is aimed', () => {
    const layout = buildSequenceLayout(truncated());
    expect(layout.messages[0]?.targetLocation).toEqual(at(SERVICE_URI, 3));
    expect(layout.messages[0]?.toNodeId).toBe(FIND);
  });

  it('tells the edge what depth limit stopped it, so the tooltip can say so', () => {
    const layout = buildSequenceLayout(truncated());
    expect(layout.edges[0]?.data.maxDepth).toBe(1);
    expect(layout.edges[0]?.data.marker).toBe('truncated');
  });

  it('counts truncated calls for the top bar', () => {
    expect(buildSequenceLayout(truncated()).summary.truncatedCalls).toBe(1);
  });

  it('says how many calls were not followed, and never invents how many are hidden', () => {
    const caveats = sequenceCaveats(buildSequenceLayout(truncated()).summary);
    expect(caveats[0]).toContain('1 call was not followed');
    expect(caveats[0]).toContain('depth limit of 1');
    expect(caveats.join(' ')).not.toMatch(/\d+ calls not shown/);
  });
});

// ---------------------------------------------------------------------------
// Externals
// ---------------------------------------------------------------------------

describe('externals', () => {
  const withExternal = (): CallGraph =>
    checkoutGraph({
      participants: [
        participant(SERVICE, 'LendingService'),
        participant(DATE, 'Date', { kind: 'external', isExternal: true, location: undefined }),
      ],
      nodes: [
        node(CHECKOUT, SERVICE, 'checkout'),
        node(SET_DATE, DATE, 'setDate', { isExternal: true, location: undefined }),
      ],
      calls: [call(CHECKOUT, SET_DATE, 1, 0, { marker: 'truncated' })],
      meta: { generatedAt: '2026-08-30T00:00:00.000Z', maxDepth: 3, includeExternal: true },
    });

  it('keeps the external lifeline, flagged rather than renamed', () => {
    const layout = buildSequenceLayout(withExternal());
    const date = layout.lifelines.find((l) => l.id === DATE);
    expect(date?.name).toBe('Date');
    expect(date?.kind).toBe('external');
    expect(date?.isExternal).toBe(true);
    expect(date?.location).toBeUndefined();
    expect(layout.summary.externalParticipants).toBe(1);
  });

  it('flags the message so the label can badge it', () => {
    expect(buildSequenceLayout(withExternal()).messages[0]?.toExternal).toBe(true);
  });

  it('flags the edge external, which is what disables the ＋ affordance', () => {
    // Not "has no location": a real external usually *has* one —
    // `lib.es5.d.ts` line 900 — and it is still not somewhere the walk can
    // usefully go. `MessageEdge.svelte` tests `toExternal`, so the layout has
    // to carry it onto the edge data as well as onto the message.
    const edge = buildSequenceLayout(withExternal()).edges[0];
    expect(edge?.data.toExternal).toBe(true);
    expect(edge?.data.marker).toBe('truncated');
  });

  it('mentions the externals in the caveats', () => {
    const caveats = sequenceCaveats(buildSequenceLayout(withExternal()).summary);
    expect(caveats.some((note) => note.includes('«external»'))).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Empty and degraded
// ---------------------------------------------------------------------------

describe('the empty and the degraded', () => {
  it('has a documented empty layout for "nothing has arrived yet"', () => {
    expect(EMPTY_SEQUENCE_LAYOUT.lifelines).toEqual([]);
    expect(EMPTY_SEQUENCE_LAYOUT.messages).toEqual([]);
    expect(EMPTY_SEQUENCE_LAYOUT.height).toBe(0);
  });

  it('draws the root’s lifeline for a leaf callable that really calls nothing', () => {
    const leaf = createCallGraph({
      root: CHECKOUT,
      participants: [participant(SERVICE, 'LendingService')],
      nodes: [node(CHECKOUT, SERVICE, 'checkout')],
      calls: [],
      meta: { generatedAt: '2026-08-30T00:00:00.000Z', maxDepth: 3 },
    });
    const layout = buildSequenceLayout(leaf);
    expect(layout.lifelines).toHaveLength(1);
    expect(layout.messages).toEqual([]);
    expect(layout.height).toBe(HEADER_HEIGHT + FIRST_ROW_OFFSET + BOTTOM_PADDING);
    expect(layout.summary.messages).toBe(0);
  });

  it('survives a graph whose root is not among its nodes', () => {
    const broken = createCallGraph({
      root: 'nowhere',
      participants: [participant(SERVICE, 'LendingService')],
      nodes: [node(CHECKOUT, SERVICE, 'checkout')],
      calls: [],
      meta: { generatedAt: '2026-08-30T00:00:00.000Z' },
    });
    expect(() => buildSequenceLayout(broken)).not.toThrow();
    expect(buildSequenceLayout(broken).lifelines).toHaveLength(1);
  });

  it('drops a call it cannot place, and says so rather than drawing it at column 0', () => {
    const dangling = checkoutGraph({
      calls: [
        call(CHECKOUT, FIND, 1, 0),
        call(CHECKOUT, 'ghost', 1, 1),
      ],
    });
    const layout = buildSequenceLayout(dangling);
    expect(layout.messages).toHaveLength(1);
    expect(layout.summary.notes.some((note) => note.includes('could not be drawn'))).toBe(true);
  });

  it('carries the harvest’s own notes through verbatim', () => {
    const noted = checkoutGraph({
      meta: {
        generatedAt: '2026-08-30T00:00:00.000Z',
        maxDepth: 3,
        notes: ['The call walk was cancelled; this diagram is incomplete.'],
      },
    });
    expect(buildSequenceLayout(noted).summary.notes).toContain(
      'The call walk was cancelled; this diagram is incomplete.',
    );
  });

  it('always states the static-analysis caveat, because it is never untrue', () => {
    const caveats = sequenceCaveats(buildSequenceLayout(checkoutGraph()).summary);
    expect(caveats.some((note) => note.startsWith('Message order follows'))).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// The svelte-flow projection
// ---------------------------------------------------------------------------

describe('the svelte-flow projection', () => {
  it('emits one non-draggable node per lifeline', () => {
    const layout = buildSequenceLayout(checkoutGraph());
    expect(layout.nodes).toHaveLength(3);
    for (const flowNode of layout.nodes) {
      expect(flowNode.type).toBe('lifeline');
      // A sequence diagram whose lifelines can be dragged out of order is a lie.
      expect(flowNode.draggable).toBe(false);
      expect(flowNode.position.y).toBe(0);
    }
  });

  it('emits one edge per message, wired to handles the lifelines actually render', () => {
    const layout = buildSequenceLayout(checkoutGraph());
    expect(layout.edges).toHaveLength(3);
    for (const edge of layout.edges) {
      const source = layout.lifelines.find((lifeline) => lifeline.id === edge.source);
      const target = layout.lifelines.find((lifeline) => lifeline.id === edge.target);
      expect(source?.anchors.some((anchor) => anchor.id === edge.sourceHandle)).toBe(true);
      expect(target?.anchors.some((anchor) => anchor.id === edge.targetHandle)).toBe(true);
    }
  });

  it('gives every message a unique id even when the same pair is called twice', () => {
    // `from|to` is not unique — the same pair called twice is two messages,
    // which is the invariant decision 08 exists to protect — and svelte-flow
    // keys its edge array by id.
    const twice = checkoutGraph({
      calls: [
        call(CHECKOUT, FIND, 1, 0, { callSite: at(SERVICE_URI, 12) }),
        call(CHECKOUT, FIND, 1, 1, { callSite: at(SERVICE_URI, 18) }),
      ],
    });
    const layout = buildSequenceLayout(twice);
    const ids = layout.edges.map((edge) => edge.id);
    expect(new Set(ids).size).toBe(2);
    expect(ids[0]).toBe(messageId({ from: CHECKOUT, to: FIND }, 0));
  });

  it('hands the edge the call site to reveal and the callee to expand', () => {
    const layout = buildSequenceLayout(checkoutGraph());
    expect(layout.edges[0]?.data.callSite).toEqual(at(SERVICE_URI, 12));
    expect(layout.edges[0]?.data.toNodeId).toBe(FIND);
    expect(layout.edges[0]?.data.qualifiedLabel).toBe('Catalog.find');
  });

  it('is a pure function — the same graph twice produces the same picture', () => {
    expect(buildSequenceLayout(checkoutGraph())).toEqual(buildSequenceLayout(checkoutGraph()));
  });
});
