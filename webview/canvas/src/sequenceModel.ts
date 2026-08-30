/**
 * The sequence view's laid-out shapes — what a lifeline, a message, an
 * activation bar and a diagram summary *are*, with every coordinate already
 * decided.
 *
 * Types only, and no imports from any other sequence module, which is what lets
 * ./sequenceLayout.ts (which produces them), ./sequenceProjection.ts (which
 * turns them into svelte-flow records) and ./sequenceCaveats.ts (which reads a
 * summary) all depend on this without depending on each other.
 */

import type {
  CallMarker,
  CallNodeId,
  ParticipantId,
  ParticipantKind,
  SourceLocation,
} from '../../../src/ir';

export interface XY {
  readonly x: number;
  readonly y: number;
}

/** One handle a lifeline must render so a message can start or end on its stem. */
export interface SequenceAnchor {
  /** Handle id, referenced by an edge's `sourceHandle`/`targetHandle`. */
  readonly id: string;
  /** Offset from the top of the lifeline node. */
  readonly y: number;
}

/** One `activate`/`deactivate` span, drawn as a bar on the stem. */
export interface SequenceActivation {
  readonly id: string;
  readonly nodeId: CallNodeId;
  /** Row indices the span covers, inclusive. */
  readonly startRow: number;
  readonly endRow: number;
  /** How many activations of *this lifeline* are already open beneath it. */
  readonly nest: number;
  readonly top: number;
  readonly height: number;
  /** Pixels right of the stem centre — `nest` steps of `ACTIVATION_NEST_OFFSET`. */
  readonly offset: number;
}

export interface SequenceLifeline {
  readonly id: ParticipantId;
  readonly name: string;
  readonly kind: ParticipantKind;
  readonly isExternal: boolean;
  /** The `UmlEntity` this lifeline is, when the harvest resolved one. */
  readonly entityId?: string;
  /** Where the container is declared; absent for externals. */
  readonly location?: SourceLocation;
  /** True for the lifeline the diagram's root callable lives on. */
  readonly isRoot: boolean;
  /** Position in reading order, 0-based. */
  readonly column: number;
  readonly x: number;
  readonly width: number;
  /** The stem, in the same coordinate space as `x`. */
  readonly centerX: number;
  /** The whole diagram's height — a lifeline node spans it. */
  readonly height: number;
  readonly headerHeight: number;
  readonly anchors: readonly SequenceAnchor[];
  readonly activations: readonly SequenceActivation[];
  /** Callables seen on this lifeline, in first-use order — the header tooltip. */
  readonly callables: readonly string[];
}

export type MessageDirection = 'right' | 'left' | 'self';

export interface SequenceMessage {
  /** Stable across a merge: caller, callee and the row they were ordered into. */
  readonly id: string;
  /** 0-based row. */
  readonly row: number;
  /** 1-based autonumber, as PlantUML's `autonumber` would print it. */
  readonly number: number;
  readonly fromNodeId: CallNodeId;
  readonly toNodeId: CallNodeId;
  readonly fromLifelineId: ParticipantId;
  readonly toLifelineId: ParticipantId;
  /** `charge` — the callee's own name, never qualified. */
  readonly label: string;
  /** `PaymentGateway.charge` — for tooltips and accessible names. */
  readonly qualifiedLabel: string;
  readonly direction: MessageDirection;
  readonly depth: number;
  readonly marker?: CallMarker;
  /** Where the call is written in the caller's body, when the server said. */
  readonly callSite?: SourceLocation;
  /** Where the callee is declared, when it is in the workspace. */
  readonly targetLocation?: SourceLocation;
  /** True when the callee lies outside the workspace. */
  readonly toExternal: boolean;
  readonly y: number;
  /** For a self-message, where the loop comes back; equal to `y` otherwise. */
  readonly returnY: number;
  /**
   * The box the label is drawn in, badges included. Reserved by the layout, so
   * an estimate that came out wide leaves air rather than moving the label.
   */
  readonly labelWidth: number;
  /**
   * Centre of that box, in pixels right of the *source* stem.
   *
   * Relative rather than absolute because the edge component only ever knows
   * where svelte-flow put the handles, and a delta survives that translation
   * whatever the viewport is doing. For a self-message it clears the loop; for
   * every other message it is the midpoint between the two stems.
   */
  readonly labelDx: number;
}

export interface SequenceSummary {
  readonly participants: number;
  readonly messages: number;
  readonly externalParticipants: number;
  readonly truncatedCalls: number;
  readonly recursiveCalls: number;
  readonly maxDepth: number;
  /** `meta.notes` verbatim — the harvest's own account of what it could not see. */
  readonly notes: readonly string[];
}
