/**
 * The shapes `buildGraph` produces — the canvas's own graph model.
 *
 * Types and one constant, no logic. They sit in their own module because four
 * others need them (./graph.ts builds them, ./layoutPlan.ts moves them,
 * ./exportSvg.ts draws them, the node components read them) and a type module
 * can be imported by all four without any of them importing each other.
 *
 * They are *not* svelte-flow's `Node`/`Edge`: they are plain, serialisable
 * records that happen to satisfy those interfaces. That is what lets
 * ./graph.ts stay a pure mapper testable under bare vitest with no svelte-flow
 * instance in sight.
 */

import type { EntityKind, RelationshipKind, SourceLocation } from '../../../src/ir';
import type { CanvasMember, XY } from './nodeGeometry';

/**
 * `extends Record<string, unknown>` is svelte-flow's requirement, not ours: its
 * `Node` type declares `data: Record<string, unknown>`, and a plain interface
 * has no index signature, so it is not assignable without one.
 */
export interface EntityNodeData extends Record<string, unknown> {
  readonly entityId: string;
  readonly name: string;
  readonly qualifiedName: string;
  readonly kind: EntityKind;
  readonly members: readonly CanvasMember[];
  /** The *harvested* count — `members` may be truncated for display. */
  readonly memberCount: number;
  /** How many of `members` are drawn; the rest are summarised as "+N more". */
  readonly visibleMembers: number;
  /** True when any completeness axis is below `full` — the node gets badged. */
  readonly partial: boolean;
  /** One sentence per incomplete axis; the badge tooltip is these, joined. */
  readonly partialReasons: readonly string[];
  /** Members compartment hidden (features/canvas-interaction.feature). */
  readonly collapsed: boolean;
  readonly location: SourceLocation;
  readonly width: number;
  readonly height: number;
}

/** A relationship endpoint that was never harvested — drawn as an external stub. */
export interface GhostNodeData extends Record<string, unknown> {
  readonly entityId: string;
  readonly name: string;
  readonly qualifiedName: string;
  readonly uri: string;
  readonly width: number;
  readonly height: number;
}

export interface CanvasEntityNode {
  readonly id: string;
  readonly type: 'entity';
  readonly position: XY;
  readonly width: number;
  readonly height: number;
  readonly data: EntityNodeData;
}

export interface CanvasGhostNode {
  readonly id: string;
  readonly type: 'ghost';
  readonly position: XY;
  readonly width: number;
  readonly height: number;
  readonly data: GhostNodeData;
}

export type CanvasNode = CanvasEntityNode | CanvasGhostNode;

export interface CanvasEdge {
  readonly id: string;
  readonly source: string;
  readonly target: string;
  readonly sourceHandle: string;
  readonly targetHandle: string;
  readonly kind: RelationshipKind;
  /** Shown on hover/selection, not painted permanently — see EDGE_LABELS. */
  readonly label: string;
  readonly type: 'uml';
  readonly markerEnd: string;
  readonly style: string;
  readonly animated: boolean;
  readonly data: { readonly kind: RelationshipKind; readonly label: string };
}

export interface GraphSummary {
  readonly entities: number;
  readonly relationships: number;
  /** Entities whose harvest did not complete on at least one axis. */
  readonly partialEntities: number;
  /** Endpoints outside the model, drawn as `<<external>>` ghost nodes. */
  readonly externalEntities: number;
  /** Relationships with an unusable endpoint id — not drawable at all. */
  readonly droppedEdges: number;
  /** `meta.notes` verbatim — the harvest's own account of what it could not see. */
  readonly notes: readonly string[];
}

export interface CanvasGraph {
  readonly nodes: readonly CanvasNode[];
  readonly edges: readonly CanvasEdge[];
  readonly summary: GraphSummary;
}

/** The empty graph, used before the first `model` message arrives. */
export const EMPTY_GRAPH: CanvasGraph = {
  nodes: [],
  edges: [],
  summary: {
    entities: 0,
    relationships: 0,
    partialEntities: 0,
    externalEntities: 0,
    droppedEdges: 0,
    notes: [],
  },
};
