/**
 * `UmlModel` → svelte-flow nodes and edges, plus everything the elk layout pass
 * needs to be a pure function of that graph.
 *
 * Pure and DOM-free on purpose: this is the piece worth unit-testing, and it
 * runs under bare vitest (webview/canvas/src/graph.test.ts) with no browser,
 * no worker, and no svelte-flow instance in sight. The one impure part of
 * layout — talking to the elk worker — lives in `./elkClient.ts` and does
 * nothing but ferry the structures built here.
 *
 * ## Node geometry is computed, not measured
 *
 * elk needs a width and a height for every node *before* anything is rendered,
 * and svelte-flow needs the node box to match what elk was told or the edges
 * anchor to the wrong place. Measuring would mean render → measure → lay out →
 * re-render, with a visible reflow in the middle. So the box is *estimated*
 * from the text that will go in it ({@link estimateNodeSize}) and the component
 * is then pinned to exactly that size (EntityNode.svelte reads `data.width` /
 * `data.height`). Estimation errs on the generous side and the member text
 * truncates with an ellipsis, so a bad estimate is ugly, never overlapping.
 *
 * ## Dangling edges become ghost nodes
 *
 * `UmlRelationship` endpoints may point outside `model.entities` — the IR says
 * so explicitly (src/ir/model.ts:140-145) — because a harvest can see a
 * relationship whose other end was out of scope. Card 09 dropped those edges.
 * We draw them instead: the missing endpoint becomes a **ghost node** styled as
 * an external stub, matching the `<<external>>` convention the PlantUML emitter
 * already uses. The id is still a well-formed `<uri>#<qualifiedName>`, so a
 * ghost can be clicked through to its file and can be the subject of "Expand
 * Related Types" — which is exactly how a user grows the diagram outwards.
 */

import type {
  EntityKind,
  MemberKind,
  RelationshipKind,
  SourceLocation,
  UmlEntity,
  UmlMember,
  UmlModel,
  Visibility,
} from '../../../src/ir';
import { parseEntityId } from '../../../src/ir';

// ---------------------------------------------------------------------------
// Geometry
// ---------------------------------------------------------------------------

/** Legacy export kept for the placeholder grid fallback and its tests. */
export const NODE_WIDTH = 220;
export const NODE_HEIGHT = 72;
const COLUMN_GAP = 80;
const ROW_GAP = 60;

/** The name/kind row. Fixed: the header never wraps, it truncates. */
export const HEADER_HEIGHT = 34;
/** One member row, at the 11px type size the compartment uses. */
export const MEMBER_ROW_HEIGHT = 18;
/** Padding above and below the member list, together. */
export const COMPARTMENT_PADDING = 10;
/**
 * A 300-member class would otherwise be a 5,000px-tall node that dwarfs the
 * rest of the diagram and makes elk's layering meaningless. Past this many
 * members the compartment shows a "+N more" row; the full list is still one
 * click away in the source.
 */
export const MAX_VISIBLE_MEMBERS = 14;

export const NODE_MIN_WIDTH = 190;
export const NODE_MAX_WIDTH = 340;
/** Roughly the advance width of the 11px UI font. Deliberately a little wide. */
const CHAR_WIDTH = 6.4;
/** Horizontal padding plus the visibility glyph and member-kind icon columns. */
const MEMBER_CHROME = 46;
const HEADER_CHROME = 34;

export const GHOST_WIDTH = 170;
export const GHOST_HEIGHT = 44;

export interface XY {
  readonly x: number;
  readonly y: number;
}

export interface NodeSize {
  readonly width: number;
  readonly height: number;
}

// ---------------------------------------------------------------------------
// Node data
// ---------------------------------------------------------------------------

/** One row of the members compartment. Flattened so the component stays dumb. */
export interface CanvasMember {
  readonly name: string;
  readonly kind: MemberKind;
  readonly detail?: string;
  /** Always present here; `'unknown'` where the server reported no modifier. */
  readonly visibility: Visibility;
  readonly isStatic: boolean;
  readonly isAbstract: boolean;
  readonly location: SourceLocation;
}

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

// ---------------------------------------------------------------------------
// Completeness
// ---------------------------------------------------------------------------

/** An entity is "partial" when any completeness axis is below `full`. */
export function isPartial(entity: UmlEntity): boolean {
  const { members, inheritance, associations } = entity.completeness;
  return members !== 'full' || inheritance !== 'full' || associations !== 'full';
}

/**
 * The exact sentences behind the "partial" badge. The spec asks the tooltip to
 * say *what* is partial, so each axis gets its own sentence and the levels are
 * distinguished — "none" and "partial" are different apologies.
 */
export function partialReasons(entity: UmlEntity): readonly string[] {
  const { members, inheritance, associations } = entity.completeness;
  const reasons: string[] = [];
  if (members === 'none') {
    reasons.push('Members were not harvested for this type.');
  } else if (members === 'partial') {
    reasons.push('Only some of this type’s members were harvested.');
  }
  if (inheritance === 'none') {
    reasons.push('Supertypes and implemented interfaces were not resolved.');
  } else if (inheritance === 'partial') {
    reasons.push('Only some supertypes and implemented interfaces were resolved.');
  }
  if (associations === 'none') {
    reasons.push('Typed associations to other types were not resolved.');
  } else if (associations === 'partial') {
    reasons.push('Only some typed associations were resolved.');
  }
  return reasons;
}

// ---------------------------------------------------------------------------
// Size estimation
// ---------------------------------------------------------------------------

function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

/**
 * The detail as it attaches to the member's name — with a space, or without.
 *
 * A signature that opens with its parameter list (`(id: string): Loan`) or its
 * type parameters (`<U>(f: (t: T) => U): U[]`) is part of the same token run as
 * the name, so a space there would read as two things. A type annotation
 * (`: string`) or an initialiser (`= "active"`) is a separate phrase and keeps
 * its space. Same rule as the PlantUML emitter's `memberBody`
 * (src/render/plantuml/emit.ts), so a member reads identically in both
 * renderers; `detail` is display text either way and is never parsed.
 *
 * Returns `''` when there is no detail — the bare-name case tsserver produced
 * for every member before decisions/15.
 */
export function memberDetailSuffix(member: CanvasMember | UmlMember): string {
  const detail = member.detail;
  if (detail === undefined || detail === '') {
    return '';
  }
  return detail.startsWith('(') || detail.startsWith('<') ? detail : ` ${detail}`;
}

/**
 * The text a member row renders, used for sizing, for the row itself and for
 * its tooltip — one function, so the tooltip can never disagree with the row it
 * belongs to.
 */
export function memberLine(member: CanvasMember | UmlMember): string {
  return `${member.name}${memberDetailSuffix(member)}`;
}

/**
 * The box elk is told about and the component is pinned to.
 *
 * Height is exact arithmetic over fixed row heights. Width is an estimate from
 * character counts — generous, clamped, and backed by `text-overflow: ellipsis`
 * in the component so an under-estimate truncates rather than overflows.
 */
export function estimateNodeSize(data: {
  readonly name: string;
  readonly kind: string;
  readonly members: readonly CanvasMember[];
  readonly memberCount: number;
  readonly collapsed: boolean;
}): NodeSize {
  const rows = data.collapsed ? 0 : Math.max(1, data.members.length) + overflowRows(data);
  const height = HEADER_HEIGHT + (rows === 0 ? 0 : COMPARTMENT_PADDING + rows * MEMBER_ROW_HEIGHT);

  let widest = (data.name.length + data.kind.length) * CHAR_WIDTH + HEADER_CHROME;
  if (!data.collapsed) {
    for (const member of data.members) {
      widest = Math.max(widest, memberLine(member).length * CHAR_WIDTH + MEMBER_CHROME);
    }
  }

  return { width: Math.round(clamp(widest, NODE_MIN_WIDTH, NODE_MAX_WIDTH)), height };
}

function overflowRows(data: {
  readonly members: readonly CanvasMember[];
  readonly memberCount: number;
}): number {
  return data.memberCount > data.members.length ? 1 : 0;
}

/** Ghost stubs are a fixed size: they carry a name and nothing else. */
export function estimateGhostSize(name: string): NodeSize {
  return {
    width: Math.round(clamp(name.length * CHAR_WIDTH + 48, GHOST_WIDTH, NODE_MAX_WIDTH)),
    height: GHOST_HEIGHT,
  };
}

// ---------------------------------------------------------------------------
// Edges
// ---------------------------------------------------------------------------

/**
 * Relationship kind → the word shown when an edge is hovered or selected.
 *
 * Deliberately *not* painted permanently. A class diagram of thirty types has
 * eighty edges; eighty always-on labels is a wall of text over the picture, and
 * UML already encodes the kind in the arrowhead. The label is the fallback for
 * "which arrowhead was that again", so it is on demand.
 */
export const EDGE_LABELS: Record<RelationshipKind, string> = {
  inheritance: 'extends',
  implementation: 'implements',
  association: 'uses',
  dependency: 'depends on',
};

/**
 * The SVG marker id each relationship kind points at (defined in
 * `components/UmlMarkers.svelte`).
 *
 * A bare id, *not* `url(#id)`, and that distinction is load-bearing: the
 * `markerEnd` field on a svelte-flow `Edge` is wrapped for you —
 * `url('#${markerEnd}')` in EdgeWrapper.svelte:69-71 — even though the
 * `BaseEdgeProps` doc comment (the one you find first) documents the wrapped
 * form. Passing `url(#uml-triangle)` here produces the syntactically valid but
 * meaningless `url('#url(#uml-triangle)')`, and the arrowhead silently never
 * renders. Asserted in graph.test.ts and again in the headless check.
 */
export const EDGE_MARKERS: Record<RelationshipKind, string> = {
  inheritance: 'uml-triangle',
  implementation: 'uml-triangle',
  association: 'uml-open-arrow',
  dependency: 'uml-open-arrow',
};

/** Implementation and dependency are the dashed pair, per UML. */
export const DASHED_KINDS: readonly RelationshipKind[] = ['implementation', 'dependency'];

export function edgeStyle(kind: RelationshipKind): string {
  return DASHED_KINDS.includes(kind) ? 'stroke-dasharray: 6 4;' : '';
}

/**
 * Which pair of handles an edge should use, from the laid-out boxes.
 *
 * elk lays the graph out bottom-to-top (`elk.direction: UP`) so supertypes sit
 * above subtypes, which is the UML reading order. Most edges are therefore
 * vertical; the ones elk could not make vertical (same layer, or a back edge)
 * look far better going out of the sides than looping around the box.
 */
export function chooseHandles(
  source: { position: XY; width: number; height: number },
  target: { position: XY; width: number; height: number },
): { sourceHandle: string; targetHandle: string } {
  const sourceCenter = source.position.y + source.height / 2;
  const targetCenter = target.position.y + target.height / 2;
  const dy = targetCenter - sourceCenter;

  if (Math.abs(dy) < Math.max(source.height, target.height) / 2) {
    return source.position.x <= target.position.x
      ? { sourceHandle: 's-right', targetHandle: 't-left' }
      : { sourceHandle: 's-left', targetHandle: 't-right' };
  }
  return dy < 0
    ? { sourceHandle: 's-top', targetHandle: 't-bottom' }
    : { sourceHandle: 's-bottom', targetHandle: 't-top' };
}

// ---------------------------------------------------------------------------
// The placeholder grid — now the fallback, not the plan
// ---------------------------------------------------------------------------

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
// Model → graph
// ---------------------------------------------------------------------------

export interface BuildGraphOptions {
  /** Entity ids whose member compartment the user collapsed. */
  readonly collapsed?: ReadonlySet<string>;
}

function toCanvasMember(member: UmlMember): CanvasMember {
  return {
    name: member.name,
    kind: member.kind,
    ...(member.detail === undefined ? {} : { detail: member.detail }),
    visibility: member.visibility ?? 'unknown',
    isStatic: member.isStatic ?? false,
    isAbstract: member.isAbstract ?? false,
    location: member.location,
  };
}

export function buildGraph(model: UmlModel, options: BuildGraphOptions = {}): CanvasGraph {
  const collapsed = options.collapsed ?? new Set<string>();

  const nodes: CanvasNode[] = model.entities.map((entity) => {
    const isCollapsed = collapsed.has(entity.id);
    const members = entity.members.slice(0, MAX_VISIBLE_MEMBERS).map(toCanvasMember);
    const size = estimateNodeSize({
      name: entity.name,
      kind: entity.kind,
      members,
      memberCount: entity.members.length,
      collapsed: isCollapsed,
    });
    return {
      id: entity.id,
      type: 'entity' as const,
      position: { x: 0, y: 0 },
      width: size.width,
      height: size.height,
      data: {
        entityId: entity.id,
        name: entity.name,
        qualifiedName: entity.qualifiedName,
        kind: entity.kind,
        members,
        memberCount: entity.members.length,
        visibleMembers: members.length,
        partial: isPartial(entity),
        partialReasons: partialReasons(entity),
        collapsed: isCollapsed,
        location: entity.location,
        width: size.width,
        height: size.height,
      },
    };
  });

  const byId = new Map(nodes.map((node) => [node.id, node]));
  const edges: CanvasEdge[] = [];
  const seen = new Set<string>();
  let droppedEdges = 0;
  let externalEntities = 0;

  /** Materialise a missing endpoint as an external stub, or refuse to. */
  const ghost = (id: string): boolean => {
    if (byId.has(id)) {
      return true;
    }
    const parsed = parseEntityId(id);
    if (parsed === undefined) {
      return false;
    }
    const name = parsed.qualifiedName.split('.').at(-1) ?? parsed.qualifiedName;
    const size = estimateGhostSize(name);
    const node: CanvasGhostNode = {
      id,
      type: 'ghost',
      position: { x: 0, y: 0 },
      width: size.width,
      height: size.height,
      data: {
        entityId: id,
        name,
        qualifiedName: parsed.qualifiedName,
        uri: parsed.uri,
        width: size.width,
        height: size.height,
      },
    };
    nodes.push(node);
    byId.set(id, node);
    externalEntities += 1;
    return true;
  };

  for (const relationship of model.relationships) {
    // `ghost` mutates, so both endpoints must be attempted before the verdict —
    // `&&` would skip the second one and silently lose a stub.
    const from = ghost(relationship.from);
    const to = ghost(relationship.to);
    if (!from || !to) {
      droppedEdges += 1;
      continue;
    }
    // The same key `makeRelationshipKey` builds (src/ir/model.ts:212-214) —
    // duplicated rather than imported so this module stays a pure mapper with
    // one IR import for types plus `parseEntityId`.
    const id = `${relationship.kind}|${relationship.from}|${relationship.to}`;
    if (seen.has(id)) {
      continue;
    }
    seen.add(id);
    const label = relationship.label ?? EDGE_LABELS[relationship.kind];
    edges.push({
      id,
      source: relationship.from,
      target: relationship.to,
      // Replaced by `withHandles` once positions are known; these are the
      // defaults that make an un-laid-out graph still draw.
      sourceHandle: 's-top',
      targetHandle: 't-bottom',
      kind: relationship.kind,
      label,
      type: 'uml',
      markerEnd: EDGE_MARKERS[relationship.kind],
      style: edgeStyle(relationship.kind),
      animated: false,
      data: { kind: relationship.kind, label },
    });
  }

  return {
    nodes,
    edges,
    summary: {
      entities: model.entities.length,
      relationships: model.relationships.length,
      partialEntities: model.entities.filter(isPartial).length,
      externalEntities,
      droppedEdges,
      notes: model.meta.notes ?? [],
    },
  };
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

// ---------------------------------------------------------------------------
// Layout: planning and application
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
