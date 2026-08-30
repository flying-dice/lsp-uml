import { describe, expect, it } from 'vitest';

import {
  COMPLETENESS_FULL,
  COMPLETENESS_NONE,
  createModel,
  makeEntityId,
} from '../../../src/ir';
import type {
  Completeness,
  UmlEntity,
  UmlMember,
  UmlModel,
  UmlRelationship,
} from '../../../src/ir';
import {
  CLUSTER_GAP,
  HEADER_HEIGHT,
  MAX_VISIBLE_MEMBERS,
  MEMBER_ROW_HEIGHT,
  NODE_MAX_WIDTH,
  NODE_MIN_WIDTH,
  NODE_WIDTH,
  applyLayoutPlan,
  buildGraph,
  chooseHandles,
  edgeStyle,
  estimateNodeSize,
  gridLayout,
  gridPosition,
  isPartial,
  memberDetailSuffix,
  memberLine,
  partialReasons,
  planLayout,
  positionGraph,
  positionsOf,
} from './graph';
import type { CanvasEntityNode, CanvasGhostNode, CanvasMember } from './graph';

const URI = 'file:///work/src/library.ts';
const ELSEWHERE = 'file:///work/src/people.ts';

function at(line: number) {
  return { uri: URI, range: { start: { line, character: 0 }, end: { line, character: 8 } } };
}

function member(name: string, overrides: Partial<UmlMember> = {}): UmlMember {
  return { name, kind: 'method', location: at(3), ...overrides };
}

function entity(
  name: string,
  completeness: Completeness = COMPLETENESS_FULL,
  members: readonly UmlMember[] = [],
): UmlEntity {
  return {
    id: makeEntityId(URI, name),
    name,
    qualifiedName: name,
    kind: 'class',
    members,
    location: at(1),
    completeness,
  };
}

function model(
  entities: readonly UmlEntity[],
  relationships: readonly UmlRelationship[] = [],
  notes?: readonly string[],
): UmlModel {
  return createModel({
    entities,
    relationships,
    meta: { generatedAt: '2026-08-30T00:00:00.000Z', ...(notes ? { notes } : {}) },
  });
}

function canvasMember(name: string, detail?: string): CanvasMember {
  return {
    name,
    kind: 'method',
    ...(detail === undefined ? {} : { detail }),
    visibility: 'unknown',
    isStatic: false,
    isAbstract: false,
    location: at(3),
  };
}

// ---------------------------------------------------------------------------

describe('isPartial', () => {
  it('is true when any completeness axis is below full', () => {
    expect(isPartial(entity('A', COMPLETENESS_FULL))).toBe(false);
    expect(isPartial(entity('A', COMPLETENESS_NONE))).toBe(true);
    expect(
      isPartial(entity('A', { members: 'full', inheritance: 'partial', associations: 'full' })),
    ).toBe(true);
    expect(
      isPartial(entity('A', { members: 'full', inheritance: 'full', associations: 'none' })),
    ).toBe(true);
  });
});

describe('partialReasons', () => {
  it('says nothing when nothing is partial', () => {
    expect(partialReasons(entity('A'))).toEqual([]);
  });

  it('names every incomplete axis, and distinguishes none from partial', () => {
    const none = partialReasons(entity('A', COMPLETENESS_NONE));
    expect(none).toHaveLength(3);
    expect(none[0]).toContain('Members were not harvested');
    expect(none[1]).toContain('Supertypes and implemented interfaces were not resolved');
    expect(none[2]).toContain('Typed associations');

    const some = partialReasons(
      entity('A', { members: 'partial', inheritance: 'full', associations: 'full' }),
    );
    expect(some).toEqual(['Only some of this type’s members were harvested.']);
  });
});

// ---------------------------------------------------------------------------

describe('estimateNodeSize', () => {
  const base = { name: 'Book', kind: 'class', memberCount: 0, collapsed: false };

  it('is header plus one row for an empty, expanded node', () => {
    const size = estimateNodeSize({ ...base, members: [] });
    // One row is still drawn — the "no members" line.
    expect(size.height).toBe(HEADER_HEIGHT + 10 + MEMBER_ROW_HEIGHT);
  });

  it('grows by exactly one row per member', () => {
    const one = estimateNodeSize({ ...base, members: [canvasMember('a')], memberCount: 1 });
    const three = estimateNodeSize({
      ...base,
      members: [canvasMember('a'), canvasMember('b'), canvasMember('c')],
      memberCount: 3,
    });
    expect(three.height - one.height).toBe(2 * MEMBER_ROW_HEIGHT);
  });

  it('is the header alone when collapsed, whatever the member count', () => {
    const size = estimateNodeSize({
      ...base,
      members: [canvasMember('a'), canvasMember('b')],
      memberCount: 2,
      collapsed: true,
    });
    expect(size.height).toBe(HEADER_HEIGHT);
  });

  it('adds one row for the "+N more" summary when members were truncated', () => {
    const shown = [canvasMember('a')];
    const all = estimateNodeSize({ ...base, members: shown, memberCount: 1 });
    const truncated = estimateNodeSize({ ...base, members: shown, memberCount: 40 });
    expect(truncated.height - all.height).toBe(MEMBER_ROW_HEIGHT);
  });

  it('widens for long member signatures, and clamps at both ends', () => {
    const narrow = estimateNodeSize({ ...base, members: [canvasMember('a')], memberCount: 1 });
    expect(narrow.width).toBe(NODE_MIN_WIDTH);

    const wide = estimateNodeSize({
      ...base,
      members: [canvasMember('placeOrder', '(customer: Customer, lines: OrderLine[]): Promise<Order>')],
      memberCount: 1,
    });
    expect(wide.width).toBe(NODE_MAX_WIDTH);

    const middling = estimateNodeSize({
      ...base,
      members: [canvasMember('placeOrder', '(id: string): void')],
      memberCount: 1,
    });
    expect(middling.width).toBeGreaterThan(NODE_MIN_WIDTH);
    expect(middling.width).toBeLessThan(NODE_MAX_WIDTH);
  });

  it('ignores member text when collapsed — the compartment is not drawn', () => {
    const members = [canvasMember('placeOrder', '(customer: Customer): Promise<Order>')];
    expect(estimateNodeSize({ ...base, members, memberCount: 1, collapsed: true }).width).toBe(
      NODE_MIN_WIDTH,
    );
  });
});

// ---------------------------------------------------------------------------

describe('buildGraph — nodes', () => {
  it('makes one node per entity, in model order, carrying what the node renders', () => {
    const graph = buildGraph(model([entity('Book'), entity('Library', COMPLETENESS_NONE)]));

    expect(graph.nodes.map((node) => node.data.name)).toEqual(['Book', 'Library']);
    expect(graph.nodes.every((node) => node.type === 'entity')).toBe(true);
    expect(graph.nodes[0]?.id).toBe(makeEntityId(URI, 'Book'));

    const book = graph.nodes[0] as CanvasEntityNode;
    expect(book.data.partial).toBe(false);
    expect((graph.nodes[1] as CanvasEntityNode).data.partial).toBe(true);
    expect((graph.nodes[1] as CanvasEntityNode).data.partialReasons).toHaveLength(3);
    // The location travels with the node: it is what a click posts back as
    // `revealLocation`, so it must survive the mapping intact.
    expect(book.data.location.uri).toBe(URI);
    // ...and so does every member's own location, which is what a member row
    // posts (features/canvas-interaction.feature, "Jump to a member's source").
    expect(book.width).toBe(book.data.width);
    expect(book.height).toBe(book.data.height);
  });

  it('flattens members, defaulting the fields a language server may omit', () => {
    const graph = buildGraph(
      model([
        entity('Book', COMPLETENESS_FULL, [
          member('title', { kind: 'field', visibility: 'private', detail: ': string' }),
          member('lend', { isStatic: true, isAbstract: true }),
          member('bare'),
        ]),
      ]),
    );
    const data = (graph.nodes[0] as CanvasEntityNode).data;
    expect(data.members[0]).toMatchObject({ name: 'title', kind: 'field', visibility: 'private' });
    expect(data.members[1]).toMatchObject({ isStatic: true, isAbstract: true });
    // `unknown` is the honest default — never silently rewritten to `public`.
    expect(data.members[2]).toMatchObject({ visibility: 'unknown', isStatic: false, isAbstract: false });
    expect(data.members[2]?.detail).toBeUndefined();
  });

  it('truncates a very long member list but reports the real count', () => {
    const many = Array.from({ length: 40 }, (_, index) => member(`m${index}`));
    const graph = buildGraph(model([entity('Fat', COMPLETENESS_FULL, many)]));
    const data = (graph.nodes[0] as CanvasEntityNode).data;
    expect(data.members).toHaveLength(MAX_VISIBLE_MEMBERS);
    expect(data.visibleMembers).toBe(MAX_VISIBLE_MEMBERS);
    expect(data.memberCount).toBe(40);
  });

  it('shrinks a node the caller says is collapsed', () => {
    const withMembers = model([
      entity('Book', COMPLETENESS_FULL, [member('a'), member('b'), member('c')]),
    ]);
    const open = buildGraph(withMembers);
    const shut = buildGraph(withMembers, { collapsed: new Set([makeEntityId(URI, 'Book')]) });

    expect((open.nodes[0] as CanvasEntityNode).data.collapsed).toBe(false);
    expect((shut.nodes[0] as CanvasEntityNode).data.collapsed).toBe(true);
    expect(shut.nodes[0]?.height).toBeLessThan(open.nodes[0]?.height ?? 0);
    expect(shut.nodes[0]?.height).toBe(HEADER_HEIGHT);
  });

  it('produces the empty graph for an empty model', () => {
    const graph = buildGraph(model([]));
    expect(graph.nodes).toEqual([]);
    expect(graph.edges).toEqual([]);
    expect(graph.summary.entities).toBe(0);
  });
});

describe('buildGraph — ghost nodes for endpoints outside the model', () => {
  const book = makeEntityId(URI, 'Book');
  const external = makeEntityId(ELSEWHERE, 'Catalogue.Item');

  it('draws the missing endpoint as an external stub instead of dropping the edge', () => {
    // The IR explicitly allows dangling endpoints (src/ir/model.ts:140-145).
    // Card 09 dropped them; card 10 shows the edge of what we know.
    const graph = buildGraph(model([entity('Book')], [{ from: book, to: external, kind: 'inheritance' }]));

    expect(graph.edges).toHaveLength(1);
    expect(graph.summary.droppedEdges).toBe(0);
    expect(graph.summary.externalEntities).toBe(1);

    const ghost = graph.nodes.find((node) => node.type === 'ghost') as CanvasGhostNode;
    expect(ghost.id).toBe(external);
    // The *simple* name is what the box shows; the qualified name is the title.
    expect(ghost.data.name).toBe('Item');
    expect(ghost.data.qualifiedName).toBe('Catalogue.Item');
    // The uri is what makes a ghost clickable and expandable.
    expect(ghost.data.uri).toBe(ELSEWHERE);
  });

  it('creates one ghost per missing entity however many edges reach it', () => {
    const graph = buildGraph(
      model(
        [entity('Book'), entity('Shelf')],
        [
          { from: book, to: external, kind: 'inheritance' },
          { from: makeEntityId(URI, 'Shelf'), to: external, kind: 'association' },
        ],
      ),
    );
    expect(graph.nodes.filter((node) => node.type === 'ghost')).toHaveLength(1);
    expect(graph.summary.externalEntities).toBe(1);
    expect(graph.edges).toHaveLength(2);
  });

  it('drops only what it genuinely cannot draw — an unparseable endpoint id', () => {
    const graph = buildGraph(model([entity('Book')], [{ from: book, to: 'nonsense', kind: 'association' }]));
    expect(graph.edges).toEqual([]);
    expect(graph.summary.droppedEdges).toBe(1);
    expect(graph.summary.externalEntities).toBe(0);
    // The count is still the model's, not the drawn one — the top bar shows
    // both, so the gap is visible rather than hidden.
    expect(graph.summary.relationships).toBe(1);
  });

  it('materialises both endpoints even when both are missing', () => {
    const other = makeEntityId(ELSEWHERE, 'Member');
    const graph = buildGraph(model([], [{ from: other, to: external, kind: 'dependency' }]));
    expect(graph.nodes).toHaveLength(2);
    expect(graph.summary.externalEntities).toBe(2);
  });
});

describe('buildGraph — edges', () => {
  const book = makeEntityId(URI, 'Book');
  const item = makeEntityId(URI, 'Item');
  const two = model([entity('Book'), entity('Item')]);

  function edgeFor(kind: UmlRelationship['kind'], label?: string) {
    const graph = buildGraph(
      model(two.entities, [{ from: book, to: item, kind, ...(label ? { label } : {}) }]),
    );
    return graph.edges[0];
  }

  it('gives each relationship kind its UML arrowhead and line', () => {
    // Hollow triangle for both hierarchy kinds; the dash is what separates
    // "implements" from "extends", exactly as in UML.
    expect(edgeFor('inheritance')?.markerEnd).toBe('uml-triangle');
    expect(edgeFor('inheritance')?.style).toBe('');
    expect(edgeFor('implementation')?.markerEnd).toBe('uml-triangle');
    expect(edgeFor('implementation')?.style).toContain('dasharray');
    expect(edgeFor('association')?.markerEnd).toBe('uml-open-arrow');
    expect(edgeFor('association')?.style).toBe('');
    expect(edgeFor('dependency')?.markerEnd).toBe('uml-open-arrow');
    expect(edgeFor('dependency')?.style).toContain('dasharray');
  });

  it('names the marker bare, because svelte-flow wraps it in url(#…) itself', () => {
    // The regression this guards: `url(#uml-triangle)` here becomes
    // `url('#url(#uml-triangle)')` on the path, which resolves to nothing and
    // loses every arrowhead without any error (EdgeWrapper.svelte:69-71).
    for (const kind of ['inheritance', 'implementation', 'association', 'dependency'] as const) {
      expect(edgeFor(kind)?.markerEnd).not.toContain('url(');
      expect(edgeFor(kind)?.markerEnd).not.toContain('#');
    }
  });

  it('carries the kind as data so the label can be shown on demand', () => {
    const edge = edgeFor('inheritance');
    expect(edge?.data).toEqual({ kind: 'inheritance', label: 'extends' });
    expect(edge?.label).toBe('extends');
    // The custom edge component draws that label on hover/selection only —
    // eighty always-on words would bury the diagram (components/UmlEdge.svelte).
    expect(edge?.type).toBe('uml');
  });

  it('prefers the relationship label when the harvest supplied one', () => {
    expect(edgeFor('association', 'items')?.label).toBe('items');
  });

  it('gives every edge a stable id and never emits a duplicate', () => {
    const graph = buildGraph(
      model(two.entities, [
        { from: book, to: item, kind: 'association', label: 'a' },
        { from: book, to: item, kind: 'association', label: 'b' },
        { from: book, to: item, kind: 'dependency' },
      ]),
    );
    const ids = graph.edges.map((edge) => edge.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(graph.edges).toHaveLength(2);
    // First label wins, matching mergeModels' rule (src/ir/model.ts).
    expect(graph.edges[0]?.label).toBe('a');
  });
});

describe('edgeStyle', () => {
  it('dashes exactly the two UML dashed relationships', () => {
    expect(edgeStyle('implementation')).toContain('dasharray');
    expect(edgeStyle('dependency')).toContain('dasharray');
    expect(edgeStyle('inheritance')).toBe('');
    expect(edgeStyle('association')).toBe('');
  });
});

describe('buildGraph — summary', () => {
  it('reports counts, partial entities and the harvest notes verbatim', () => {
    const graph = buildGraph(
      model(
        [entity('Book'), entity('Item', COMPLETENESS_NONE), entity('Shelf', COMPLETENESS_NONE)],
        [],
        ['TypeScript has no type hierarchy provider'],
      ),
    );
    expect(graph.summary).toEqual({
      entities: 3,
      relationships: 0,
      partialEntities: 2,
      externalEntities: 0,
      droppedEdges: 0,
      notes: ['TypeScript has no type hierarchy provider'],
    });
  });
});

// ---------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------

describe('gridPosition — the no-elk fallback', () => {
  it('fills a roughly square grid, left to right then down', () => {
    expect(gridPosition(0, 4)).toEqual({ x: 0, y: 0 });
    expect(gridPosition(1, 4)).toEqual({ x: NODE_WIDTH + 80, y: 0 });
    expect(gridPosition(2, 4)).toEqual({ x: 0, y: 132 });
    expect(gridPosition(3, 4)).toEqual({ x: NODE_WIDTH + 80, y: 132 });
  });

  it('never divides by zero on an empty model', () => {
    expect(gridPosition(0, 0)).toEqual({ x: 0, y: 0 });
  });

  it('gives every index in a model a distinct slot', () => {
    const total = 17;
    const slots = new Set(
      Array.from({ length: total }, (_, index) => JSON.stringify(gridPosition(index, total))),
    );
    expect(slots.size).toBe(total);
  });

  it('places every node in the graph', () => {
    const graph = buildGraph(model([entity('A'), entity('B'), entity('C')]));
    expect(Object.keys(gridLayout(graph.nodes))).toHaveLength(3);
  });
});

describe('planLayout', () => {
  const three = model([entity('A'), entity('B'), entity('C')], [
    { from: makeEntityId(URI, 'A'), to: makeEntityId(URI, 'B'), kind: 'inheritance' },
  ]);

  it('lays everything out when nothing is on screen yet', () => {
    const plan = planLayout(buildGraph(three));
    expect(plan.mode).toBe('full');
    expect(plan.nodes).toHaveLength(3);
    expect(plan.edges).toHaveLength(1);
    expect(plan.pinned).toEqual({});
    expect(plan.offset).toEqual({ x: 0, y: 0 });
  });

  it('does nothing when every node already has a position', () => {
    const graph = buildGraph(three);
    const previous = gridLayout(graph.nodes);
    const plan = planLayout(graph, previous);
    expect(plan.mode).toBe('none');
    expect(plan.nodes).toEqual([]);
    expect(plan.pinned).toEqual(previous);
  });

  it('pins what the user is looking at and only places the newcomers', () => {
    // features/canvas-interaction.feature: "existing nodes keep their positions".
    const before = buildGraph(three);
    const previous = { [makeEntityId(URI, 'A')]: { x: 10, y: 20 } };
    const plan = planLayout(before, previous);

    expect(plan.mode).toBe('incremental');
    expect(plan.pinned).toEqual(previous);
    expect(plan.nodes.map((node) => node.id)).toEqual([
      makeEntityId(URI, 'B'),
      makeEntityId(URI, 'C'),
    ]);
    // The A→B edge crosses out of the fresh cluster, so elk is not given it —
    // it would otherwise ask elk to place a node it has not been handed.
    expect(plan.edges).toEqual([]);
  });

  it('keeps an edge that lives entirely inside the fresh cluster', () => {
    const graph = buildGraph(three);
    const plan = planLayout(graph, { [makeEntityId(URI, 'C')]: { x: 0, y: 0 } });
    expect(plan.mode).toBe('incremental');
    expect(plan.edges.map((edge) => edge.source)).toEqual([makeEntityId(URI, 'A')]);
  });

  it('offsets the fresh cluster clear of everything already on screen', () => {
    const graph = buildGraph(three);
    const a = graph.nodes[0];
    const plan = planLayout(graph, { [a?.id ?? '']: { x: 100, y: 40 } });
    expect(plan.offset).toEqual({ x: 100 + (a?.width ?? 0) + CLUSTER_GAP, y: 40 });
  });

  it('drops a stale position for a node that is no longer in the model', () => {
    const graph = buildGraph(model([entity('A')]));
    const plan = planLayout(graph, {
      [makeEntityId(URI, 'A')]: { x: 5, y: 5 },
      [makeEntityId(URI, 'Gone')]: { x: 9, y: 9 },
    });
    expect(plan.pinned).toEqual({ [makeEntityId(URI, 'A')]: { x: 5, y: 5 } });
  });
});

describe('applyLayoutPlan', () => {
  it('translates elk’s answer and merges it with the pinned positions', () => {
    const plan = {
      mode: 'incremental' as const,
      nodes: [{ id: 'new', width: 10, height: 10 }],
      edges: [],
      pinned: { old: { x: 1, y: 2 } },
      offset: { x: 500, y: 30 },
    };
    expect(applyLayoutPlan(plan, { new: { x: 7, y: 8 } })).toEqual({
      old: { x: 1, y: 2 },
      new: { x: 507, y: 38 },
    });
  });

  it('leaves out a node elk did not answer for rather than pinning it at 0,0', () => {
    const plan = {
      mode: 'full' as const,
      nodes: [{ id: 'a', width: 1, height: 1 }],
      edges: [],
      pinned: {},
      offset: { x: 0, y: 0 },
    };
    expect(applyLayoutPlan(plan, {})).toEqual({});
  });
});

describe('positionGraph', () => {
  const a = makeEntityId(URI, 'A');
  const b = makeEntityId(URI, 'B');
  const graph = buildGraph(
    model([entity('A'), entity('B')], [{ from: a, to: b, kind: 'inheritance' }]),
  );

  it('moves nodes onto the layout and reads them back', () => {
    const placed = positionGraph(graph, { [a]: { x: 10, y: 400 }, [b]: { x: 10, y: 0 } });
    expect(positionsOf(placed)).toEqual({ [a]: { x: 10, y: 400 }, [b]: { x: 10, y: 0 } });
  });

  it('anchors an edge to the handles that make the shortest run', () => {
    // B (the supertype) above A: the edge leaves A's top and arrives at B's
    // bottom, which is the UML reading order elk.direction=UP produces.
    const up = positionGraph(graph, { [a]: { x: 0, y: 400 }, [b]: { x: 0, y: 0 } });
    expect(up.edges[0]).toMatchObject({ sourceHandle: 's-top', targetHandle: 't-bottom' });

    const down = positionGraph(graph, { [a]: { x: 0, y: 0 }, [b]: { x: 0, y: 400 } });
    expect(down.edges[0]).toMatchObject({ sourceHandle: 's-bottom', targetHandle: 't-top' });

    const across = positionGraph(graph, { [a]: { x: 0, y: 0 }, [b]: { x: 400, y: 0 } });
    expect(across.edges[0]).toMatchObject({ sourceHandle: 's-right', targetHandle: 't-left' });
  });

  it('leaves a node without a position where it is', () => {
    const placed = positionGraph(graph, { [a]: { x: 3, y: 3 } });
    expect(positionsOf(placed)[b]).toEqual({ x: 0, y: 0 });
  });
});

describe('chooseHandles', () => {
  const box = (x: number, y: number) => ({ position: { x, y }, width: 200, height: 100 });

  it('goes sideways when the two boxes are level', () => {
    expect(chooseHandles(box(0, 0), box(300, 10))).toEqual({
      sourceHandle: 's-right',
      targetHandle: 't-left',
    });
    expect(chooseHandles(box(300, 0), box(0, 10))).toEqual({
      sourceHandle: 's-left',
      targetHandle: 't-right',
    });
  });

  it('goes vertically as soon as the boxes clear each other', () => {
    expect(chooseHandles(box(0, 300), box(0, 0)).sourceHandle).toBe('s-top');
    expect(chooseHandles(box(0, 0), box(0, 300)).sourceHandle).toBe('s-bottom');
  });
});

describe('memberLine', () => {
  it('joins a signature flush against the name, and an annotation with a space', () => {
    // The join rule the PlantUML emitter uses too (src/render/plantuml/emit.ts),
    // so the same member reads identically in both renderers.
    expect(memberLine(canvasMember('checkout', '(id: string): Loan'))).toBe(
      'checkout(id: string): Loan',
    );
    expect(memberLine(canvasMember('map', '<U>(f: (t: T) => U): U[]'))).toBe(
      'map<U>(f: (t: T) => U): U[]',
    );
    expect(memberLine(canvasMember('item', ': MediaItem'))).toBe('item : MediaItem');
    expect(memberLine(canvasMember('Active', '= "active"'))).toBe('Active = "active"');
  });

  it('is the bare name when the server reported no detail', () => {
    expect(memberLine(canvasMember('describe'))).toBe('describe');
    expect(memberDetailSuffix(canvasMember('describe'))).toBe('');
    expect(memberDetailSuffix({ ...canvasMember('describe'), detail: '' })).toBe('');
  });

  it('sizes a node from the joined line, so a signature widens the box', () => {
    const base = { name: 'Service', kind: 'class', memberCount: 1, collapsed: false };
    const bare = estimateNodeSize({ ...base, members: [canvasMember('checkout')] });
    const signed = estimateNodeSize({
      ...base,
      members: [canvasMember('checkout', '(member: Member, itemId: string): Loan | undefined')],
    });
    expect(signed.width).toBeGreaterThan(bare.width);
    expect(signed.width).toBeLessThanOrEqual(NODE_MAX_WIDTH);
  });
});
