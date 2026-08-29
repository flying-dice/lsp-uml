import { describe, expect, it } from 'vitest';

import {
  COMPLETENESS_FULL,
  COMPLETENESS_NONE,
  createModel,
  makeEntityId,
} from '../../../src/ir';
import type { Completeness, UmlEntity, UmlModel, UmlRelationship } from '../../../src/ir';
import { NODE_WIDTH, buildGraph, gridPosition, isPartial } from './graph';

const URI = 'file:///work/src/library.ts';

function entity(name: string, completeness: Completeness = COMPLETENESS_FULL): UmlEntity {
  return {
    id: makeEntityId(URI, name),
    name,
    qualifiedName: name,
    kind: 'class',
    members: [],
    location: {
      uri: URI,
      range: { start: { line: 1, character: 0 }, end: { line: 2, character: 1 } },
    },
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

describe('gridPosition', () => {
  it('fills a roughly square grid, left to right then down', () => {
    // 4 entities → 2 columns.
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
});

describe('buildGraph — nodes', () => {
  it('makes one node per entity, in model order, carrying what the node renders', () => {
    const graph = buildGraph(model([entity('Book'), entity('Library', COMPLETENESS_NONE)]));

    expect(graph.nodes.map((node) => node.data.name)).toEqual(['Book', 'Library']);
    expect(graph.nodes.every((node) => node.type === 'entity')).toBe(true);
    expect(graph.nodes[0]?.id).toBe(makeEntityId(URI, 'Book'));
    expect(graph.nodes[0]?.data.partial).toBe(false);
    expect(graph.nodes[1]?.data.partial).toBe(true);
    // The location travels with the node: it is what a click posts back as
    // `revealLocation`, so it must survive the mapping intact.
    expect(graph.nodes[0]?.data.location.uri).toBe(URI);
  });

  it('produces the empty graph for an empty model', () => {
    const graph = buildGraph(model([]));
    expect(graph.nodes).toEqual([]);
    expect(graph.edges).toEqual([]);
    expect(graph.summary.entities).toBe(0);
  });
});

describe('buildGraph — edges', () => {
  const book = makeEntityId(URI, 'Book');
  const item = makeEntityId(URI, 'Item');

  it('labels an edge by its relationship kind', () => {
    const graph = buildGraph(
      model([entity('Book'), entity('Item')], [{ from: book, to: item, kind: 'inheritance' }]),
    );
    expect(graph.edges).toHaveLength(1);
    expect(graph.edges[0]).toMatchObject({ source: book, target: item, label: 'extends' });
  });

  it('prefers the relationship label when the harvest supplied one', () => {
    const graph = buildGraph(
      model(
        [entity('Book'), entity('Item')],
        [{ from: book, to: item, kind: 'association', label: 'items' }],
      ),
    );
    expect(graph.edges[0]?.label).toBe('items');
  });

  it('drops relationships whose endpoint is outside the model, and counts them', () => {
    // The IR explicitly allows dangling endpoints (src/ir/model.ts:139-143);
    // svelte-flow throws on an edge referencing an unknown node.
    const graph = buildGraph(
      model(
        [entity('Book')],
        [
          { from: book, to: makeEntityId(URI, 'Elsewhere'), kind: 'inheritance' },
          { from: makeEntityId(URI, 'Elsewhere'), to: book, kind: 'association' },
        ],
      ),
    );
    expect(graph.edges).toEqual([]);
    expect(graph.summary.droppedEdges).toBe(2);
    // The count is still the model's, not the drawn one — the top bar shows
    // both, so the gap is visible rather than hidden.
    expect(graph.summary.relationships).toBe(2);
  });

  it('gives every edge a stable id and never emits a duplicate', () => {
    const graph = buildGraph(
      model(
        [entity('Book'), entity('Item')],
        [
          { from: book, to: item, kind: 'association', label: 'a' },
          { from: book, to: item, kind: 'association', label: 'b' },
          { from: book, to: item, kind: 'dependency' },
        ],
      ),
    );
    const ids = graph.edges.map((edge) => edge.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(graph.edges).toHaveLength(2);
    // First label wins, matching mergeModels' rule (src/ir/model.ts).
    expect(graph.edges[0]?.label).toBe('a');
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
      droppedEdges: 0,
      notes: ['TypeScript has no type hierarchy provider'],
    });
  });
});
