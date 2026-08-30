/**
 * Layout planning and application — the pure half of "where does everything go".
 *
 * The *impure* half, talking to the elk worker, lives in ./elkClient.ts and
 * does nothing but ferry the structures built here. Splitting the two is what
 * lets the interesting decision — full layout, incremental layout, or none —
 * be a unit test rather than a browser session.
 *
 * Three steps, in order:
 *
 * 1. {@link planLayout} looks at what is already positioned and decides what
 *    elk should be asked to do.
 * 2. elk answers (elsewhere).
 * 3. {@link applyLayoutPlan} folds that answer back together with the pinned
 *    positions, and {@link positionGraph} moves the nodes and re-anchors every
 *    edge's handles to match.
 */

import type { CanvasEdge, CanvasGraph, CanvasNode } from './graphModel';
import { chooseHandles } from './edgeStyles';
import type { XY } from './nodeGeometry';
import { NODE_HEIGHT, NODE_WIDTH } from './nodeGeometry';

// ---------------------------------------------------------------------------
// The placeholder grid — now the fallback, not the plan
// ---------------------------------------------------------------------------

const COLUMN_GAP = 80;
const ROW_GAP = 60;

/**
 * Where the n-th node sits when elk is unavailable.
 *
 * Card 09's grid, kept deliberately: if the layout worker cannot start at all
 * (decisions/09-canvas-elk-worker-loading.md) the canvas still draws something
 * readable rather than a pile of boxes at 0,0.
 */
export function gridPosition(index: number, total: number): XY {
  const columns = Math.max(1, Math.ceil(Math.sqrt(Math.max(1, total))));
  return {
    x: (index % columns) * (NODE_WIDTH + COLUMN_GAP),
    y: Math.floor(index / columns) * (NODE_HEIGHT + ROW_GAP),
  };
}

/** Positions for every node in `nodes`, on the fallback grid. */
export function gridLayout(nodes: readonly CanvasNode[]): Record<string, XY> {
  const positions: Record<string, XY> = {};
  nodes.forEach((node, index) => {
    positions[node.id] = gridPosition(index, nodes.length);
  });
  return positions;
}

// ---------------------------------------------------------------------------
// Planning
// ---------------------------------------------------------------------------

export interface ElkNodeInput {
  readonly id: string;
  readonly width: number;
  readonly height: number;
}

export interface ElkEdgeInput {
  readonly id: string;
  readonly source: string;
  readonly target: string;
}

/**
 * What the layout pass has to do for one graph, given what the last one
 * produced.
 *
 * - `'full'` — nothing is pinned; elk places everything.
 * - `'incremental'` — some nodes already have positions the user has looked at.
 *   features/canvas-interaction.feature is explicit that "existing nodes keep
 *   their positions" after an expansion, so they are held *exactly* where they
 *   are and only the newcomers go through elk, as their own little graph,
 *   translated into free space to the right of everything already on screen.
 *   The honest trade-off: the combined picture is not a globally optimal
 *   layered drawing, because a globally optimal one would move every node.
 * - `'none'` — nothing new; reuse what we had.
 */
export interface LayoutPlan {
  readonly mode: 'full' | 'incremental' | 'none';
  readonly nodes: readonly ElkNodeInput[];
  readonly edges: readonly ElkEdgeInput[];
  readonly pinned: Readonly<Record<string, XY>>;
  /** Translation applied to whatever elk returns. */
  readonly offset: XY;
}

/** Gap between the pinned drawing and a freshly laid-out cluster. */
export const CLUSTER_GAP = 120;

export function planLayout(
  graph: CanvasGraph,
  previous: Readonly<Record<string, XY>> = {},
): LayoutPlan {
  const pinned: Record<string, XY> = {};
  const fresh: CanvasNode[] = [];

  for (const node of graph.nodes) {
    const at = previous[node.id];
    if (at === undefined) {
      fresh.push(node);
    } else {
      pinned[node.id] = at;
    }
  }

  const pinnedCount = Object.keys(pinned).length;

  if (fresh.length === 0) {
    return { mode: 'none', nodes: [], edges: [], pinned, offset: { x: 0, y: 0 } };
  }

  if (pinnedCount === 0) {
    return {
      mode: 'full',
      nodes: graph.nodes.map(toElkNode),
      edges: graph.edges.map(toElkEdge),
      pinned,
      offset: { x: 0, y: 0 },
    };
  }

  const freshIds = new Set(fresh.map((node) => node.id));
  return {
    mode: 'incremental',
    nodes: fresh.map(toElkNode),
    // Only edges wholly inside the fresh cluster: an edge crossing into pinned
    // territory would ask elk to place a node it has not been given.
    edges: graph.edges
      .filter((edge) => freshIds.has(edge.source) && freshIds.has(edge.target))
      .map(toElkEdge),
    pinned,
    offset: freeSpaceRightOf(graph, pinned),
  };
}

function toElkNode(node: CanvasNode): ElkNodeInput {
  return { id: node.id, width: node.width, height: node.height };
}

function toElkEdge(edge: CanvasEdge): ElkEdgeInput {
  return { id: edge.id, source: edge.source, target: edge.target };
}

function freeSpaceRightOf(graph: CanvasGraph, pinned: Readonly<Record<string, XY>>): XY {
  let maxX = 0;
  let minY = Number.POSITIVE_INFINITY;
  for (const node of graph.nodes) {
    const at = pinned[node.id];
    if (at === undefined) {
      continue;
    }
    maxX = Math.max(maxX, at.x + node.width);
    minY = Math.min(minY, at.y);
  }
  return { x: maxX + CLUSTER_GAP, y: Number.isFinite(minY) ? minY : 0 };
}

// ---------------------------------------------------------------------------
// Application
// ---------------------------------------------------------------------------

/** Fold elk's answer for `plan.nodes` back together with the pinned positions. */
export function applyLayoutPlan(
  plan: LayoutPlan,
  placed: Readonly<Record<string, XY>>,
): Record<string, XY> {
  const positions: Record<string, XY> = { ...plan.pinned };
  for (const node of plan.nodes) {
    const at = placed[node.id];
    if (at !== undefined) {
      positions[node.id] = { x: at.x + plan.offset.x, y: at.y + plan.offset.y };
    }
  }
  return positions;
}

/**
 * Move `graph`'s nodes onto `positions` and re-anchor every edge's handles to
 * match. Nodes with no position are left where they are, so a partial layout
 * degrades instead of collapsing onto the origin.
 */
export function positionGraph(
  graph: CanvasGraph,
  positions: Readonly<Record<string, XY>>,
): CanvasGraph {
  const nodes = graph.nodes.map((node) => {
    const at = positions[node.id];
    return at === undefined ? node : { ...node, position: at };
  });
  const byId = new Map(nodes.map((node) => [node.id, node]));

  const edges = graph.edges.map((edge) => {
    const source = byId.get(edge.source);
    const target = byId.get(edge.target);
    if (source === undefined || target === undefined) {
      return edge;
    }
    return { ...edge, ...chooseHandles(source, target) };
  });

  return { ...graph, nodes, edges };
}

/** Every node's current position, ready to be fed to the next `planLayout`. */
export function positionsOf(graph: CanvasGraph): Record<string, XY> {
  const positions: Record<string, XY> = {};
  for (const node of graph.nodes) {
    positions[node.id] = node.position;
  }
  return positions;
}
