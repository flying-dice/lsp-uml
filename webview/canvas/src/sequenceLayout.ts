/**
 * `CallGraph` → a sequence-diagram picture, computed exactly
 * (decisions/14-canvas-sequence-layout.md).
 *
 * The sibling of `./graph.ts` at the same layer: pure, DOM-free, and the piece
 * worth unit-testing, so it runs under bare vitest with no browser, no worker
 * and no svelte-flow instance in sight (`./sequenceLayout.test.ts`).
 *
 * ## Why there is no elk here
 *
 * A sequence diagram's geometry is *determined*, not searched for. The columns
 * are the participants in first-use order — the same order the PlantUML emitter
 * declares them in, so the two renderers agree on reading order. The rows are
 * `Call.order`, which the harvest walk already assigned as a pre-order traversal
 * with source-ordered siblings. The activation bars fall out of the call
 * nesting. Handing any of that to a layered-graph algorithm would ask it to
 * rediscover, heuristically, an answer we already have — and it would get it
 * wrong, because minimising edge crossings means reordering the lifelines,
 * which is a lie about message order.
 *
 * The one free variable is column *pitch*, and that is one-dimensional: every
 * message needs room for its label. {@link planColumns} solves it in a single
 * deterministic pass, widening gaps in order of increasing span so that making
 * room for a long-range message can never squeeze a short one.
 *
 * ## Geometry is computed, not measured — same rule as the class view
 *
 * Nothing is rendered before the layout exists, so text widths are *estimated*
 * from character counts and the components are pinned to the result (see the
 * same note in `./graph.ts`). Estimation errs generous and the components
 * truncate with an ellipsis, so a bad estimate is ugly, never overlapping.
 *
 * ## What the picture says out loud
 *
 * The three honesty markers `decisions/08` put in the data are all drawn rather
 * than inferred: a `recursion` call is a self-message that is never expanded, a
 * `truncated` call keeps its arrow *and* carries an affordance saying the walk
 * stopped there, and an external participant is badged rather than renamed.
 */

import type {
  Call,
  CallGraph,
  CallNode,
  CallNodeId,
  CallParticipant,
  ParticipantId,
} from '../../../src/ir';
import { participantsInFirstUseOrder } from '../../../src/ir';

import { messageId, sourceAnchorId, targetAnchorId } from './sequenceIds';
import type {
  MessageDirection,
  SequenceActivation,
  SequenceAnchor,
  SequenceLifeline,
  SequenceMessage,
  SequenceSummary,
} from './sequenceModel';
import type { SequenceFlowEdge, SequenceFlowNode } from './sequenceProjection';
import { toFlowEdges, toFlowNodes } from './sequenceProjection';

// ---------------------------------------------------------------------------
// Geometry constants
// ---------------------------------------------------------------------------

/** The participant box at the top of a lifeline. Fixed: the name truncates. */
export const HEADER_HEIGHT = 44;
/** Space between the header box and the first message row. */
export const FIRST_ROW_OFFSET = 34;
/** One message row. */
export const ROW_HEIGHT = 44;
/** A self-message loops down and back, so its row needs more air. */
export const SELF_ROW_EXTRA = 30;
/** How far a self-message loop reaches to the right of its own stem. */
export const SELF_LOOP_WIDTH = 54;
/**
 * Clear air between a self-message's loop and the label naming it.
 *
 * A self-message's label cannot be centred on the message the way every other
 * one is: "the middle" of a loop is the stem it started from, which is exactly
 * where the activation bar is drawn, so a label longer than twice
 * {@link SELF_LOOP_WIDTH} ran back under its own bar and was clipped by it
 * (boards/project-backlog/33). The label is therefore parked *beside* the loop,
 * and this is the gap it is parked at.
 */
export const SELF_LABEL_GAP = 8;
/** Below the last row, so the stems do not stop dead on the final arrowhead. */
export const BOTTOM_PADDING = 44;

export const LIFELINE_MIN_WIDTH = 116;
export const LIFELINE_MAX_WIDTH = 260;
/** The smallest gap between two adjacent participant boxes. */
export const MIN_COLUMN_GAP = 44;

/** Width of an activation bar drawn on a stem. */
export const ACTIVATION_WIDTH = 10;
/** Each nested activation on one lifeline steps right by this much. */
export const ACTIVATION_NEST_OFFSET = 5;
/** How far an activation bar extends past the last message of its subtree. */
export const ACTIVATION_TAIL = 14;

/** Roughly the advance width of the 11px UI font — deliberately a little wide. */
const CHAR_WIDTH = 6.4;
/** Padding and badge space inside a participant header. */
const HEADER_CHROME = 30;
/** Arrowhead plus breathing room either side of a message label. */
const LABEL_CHROME = 40;
/**
 * The badges `MessageEdge.svelte` paints beside a label, measured off the real
 * component at 9px and rounded up — same rule as everything else here: err
 * generous, because too much room is ugly and too little overlaps.
 */
const EXTERNAL_BADGE = 54;
const RECURSIVE_BADGE = 58;
const EXPAND_BUTTON = 60;

export interface SequenceLayout {
  readonly rootNodeId: CallNodeId;
  readonly lifelines: readonly SequenceLifeline[];
  readonly messages: readonly SequenceMessage[];
  readonly nodes: readonly SequenceFlowNode[];
  readonly edges: readonly SequenceFlowEdge[];
  readonly width: number;
  readonly height: number;
  readonly summary: SequenceSummary;
}

/** Before the first `callGraph` message arrives. */
export const EMPTY_SEQUENCE_LAYOUT: SequenceLayout = {
  rootNodeId: '',
  lifelines: [],
  messages: [],
  nodes: [],
  edges: [],
  width: 0,
  height: 0,
  summary: {
    participants: 0,
    messages: 0,
    externalParticipants: 0,
    truncatedCalls: 0,
    recursiveCalls: 0,
    maxDepth: 0,
    notes: [],
  },
};

// ---------------------------------------------------------------------------
// Sizing
// ---------------------------------------------------------------------------

function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

/** What a participant header needs to show its name without truncating. */
export function lifelineWidth(participant: CallParticipant): number {
  const stereotype = participant.isExternal ? '«external»'.length : 0;
  const chars = Math.max(participant.name.length, stereotype);
  return Math.round(clamp(chars * CHAR_WIDTH + HEADER_CHROME, LIFELINE_MIN_WIDTH, LIFELINE_MAX_WIDTH));
}

/** What one message label needs horizontally, arrowhead included. */
export function messageWidth(label: string, numbered: boolean): number {
  const prefix = numbered ? 4 : 0;
  return Math.round((label.length + prefix) * CHAR_WIDTH + LABEL_CHROME);
}

/**
 * The whole label *box*: the number, the name, and whatever badges the
 * message's honesty markers make `MessageEdge.svelte` paint beside them.
 *
 * {@link messageWidth} sizes the text alone, which is all a label floating over
 * an arrow between two stems needs. A self-message's label is parked in a fixed
 * slot beside its loop, so there its box has to be the size of everything that
 * ends up in it — an `«external»` stub, an `«recursive»` annotation, or a
 * `＋ expand` button is between fifty and sixty pixels the text estimate knows
 * nothing about.
 */
export function messageLabelWidth(label: {
  readonly label: string;
  readonly toExternal: boolean;
  readonly marker?: string;
}): number {
  return (
    messageWidth(label.label, true) +
    (label.toExternal ? EXTERNAL_BADGE : 0) +
    (label.marker === 'recursion' ? RECURSIVE_BADGE : 0) +
    (label.marker === 'truncated' ? EXPAND_BUTTON : 0)
  );
}

/**
 * Column x positions, given each column's box width and what each message needs.
 *
 * Gaps start at {@link MIN_COLUMN_GAP} and only ever grow. Requirements are
 * applied in order of increasing span, so widening a gap to fit a message that
 * crosses five columns cannot break one that crosses one — a shorter span's
 * distance is a subset of a longer one's, and every term in it is monotonic.
 *
 * A requirement spanning several gaps is spread evenly across them: the
 * alternative — dumping the whole deficit on the first gap — makes a wide
 * diagram lopsided for no reason.
 *
 * Exported for its own tests; `buildSequenceLayout` is the only caller.
 */
export function planColumns(
  widths: readonly number[],
  requirements: readonly { readonly from: number; readonly to: number; readonly width: number }[],
): { readonly x: readonly number[]; readonly centerX: readonly number[]; readonly total: number } {
  const gaps = new Array<number>(Math.max(0, widths.length - 1)).fill(MIN_COLUMN_GAP);

  const centreDistance = (lo: number, hi: number): number => {
    let distance = widths[lo] === undefined ? 0 : widths[lo] / 2;
    for (let index = lo; index < hi; index += 1) {
      distance += (gaps[index] ?? 0) + (index + 1 === hi ? (widths[hi] ?? 0) / 2 : (widths[index + 1] ?? 0));
    }
    return distance;
  };

  const spans = requirements
    .map((requirement) => ({
      lo: Math.min(requirement.from, requirement.to),
      hi: Math.max(requirement.from, requirement.to),
      width: requirement.width,
    }))
    .filter((span) => span.hi > span.lo)
    .sort((a, b) => a.hi - a.lo - (b.hi - b.lo) || a.lo - b.lo);

  for (const span of spans) {
    const deficit = span.width - centreDistance(span.lo, span.hi);
    if (deficit <= 0) {
      continue;
    }
    const share = deficit / (span.hi - span.lo);
    for (let index = span.lo; index < span.hi; index += 1) {
      gaps[index] = (gaps[index] ?? 0) + share;
    }
  }

  const x: number[] = [];
  const centerX: number[] = [];
  let cursor = 0;
  widths.forEach((width, index) => {
    x.push(Math.round(cursor));
    centerX.push(Math.round(cursor + width / 2));
    cursor += width + (gaps[index] ?? 0);
  });

  const last = widths.length - 1;
  const total = last < 0 ? 0 : Math.round((x[last] ?? 0) + (widths[last] ?? 0));
  return { x, centerX, total };
}

// ---------------------------------------------------------------------------
// The layout
// ---------------------------------------------------------------------------

/** Rows in message order, with a self-call's taller row already accounted for. */
function planRows(rows: readonly boolean[]): { readonly y: readonly number[]; readonly height: number } {
  const y: number[] = [];
  let cursor = HEADER_HEIGHT + FIRST_ROW_OFFSET;
  for (const isSelf of rows) {
    y.push(cursor);
    cursor += ROW_HEIGHT + (isSelf ? SELF_ROW_EXTRA : 0);
  }
  return { y, height: Math.round(cursor + BOTTOM_PADDING) };
}

/** One open activation while the pre-order scan is running. */
interface OpenActivation {
  readonly nodeId: CallNodeId;
  readonly lifelineId: ParticipantId;
  readonly startRow: number;
  readonly nest: number;
}

/**
 * Which callable is active over which rows, derived from the call nesting.
 *
 * A stack scan over the pre-ordered calls, matched on the *caller* rather than
 * on `Call.depth`: depth is a number the walk assigned, and after a merge
 * (src/ir/callGraph.ts) it has been rebased, whereas "whose message is this?"
 * is a fact about the edge. Anything on the stack above the caller has by
 * definition finished, and closes at the previous row.
 *
 * A call carrying a marker is not expanded — `recursion` and `truncated` both
 * mean "the walk stopped here" — so it opens no activation, exactly as the
 * PlantUML emitter omits `activate` for them.
 */
export function planActivations(
  root: CallNodeId,
  calls: readonly Call[],
  lifelineOf: (nodeId: CallNodeId) => ParticipantId | undefined,
): readonly Omit<SequenceActivation, 'top' | 'height' | 'offset'>[] {
  if (calls.length === 0) {
    return [];
  }

  const closed: Omit<SequenceActivation, 'top' | 'height' | 'offset'>[] = [];
  const lastRow = calls.length - 1;
  const rootLifeline = lifelineOf(root);
  const stack: OpenActivation[] = [
    { nodeId: root, lifelineId: rootLifeline ?? root, startRow: 0, nest: 0 },
  ];

  const close = (open: OpenActivation, endRow: number): void => {
    closed.push({
      id: `${open.nodeId}@${open.startRow}`,
      nodeId: open.nodeId,
      startRow: open.startRow,
      endRow: Math.max(open.startRow, endRow),
      nest: open.nest,
    });
  };

  calls.forEach((call, row) => {
    while (stack.length > 1 && stack[stack.length - 1]?.nodeId !== call.from) {
      const open = stack.pop();
      if (open !== undefined) {
        close(open, row - 1);
      }
    }
    if (call.marker !== undefined) {
      return;
    }
    const lifelineId = lifelineOf(call.to);
    if (lifelineId === undefined) {
      return;
    }
    // How many activations of the *same* lifeline are already open beneath
    // this one — that is the horizontal step, exactly as PlantUML nests bars.
    const nest = stack.filter((open) => open.lifelineId === lifelineId).length;
    stack.push({ nodeId: call.to, lifelineId, startRow: row, nest });
  });

  while (stack.length > 0) {
    const open = stack.pop();
    if (open !== undefined) {
      close(open, lastRow);
    }
  }

  // The scan closes innermost-first; ordering by start row makes the output
  // read the way the diagram does and keeps it stable for golden assertions.
  return closed.sort((a, b) => a.startRow - b.startRow || a.nest - b.nest);
}

/**
 * The whole picture: columns, rows, activations, and the svelte-flow nodes and
 * edges that draw them.
 *
 * Pure and total — an empty graph, a graph whose root is not in `nodes`, and a
 * graph whose calls name unknown endpoints all produce a layout rather than an
 * exception, because all three are reachable from a degraded harvest.
 */
export function buildSequenceLayout(graph: CallGraph): SequenceLayout {
  const participants = participantsInFirstUseOrder(graph);
  const nodesById = new Map<CallNodeId, CallNode>(graph.nodes.map((node) => [node.id, node]));
  const columnOf = new Map<ParticipantId, number>(
    participants.map((participant, index) => [participant.id, index]),
  );
  const lifelineOf = (nodeId: CallNodeId): ParticipantId | undefined =>
    nodesById.get(nodeId)?.participantId;

  // Drawable calls only: an endpoint with no node, or on no known lifeline, has
  // nowhere to start or land. A degraded harvest can produce one; drawing it
  // at column 0 would be worse than counting it in the caveats.
  const calls = [...graph.calls]
    .sort((a, b) => a.order - b.order)
    .filter((call) => {
      const from = lifelineOf(call.from);
      const to = lifelineOf(call.to);
      return from !== undefined && to !== undefined && columnOf.has(from) && columnOf.has(to);
    });

  const isSelf = calls.map((call) => lifelineOf(call.from) === lifelineOf(call.to));
  const { y: rowY, height } = planRows(isSelf);

  const widths = participants.map(lifelineWidth);

  // What each row's label box costs. A self-message's is the *whole* box,
  // badges included, because it is parked in a slot of its own; every other
  // label floats over its arrow, where a badge can overhang harmlessly.
  const labelWidths = calls.map((call, row) => {
    const target = nodesById.get(call.to);
    const label = labelOf(nodesById, call.to);
    return isSelf[row] === true
      ? messageLabelWidth({
          label,
          toExternal: target?.isExternal ?? false,
          ...(call.marker === undefined ? {} : { marker: call.marker }),
        })
      : messageWidth(label, true);
  });

  const requirements = calls.map((call, row) => {
    const from = columnOf.get(lifelineOf(call.from) as ParticipantId) ?? 0;
    const to = columnOf.get(lifelineOf(call.to) as ParticipantId) ?? 0;
    const needed = labelWidths[row] ?? 0;
    return isSelf[row] === true
      ? // A self-message loops out to the right and its label is parked beyond
        // the loop: the whole run needs room in the gap beside its own column
        // (or, on the last column, in the diagram width — see `width` below).
        {
          from,
          to: Math.min(from + 1, participants.length - 1),
          width: SELF_LOOP_WIDTH + SELF_LABEL_GAP + needed,
        }
      : { from, to, width: needed };
  });
  const { x, centerX, total } = planColumns(widths, requirements);

  // --- messages ------------------------------------------------------------

  const messages: SequenceMessage[] = calls.map((call, row) => {
    const fromLifelineId = lifelineOf(call.from) as ParticipantId;
    const toLifelineId = lifelineOf(call.to) as ParticipantId;
    const fromColumn = columnOf.get(fromLifelineId) ?? 0;
    const toColumn = columnOf.get(toLifelineId) ?? 0;
    const target = nodesById.get(call.to);
    const direction: MessageDirection =
      isSelf[row] === true ? 'self' : toColumn > fromColumn ? 'right' : 'left';
    const y = rowY[row] ?? 0;
    const labelWidth = labelWidths[row] ?? 0;

    return {
      id: messageId(call, row),
      row,
      number: row + 1,
      fromNodeId: call.from,
      toNodeId: call.to,
      fromLifelineId,
      toLifelineId,
      label: target?.symbolName ?? call.to,
      qualifiedLabel: qualifiedLabelOf(participants, target),
      direction,
      depth: call.depth,
      ...(call.marker === undefined ? {} : { marker: call.marker }),
      ...(call.callSite === undefined ? {} : { callSite: call.callSite }),
      ...(target?.location === undefined ? {} : { targetLocation: target.location }),
      toExternal: target?.isExternal ?? false,
      y,
      returnY: direction === 'self' ? y + SELF_ROW_EXTRA : y,
      labelWidth,
      labelDx:
        direction === 'self'
          ? // Past the loop, so the box's left edge lands clear of the stem and
            // therefore clear of the activation bars drawn on it.
            SELF_LOOP_WIDTH + SELF_LABEL_GAP + labelWidth / 2
          : // The midpoint of the two stems, which is where it has always been.
            ((centerX[toColumn] ?? 0) - (centerX[fromColumn] ?? 0)) / 2,
    };
  });

  // --- activations ---------------------------------------------------------

  const activationsByLifeline = new Map<ParticipantId, SequenceActivation[]>();
  for (const span of planActivations(graph.root, calls, lifelineOf)) {
    const lifelineId = lifelineOf(span.nodeId);
    if (lifelineId === undefined) {
      continue;
    }
    const top = span.startRow === 0 && span.nodeId === graph.root
      ? // The root is active from the moment the diagram starts, not from its
        // own first outgoing message.
        HEADER_HEIGHT + FIRST_ROW_OFFSET / 2
      : rowY[span.startRow] ?? HEADER_HEIGHT;
    const bottom = (rowY[span.endRow] ?? top) + ACTIVATION_TAIL;
    const bucket = activationsByLifeline.get(lifelineId) ?? [];
    bucket.push({
      ...span,
      top: Math.round(top),
      height: Math.max(ACTIVATION_TAIL, Math.round(bottom - top)),
      offset: span.nest * ACTIVATION_NEST_OFFSET,
    });
    activationsByLifeline.set(lifelineId, bucket);
  }

  // --- lifelines -----------------------------------------------------------

  const anchorsByLifeline = new Map<ParticipantId, SequenceAnchor[]>();
  const pushAnchor = (lifelineId: ParticipantId, anchor: SequenceAnchor): void => {
    const bucket = anchorsByLifeline.get(lifelineId) ?? [];
    if (!bucket.some((each) => each.id === anchor.id)) {
      bucket.push(anchor);
    }
    anchorsByLifeline.set(lifelineId, bucket);
  };
  for (const message of messages) {
    pushAnchor(message.fromLifelineId, { id: sourceAnchorId(message.row), y: message.y });
    pushAnchor(message.toLifelineId, { id: targetAnchorId(message.row), y: message.returnY });
  }

  const callablesByLifeline = new Map<ParticipantId, string[]>();
  for (const node of graph.nodes) {
    const bucket = callablesByLifeline.get(node.participantId) ?? [];
    if (!bucket.includes(node.symbolName)) {
      bucket.push(node.symbolName);
    }
    callablesByLifeline.set(node.participantId, bucket);
  }

  const rootLifelineId = lifelineOf(graph.root);
  const lifelines: SequenceLifeline[] = participants.map((participant, column) => ({
    id: participant.id,
    name: participant.name,
    kind: participant.kind,
    isExternal: participant.isExternal,
    ...(participant.entityId === undefined ? {} : { entityId: participant.entityId }),
    ...(participant.location === undefined ? {} : { location: participant.location }),
    isRoot: participant.id === rootLifelineId,
    column,
    x: x[column] ?? 0,
    width: widths[column] ?? LIFELINE_MIN_WIDTH,
    centerX: centerX[column] ?? 0,
    height,
    headerHeight: HEADER_HEIGHT,
    anchors: anchorsByLifeline.get(participant.id) ?? [],
    activations: activationsByLifeline.get(participant.id) ?? [],
    callables: callablesByLifeline.get(participant.id) ?? [],
  }));

  // --- svelte-flow projections --------------------------------------------
  //
  // Mechanical field-copying, and it lives in ./sequenceProjection.ts for that
  // reason: it is an adapter to a third-party component's data shape, not part
  // of the layout, and only it changes when svelte-flow does.

  const nodes = toFlowNodes(lifelines);
  const edges = toFlowEdges(messages, graph.meta.maxDepth);

  // A self-message on the *last* column has no gap to widen — `planColumns`
  // only ever moves columns apart — so its loop and its label hang off the
  // right of the last box. The diagram is that much wider than its columns.
  const width = messages.reduce((widest, message) => {
    if (message.direction !== 'self') {
      return widest;
    }
    const stem = centerX[columnOf.get(message.fromLifelineId) ?? 0] ?? 0;
    return Math.max(widest, Math.round(stem + message.labelDx + message.labelWidth / 2));
  }, total);

  return {
    rootNodeId: graph.root,
    lifelines,
    messages,
    nodes,
    edges,
    width,
    height,
    summary: {
      participants: participants.length,
      messages: messages.length,
      externalParticipants: participants.filter((participant) => participant.isExternal).length,
      truncatedCalls: messages.filter((message) => message.marker === 'truncated').length,
      recursiveCalls: messages.filter((message) => message.marker === 'recursion').length,
      maxDepth: graph.meta.maxDepth,
      notes: [
        ...(graph.meta.notes ?? []),
        ...(graph.calls.length > calls.length
          ? [
              `${graph.calls.length - calls.length} message(s) reference a callable that is not in this graph and could not be drawn.`,
            ]
          : []),
      ],
    },
  };
}

// ---------------------------------------------------------------------------
// Identity and labels
// ---------------------------------------------------------------------------

function labelOf(nodesById: ReadonlyMap<CallNodeId, CallNode>, id: CallNodeId): string {
  return nodesById.get(id)?.symbolName ?? id;
}

function qualifiedLabelOf(
  participants: readonly CallParticipant[],
  node: CallNode | undefined,
): string {
  if (node === undefined) {
    return '';
  }
  const participant = participants.find((each) => each.id === node.participantId);
  return participant === undefined ? node.symbolName : `${participant.name}.${node.symbolName}`;
}

// ---------------------------------------------------------------------------
// The barrel
//
// This file was 735 lines doing four jobs: the geometry, the layout algorithm,
// a svelte-flow projection, and the top bar's caveat sentences. Only the first
// two are left; the rest are their own modules (./sequenceModel.ts,
// ./sequenceProjection.ts, ./sequenceIds.ts, ./sequenceCaveats.ts) and are
// re-exported here, so every existing `import { … } from './sequenceLayout'`
// — the components, the stories, the tests — still resolves unchanged.
// ---------------------------------------------------------------------------

export type {
  MessageDirection,
  SequenceActivation,
  SequenceAnchor,
  SequenceLifeline,
  SequenceMessage,
  SequenceSummary,
  XY,
} from './sequenceModel';

export type {
  LifelineNodeData,
  MessageEdgeData,
  SequenceFlowEdge,
  SequenceFlowNode,
} from './sequenceProjection';
export { toFlowEdges, toFlowNodes } from './sequenceProjection';

export { messageId, sourceAnchorId, targetAnchorId } from './sequenceIds';

export { sequenceCaveats } from './sequenceCaveats';
