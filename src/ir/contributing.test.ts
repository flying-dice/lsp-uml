/**
 * Which files a diagram was built from.
 *
 * These cases used to live in src/app/diagramSession.test.ts, because the
 * functions used to live in src/app/diagramSession.ts. Card 31 moved both: the
 * traversal is IR knowledge (entity ids encode a URI, only some `CallGraph`
 * fields carry a location), so it is tested here, beside the structures it
 * reads and with no session in sight.
 */

import { describe, expect, it } from 'vitest';

import { createCallGraph } from './callGraph';
import type { CallGraph } from './callGraph';
import { contributingUrisOfGraph, contributingUrisOfModel, scopeContains } from './contributing';
import { COMPLETENESS_FULL, createModel, makeEntityId } from './model';
import type { UmlEntity, UmlModel } from './model';

const FILE_A = 'file:///work/src/media.ts';
const FILE_B = 'file:///work/src/notifier.ts';

function entity(uri: string, name: string): UmlEntity {
  return {
    id: makeEntityId(uri, name),
    name,
    qualifiedName: name,
    kind: 'class',
    members: [
      {
        name: 'title',
        kind: 'field',
        location: { uri, range: { start: { line: 1, character: 2 }, end: { line: 1, character: 7 } } },
      },
    ],
    location: { uri, range: { start: { line: 0, character: 0 }, end: { line: 3, character: 1 } } },
    completeness: COMPLETENESS_FULL,
  };
}

describe('contributing URIs', () => {
  it('collects entity, member and relationship-endpoint files from a model', () => {
    const model: UmlModel = createModel({
      entities: [entity(FILE_A, 'Book')],
      // The supertype lives in a file the harvest never visited — editing it
      // still changes the diagram, so it counts as a contributor.
      relationships: [
        {
          from: makeEntityId(FILE_A, 'Book'),
          to: makeEntityId(FILE_B, 'MediaItem'),
          kind: 'inheritance',
        },
      ],
    });

    expect([...contributingUrisOfModel(model)].sort()).toEqual([FILE_A, FILE_B].sort());
  });

  it('ignores malformed entity ids rather than inventing a file', () => {
    const model = createModel({
      relationships: [{ from: 'not-an-id', to: makeEntityId(FILE_A, 'Book'), kind: 'association' }],
    });
    expect(contributingUrisOfModel(model)).toEqual([FILE_A]);
  });

  it('collects participants, callables and call sites from a call graph', () => {
    const graph: CallGraph = createCallGraph({
      root: 'root',
      participants: [
        {
          id: `${FILE_A}#Catalog`,
          name: 'Catalog',
          kind: 'entity',
          isExternal: false,
          location: {
            uri: FILE_A,
            range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } },
          },
        },
        // No location, and outside the workspace: contributes nothing.
        { id: 'external:Date', name: 'Date', kind: 'external', isExternal: true },
      ],
      nodes: [
        {
          id: 'root',
          participantId: `${FILE_A}#Catalog`,
          symbolName: 'find',
          isExternal: false,
          location: {
            uri: FILE_A,
            range: { start: { line: 2, character: 2 }, end: { line: 2, character: 6 } },
          },
        },
      ],
      calls: [
        {
          from: 'root',
          to: 'root',
          depth: 1,
          order: 0,
          callSite: {
            uri: FILE_B,
            range: { start: { line: 9, character: 4 }, end: { line: 9, character: 8 } },
          },
        },
      ],
    });

    expect([...contributingUrisOfGraph(graph)].sort()).toEqual([FILE_A, FILE_B].sort());
  });

  it('decides scope membership by prefix, not by substring', () => {
    const folder = { kind: 'folder', uri: 'file:///work/src' } as const;
    expect(scopeContains(folder, 'file:///work/src/a.ts')).toBe(true);
    expect(scopeContains(folder, 'file:///work/srcOther/a.ts')).toBe(false);
    expect(scopeContains({ kind: 'file', uri: FILE_A }, FILE_A)).toBe(true);
    expect(scopeContains({ kind: 'file', uri: FILE_A }, FILE_B)).toBe(false);
    expect(scopeContains({ kind: 'workspace' }, FILE_B)).toBe(true);
    expect(scopeContains(undefined, FILE_B)).toBe(false);
  });
});
