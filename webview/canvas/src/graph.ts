/**
 * `UmlModel` → svelte-flow nodes and edges.
 *
 * Pure and DOM-free on purpose: this is the piece worth unit-testing, and it
 * runs under bare vitest (webview/canvas/src/graph.test.ts) with no browser and
 * no svelte-flow instance in sight.
 *
 * ## What this is *not*
 *
 * This is the card-09 placeholder, not the canvas renderer. It lays entities out
 * on a fixed grid in model order, in the same spirit as "an empty canvas that
 * boots" — enough to prove the bridge delivers a real model and that clicking a
 * node reaches the host. Card 10 replaces {@link gridPosition} with elkjs
 * `layered` layout in a worker (decisions/06-canvas-auto-layout-elkjs.md) and
 * replaces the node data with rendered members, expand/collapse, and the rest of
 * features/canvas-interaction.feature.
 *
 * ## Dangling edges
 *
 * `UmlRelationship` endpoints may point outside `model.entities` — the IR says
 * so explicitly (src/ir/model.ts:139-143), because a harvest can see a
 * relationship whose other end was out of scope. svelte-flow throws on an edge
 * referencing a node it does not have, so those are dropped here and counted in
 * {@link GraphSummary.droppedEdges}, which the top bar surfaces rather than
 * letting them vanish silently.
 */

import type { EntityKind, SourceLocation, UmlEntity, UmlModel } from '../../../src/ir';

/** Grid geometry. Chosen to leave room for the member list card 10 will add. */
export const NODE_WIDTH = 220;
export const NODE_HEIGHT = 72;
const COLUMN_GAP = 80;
const ROW_GAP = 60;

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
  readonly memberCount: number;
  /** True when any completeness axis is below `full` — the node gets badged. */
  readonly partial: boolean;
  readonly location: SourceLocation;
}

export interface CanvasNode {
  readonly id: string;
  readonly type: 'entity';
  readonly position: { x: number; y: number };
  readonly data: EntityNodeData;
}

export interface CanvasEdge {
  readonly id: string;
  readonly source: string;
  readonly target: string;
  readonly label: string;
  readonly animated: boolean;
}

export interface GraphSummary {
  readonly entities: number;
  readonly relationships: number;
  /** Entities whose harvest did not complete on at least one axis. */
  readonly partialEntities: number;
  /** Relationships pointing at an entity outside the model; see the header. */
  readonly droppedEdges: number;
  /** `meta.notes` verbatim — the harvest's own account of what it could not see. */
  readonly notes: readonly string[];
}

export interface CanvasGraph {
  readonly nodes: readonly CanvasNode[];
  readonly edges: readonly CanvasEdge[];
  readonly summary: GraphSummary;
}

/** An entity is "partial" when any completeness axis is below `full`. */
export function isPartial(entity: UmlEntity): boolean {
  const { members, inheritance, associations } = entity.completeness;
  return members !== 'full' || inheritance !== 'full' || associations !== 'full';
}

/**
 * Where the n-th entity sits on the placeholder grid. Roughly square, so a
 * 40-entity model is 7 columns rather than one very long row.
 */
export function gridPosition(index: number, total: number): { x: number; y: number } {
  const columns = Math.max(1, Math.ceil(Math.sqrt(Math.max(1, total))));
  return {
    x: (index % columns) * (NODE_WIDTH + COLUMN_GAP),
    y: Math.floor(index / columns) * (NODE_HEIGHT + ROW_GAP),
  };
}

/**
 * Relationship kind → the label drawn on the edge. Full words rather than UML
 * arrowheads: card 10 owns the real edge styling, and a word is unambiguous in
 * a scaffold.
 */
const EDGE_LABELS: Record<string, string> = {
  inheritance: 'extends',
  implementation: 'implements',
  association: 'uses',
  dependency: 'depends on',
};

export function buildGraph(model: UmlModel): CanvasGraph {
  const nodes = model.entities.map((entity, index) => ({
    id: entity.id,
    type: 'entity' as const,
    position: gridPosition(index, model.entities.length),
    data: {
      entityId: entity.id,
      name: entity.name,
      qualifiedName: entity.qualifiedName,
      kind: entity.kind,
      memberCount: entity.members.length,
      partial: isPartial(entity),
      location: entity.location,
    },
  }));

  const known = new Set(nodes.map((node) => node.id));
  const edges: CanvasEdge[] = [];
  const seen = new Set<string>();
  let droppedEdges = 0;

  for (const relationship of model.relationships) {
    if (!known.has(relationship.from) || !known.has(relationship.to)) {
      droppedEdges += 1;
      continue;
    }
    // The same key `makeRelationshipKey` builds (src/ir/model.ts:196-198) —
    // duplicated rather than imported so this module stays a pure mapper with
    // one IR import for types only.
    const id = `${relationship.kind}|${relationship.from}|${relationship.to}`;
    if (seen.has(id)) {
      continue;
    }
    seen.add(id);
    edges.push({
      id,
      source: relationship.from,
      target: relationship.to,
      label: relationship.label ?? EDGE_LABELS[relationship.kind] ?? relationship.kind,
      animated: false,
    });
  }

  return {
    nodes,
    edges,
    summary: {
      entities: model.entities.length,
      relationships: model.relationships.length,
      partialEntities: model.entities.filter(isPartial).length,
      droppedEdges,
      notes: model.meta.notes ?? [],
    },
  };
}

/** The empty graph, used before the first `model` message arrives. */
export const EMPTY_GRAPH: CanvasGraph = {
  nodes: [],
  edges: [],
  summary: { entities: 0, relationships: 0, partialEntities: 0, droppedEdges: 0, notes: [] },
};
