/**
 * `UmlModel` → svelte-flow nodes and edges.
 *
 * Pure and DOM-free on purpose: this is the piece worth unit-testing, and it
 * runs under bare vitest (webview/canvas/src/graph.test.ts) with no browser,
 * no worker, and no svelte-flow instance in sight.
 *
 * ## What is here, and what moved out
 *
 * This file was 733 lines doing four unrelated jobs — node geometry, edge
 * style tables, the model→graph mapping, and layout planning. Only the mapping
 * is left; the other three are their own modules and are re-exported at the
 * bottom, so every existing `import { … } from './graph'` still resolves:
 *
 * - **./nodeGeometry.ts** — the size numbers, `estimateNodeSize`, `memberLine`.
 *   Shared with `components/EntityNode.svelte` and `./exportSvg.ts`, which is
 *   the whole point: the same node is drawn three times and the three must
 *   agree on its dimensions.
 * - **./graphModel.ts** — the node/edge/graph shapes, and `EMPTY_GRAPH`.
 * - **./edgeStyles.ts** — labels, markers, dashing, handle choice.
 * - **./layoutPlan.ts** — the elk plan, its application, the fallback grid.
 *
 * The barrel is deliberate rather than lazy: `./graph` is the canvas graph
 * model's public name, twelve modules and every story import it under that
 * name, and re-exporting keeps the split an *implementation* change with no
 * mechanical churn across files this refactor has no other reason to touch.
 *
 * ## Node geometry is computed, not measured
 *
 * See ./nodeGeometry.ts's header — the box is estimated from the text that will
 * go in it, and the component is pinned to exactly that size, because elk needs
 * a size before anything is rendered.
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

import type { UmlEntity, UmlMember, UmlModel } from '../../../src/ir';
import { parseEntityId } from '../../../src/ir';

import { EDGE_LABELS, EDGE_MARKERS, edgeStyle } from './edgeStyles';
import type { CanvasEdge, CanvasGhostNode, CanvasGraph, CanvasNode } from './graphModel';
import type { CanvasMember } from './nodeGeometry';
import { MAX_VISIBLE_MEMBERS, estimateGhostSize, estimateNodeSize } from './nodeGeometry';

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
      // Replaced by `chooseHandles` once positions are known; these are the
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

// ---------------------------------------------------------------------------
// The barrel — see the header for why this is here
// ---------------------------------------------------------------------------

export type { CanvasMember, NodeSize, XY } from './nodeGeometry';
export {
  CHAR_WIDTH,
  COMPARTMENT_PADDING,
  COMPARTMENT_TOP_PAD,
  GHOST_HEIGHT,
  GHOST_WIDTH,
  HEADER_CHROME,
  HEADER_HEIGHT,
  HEADER_TEXT_X,
  MAX_VISIBLE_MEMBERS,
  MEMBER_CHROME,
  MEMBER_ROW_HEIGHT,
  MEMBER_TEXT_X,
  NODE_HEIGHT,
  NODE_MAX_WIDTH,
  NODE_MIN_WIDTH,
  NODE_WIDTH,
  estimateGhostSize,
  estimateNodeSize,
  memberDetailSuffix,
  memberLine,
} from './nodeGeometry';

export type {
  CanvasEdge,
  CanvasEntityNode,
  CanvasGhostNode,
  CanvasGraph,
  CanvasNode,
  EntityNodeData,
  GhostNodeData,
  GraphSummary,
} from './graphModel';
export { EMPTY_GRAPH } from './graphModel';

export { DASHED_KINDS, EDGE_LABELS, EDGE_MARKERS, chooseHandles, edgeStyle } from './edgeStyles';

export type { ElkEdgeInput, ElkNodeInput, LayoutPlan } from './layoutPlan';
export {
  CLUSTER_GAP,
  applyLayoutPlan,
  gridLayout,
  gridPosition,
  planLayout,
  positionGraph,
  positionsOf,
} from './layoutPlan';
