/**
 * Laid-out sequence shapes → the svelte-flow records the canvas actually mounts.
 *
 * A mechanical projection, and that is the point of it having its own module:
 * `buildSequenceLayout` was doing the *interesting* work (ordering, columns,
 * rows, activations) and then thirty lines of field copying at the end. The two
 * are unrelated — one is a layout algorithm, one is an adapter to a third-party
 * component's data shape — and only the second one changes when svelte-flow
 * does.
 *
 * Nothing here decides anything. Every coordinate arrives already computed, so
 * `toFlowNodes` and `toFlowEdges` are total, allocation-only functions.
 */

import type { CallMarker, CallNodeId, ParticipantId, ParticipantKind, SourceLocation } from '../../../src/ir';

import type {
  MessageDirection,
  SequenceActivation,
  SequenceAnchor,
  SequenceLifeline,
  SequenceMessage,
  XY,
} from './sequenceModel';
import { sourceAnchorId, targetAnchorId } from './sequenceIds';

export interface LifelineNodeData extends Record<string, unknown> {
  readonly lifelineId: ParticipantId;
  readonly name: string;
  readonly kind: ParticipantKind;
  readonly isExternal: boolean;
  readonly isRoot: boolean;
  readonly location?: SourceLocation;
  readonly callables: readonly string[];
  readonly anchors: readonly SequenceAnchor[];
  readonly activations: readonly SequenceActivation[];
  readonly width: number;
  readonly height: number;
  readonly headerHeight: number;
}

export interface MessageEdgeData extends Record<string, unknown> {
  readonly number: number;
  readonly label: string;
  readonly qualifiedLabel: string;
  readonly direction: MessageDirection;
  readonly marker?: CallMarker;
  readonly callSite?: SourceLocation;
  readonly targetLocation?: SourceLocation;
  readonly toNodeId: CallNodeId;
  readonly toExternal: boolean;
  readonly depth: number;
  readonly maxDepth: number;
  /** Where the label box goes, relative to the source stem — see `SequenceMessage`. */
  readonly labelDx: number;
  readonly labelWidth: number;
}

export interface SequenceFlowNode {
  readonly id: string;
  readonly type: 'lifeline';
  readonly position: XY;
  readonly width: number;
  readonly height: number;
  /** A sequence diagram whose lifelines can be dragged out of order is a lie. */
  readonly draggable: false;
  readonly selectable: false;
  readonly data: LifelineNodeData;
}

export interface SequenceFlowEdge {
  readonly id: string;
  readonly source: string;
  readonly target: string;
  readonly sourceHandle: string;
  readonly targetHandle: string;
  readonly type: 'message';
  readonly data: MessageEdgeData;
}

/** One svelte-flow node per lifeline, spanning the whole diagram height. */
export function toFlowNodes(lifelines: readonly SequenceLifeline[]): SequenceFlowNode[] {
  return lifelines.map((lifeline) => ({
    id: lifeline.id,
    type: 'lifeline' as const,
    position: { x: lifeline.x, y: 0 },
    width: lifeline.width,
    height: lifeline.height,
    draggable: false as const,
    selectable: false as const,
    data: {
      lifelineId: lifeline.id,
      name: lifeline.name,
      kind: lifeline.kind,
      isExternal: lifeline.isExternal,
      isRoot: lifeline.isRoot,
      ...(lifeline.location === undefined ? {} : { location: lifeline.location }),
      callables: lifeline.callables,
      anchors: lifeline.anchors,
      activations: lifeline.activations,
      width: lifeline.width,
      height: lifeline.height,
      headerHeight: lifeline.headerHeight,
    },
  }));
}

/**
 * One svelte-flow edge per message.
 *
 * `maxDepth` is copied onto every edge rather than read from a store: the edge
 * component uses it to decide whether a truncated call is at the limit (and so
 * whether to offer the ＋ that harvests deeper), and a component that reads its
 * own context for that would be one more reason for a node to know about the
 * bridge.
 */
export function toFlowEdges(
  messages: readonly SequenceMessage[],
  maxDepth: number,
): SequenceFlowEdge[] {
  return messages.map((message) => ({
    id: message.id,
    source: message.fromLifelineId,
    target: message.toLifelineId,
    sourceHandle: sourceAnchorId(message.row),
    targetHandle: targetAnchorId(message.row),
    type: 'message' as const,
    data: {
      number: message.number,
      label: message.label,
      qualifiedLabel: message.qualifiedLabel,
      direction: message.direction,
      ...(message.marker === undefined ? {} : { marker: message.marker }),
      ...(message.callSite === undefined ? {} : { callSite: message.callSite }),
      ...(message.targetLocation === undefined ? {} : { targetLocation: message.targetLocation }),
      toNodeId: message.toNodeId,
      toExternal: message.toExternal,
      depth: message.depth,
      maxDepth,
      labelDx: message.labelDx,
      labelWidth: message.labelWidth,
    },
  }));
}
