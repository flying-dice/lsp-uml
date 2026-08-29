import { describe, expect, it } from 'vitest';

import type { Call, CallGraph, CallNode, CallParticipant } from '../../ir';
import { createCallGraph, makeExternalParticipantId, makeParticipantId } from '../../ir';

import { emitSequenceDiagram } from './emitSequence';

const URI = 'file:///w/src/services/lendingService.ts';
const CATALOG_URI = 'file:///w/src/services/catalog.ts';
const REPO_URI = 'file:///w/src/services/repository.ts';

const AT = '2026-08-30T00:00:00.000Z';

function participant(
  id: string,
  name: string,
  overrides: Partial<CallParticipant> = {},
): CallParticipant {
  return { id, name, kind: 'entity', isExternal: false, ...overrides };
}

function node(id: string, participantId: string, symbolName: string, external = false): CallNode {
  return { id, participantId, symbolName, isExternal: external };
}

function call(
  from: string,
  to: string,
  depth: number,
  order: number,
  marker?: Call['marker'],
): Call {
  return { from, to, depth, order, ...(marker === undefined ? {} : { marker }) };
}

const SERVICE = makeParticipantId(URI, 'LendingService');
const CATALOG = makeParticipantId(CATALOG_URI, 'Catalog');
const REPOSITORY = makeParticipantId(REPO_URI, 'Repository');

const CHECKOUT = `${SERVICE}.checkout`;
const FIND = `${CATALOG}.find`;
const GET = `${REPOSITORY}.get`;

/** The corpus chain: LendingService.checkout → Catalog.find → Repository.get. */
function chain(maxDepth = 3, calls?: readonly Call[]): CallGraph {
  return createCallGraph({
    root: CHECKOUT,
    participants: [
      participant(SERVICE, 'LendingService'),
      participant(CATALOG, 'Catalog'),
      participant(REPOSITORY, 'Repository'),
    ],
    nodes: [
      node(CHECKOUT, SERVICE, 'checkout'),
      node(FIND, CATALOG, 'find'),
      node(GET, REPOSITORY, 'get'),
    ],
    calls: calls ?? [call(CHECKOUT, FIND, 1, 0), call(FIND, GET, 2, 1)],
    meta: { generatedAt: AT, maxDepth, includeExternal: false },
  });
}

describe('emitSequenceDiagram — the golden shape', () => {
  it('renders a two-level chain exactly', () => {
    expect(emitSequenceDiagram(chain(), { title: 'LendingService.checkout' })).toBe(
      `@startuml
title LendingService.checkout

skinparam shadowing false
skinparam defaultFontName Sans-Serif
skinparam sequenceMessageAlign left
skinparam responseMessageBelowArrow false
autonumber

participant "LendingService" as LendingService
participant "Catalog" as Catalog
participant "Repository" as Repository

LendingService -> Catalog : find()
activate Catalog
Catalog -> Repository : get()
deactivate Catalog

note across
Static call sites, not observed execution:
message order follows the order calls appear in the source,
and conditional or repeated execution is not shown.
end note
@enduml
`,
    );
  });

  it('is deterministic — the same graph twice is byte-identical', () => {
    expect(emitSequenceDiagram(chain())).toBe(emitSequenceDiagram(chain()));
  });

  it('always opens and closes the diagram and ends with a newline', () => {
    const source = emitSequenceDiagram(chain());
    expect(source.startsWith('@startuml\n')).toBe(true);
    expect(source.endsWith('@enduml\n')).toBe(true);
  });
});

describe('participants', () => {
  it('declares them in first-use order, not alphabetically', () => {
    const declared = emitSequenceDiagram(chain())
      .split('\n')
      .filter((line) => line.startsWith('participant '));
    expect(declared).toEqual([
      'participant "LendingService" as LendingService',
      'participant "Catalog" as Catalog',
      'participant "Repository" as Repository',
    ]);
  });

  it('gives colliding names distinct aliases', () => {
    const otherCatalog = makeParticipantId('file:///w/other/catalog.ts', 'Catalog');
    const otherFind = `${otherCatalog}.find`;
    const graph = createCallGraph({
      root: CHECKOUT,
      participants: [
        participant(SERVICE, 'LendingService'),
        participant(CATALOG, 'Catalog'),
        participant(otherCatalog, 'Catalog'),
      ],
      nodes: [
        node(CHECKOUT, SERVICE, 'checkout'),
        node(FIND, CATALOG, 'find'),
        node(otherFind, otherCatalog, 'find'),
      ],
      calls: [call(CHECKOUT, FIND, 1, 0), call(CHECKOUT, otherFind, 1, 1)],
      meta: { generatedAt: AT, maxDepth: 1 },
    });

    const source = emitSequenceDiagram(graph);
    expect(source).toContain('participant "Catalog" as Catalog\n');
    expect(source).toContain('participant "Catalog" as Catalog_2\n');
    expect(source).toContain('LendingService -> Catalog : find()');
    expect(source).toContain('LendingService -> Catalog_2 : find()');
  });

  it('sanitizes a name that would break the quoted label', () => {
    const nasty = makeParticipantId(URI, 'Box{"T"}');
    const graph = createCallGraph({
      root: CHECKOUT,
      participants: [participant(SERVICE, 'LendingService'), participant(nasty, 'Box{"T"}')],
      nodes: [node(CHECKOUT, SERVICE, 'checkout'), node(`${nasty}.of`, nasty, 'of')],
      calls: [call(CHECKOUT, `${nasty}.of`, 1, 0)],
      meta: { generatedAt: AT, maxDepth: 1 },
    });

    // Braces gone (they would close a block), quotes downgraded, and the alias
    // reduced to an identifier PlantUML will accept.
    expect(emitSequenceDiagram(graph)).toContain(`participant "Box'T'" as Box_T`);
    expect(emitSequenceDiagram(graph)).toContain('LendingService -> Box_T : of()');
  });
});

describe('recursion', () => {
  const OVERDUE = `${SERVICE}.overdueFine`;

  const recursive = createCallGraph({
    root: OVERDUE,
    participants: [participant(SERVICE, 'LendingService')],
    nodes: [node(OVERDUE, SERVICE, 'overdueFine')],
    // The walk records the self-call once and never follows it.
    calls: [call(OVERDUE, OVERDUE, 1, 0, 'recursion')],
    meta: { generatedAt: AT, maxDepth: 3 },
  });

  it('draws a self-message annotated as recursive', () => {
    const source = emitSequenceDiagram(recursive);
    expect(source).toContain('LendingService -> LendingService : overdueFine()');
    expect(source).toContain(
      'note right of LendingService: recursive call — overdueFine() is not expanded again',
    );
  });

  it('emits the self-message exactly once', () => {
    const source = emitSequenceDiagram(recursive);
    const arrows = source
      .split('\n')
      .filter((line) => line === 'LendingService -> LendingService : overdueFine()');
    expect(arrows).toHaveLength(1);
  });

  it('renders the recursive case in full', () => {
    expect(emitSequenceDiagram(recursive, { skinparams: false, staticNote: false })).toBe(
      `@startuml

participant "LendingService" as LendingService

LendingService -> LendingService : overdueFine()
activate LendingService
note right of LendingService: recursive call — overdueFine() is not expanded again
deactivate LendingService
@enduml
`,
    );
  });
});

describe('truncation at depth', () => {
  const truncated = chain(1, [call(CHECKOUT, FIND, 1, 0, 'truncated')]);

  it('keeps the message and marks it as collapsed with a delay marker', () => {
    const source = emitSequenceDiagram(truncated);
    // The spec: calls beyond the depth are *shown as collapsed messages marked
    // as truncated* — the arrow survives, and the gap is explicit.
    expect(source).toContain('LendingService -> Catalog : find()');
    expect(source).toContain(
      '...depth limit 1 reached — calls made by find() are not shown...',
    );
  });

  it('names the depth that stopped it', () => {
    expect(emitSequenceDiagram(chain(2, [call(CHECKOUT, FIND, 2, 0, 'truncated')]))).toContain(
      'depth limit 2 reached',
    );
  });

  it('does not expand a truncated callee even when the graph carries its calls', () => {
    // A hand-built graph that contradicts itself: the emitter trusts the marker.
    const contradictory = chain(1, [
      call(CHECKOUT, FIND, 1, 0, 'truncated'),
      call(FIND, GET, 2, 1),
    ]);
    const source = emitSequenceDiagram(contradictory);
    expect(source).toContain('...depth limit 1 reached');
    // The unreachable call is still not silently dropped — it is emitted flat.
    expect(source).toContain('Catalog -> Repository : get()');
  });
});

describe('external participants', () => {
  const DATE = makeExternalParticipantId('Date');
  const SET_DATE = `${DATE}.setDate`;

  const withExternal = createCallGraph({
    root: CHECKOUT,
    participants: [
      participant(SERVICE, 'LendingService'),
      participant(DATE, 'Date', { kind: 'external', isExternal: true }),
    ],
    nodes: [node(CHECKOUT, SERVICE, 'checkout'), node(SET_DATE, DATE, 'setDate', true)],
    calls: [call(CHECKOUT, SET_DATE, 1, 0)],
    meta: {
      generatedAt: AT,
      maxDepth: 3,
      includeExternal: true,
      notes: ['Call hierarchy reached 1 target outside the workspace.'],
    },
  });

  it('flags an external lifeline with a stereotype', () => {
    expect(emitSequenceDiagram(withExternal)).toContain('participant "Date" as Date <<external>>');
  });

  it('does not stereotype workspace lifelines', () => {
    expect(emitSequenceDiagram(withExternal)).toContain(
      'participant "LendingService" as LendingService\n',
    );
    expect(emitSequenceDiagram(chain())).not.toContain('<<external>>');
  });

  it('renders the graph notes next to the picture they qualify', () => {
    const source = emitSequenceDiagram(withExternal);
    expect(source).toContain('note as PARTIAL_DATA');
    expect(source).toContain('* Call hierarchy reached 1 target outside the workspace.');
  });

  it('suppresses the notes footer on request', () => {
    expect(emitSequenceDiagram(withExternal, { notesFooter: false })).not.toContain('PARTIAL_DATA');
  });
});

describe('the static-data caveat', () => {
  it('is present on every diagram, branch or no branch', () => {
    expect(emitSequenceDiagram(chain())).toContain('Static call sites, not observed execution:');
    expect(emitSequenceDiagram(chain())).toContain(
      'and conditional or repeated execution is not shown.',
    );
  });

  it('can be turned off for an embedder that states it itself', () => {
    expect(emitSequenceDiagram(chain(), { staticNote: false })).not.toContain(
      'Static call sites',
    );
  });
});

describe('empty and degenerate graphs', () => {
  it('renders a root with no calls as a valid, explicit diagram', () => {
    const empty = createCallGraph({
      root: CHECKOUT,
      participants: [participant(SERVICE, 'LendingService')],
      nodes: [node(CHECKOUT, SERVICE, 'checkout')],
      calls: [],
      meta: { generatedAt: AT, maxDepth: 3 },
    });

    expect(emitSequenceDiagram(empty, { skinparams: false, staticNote: false })).toBe(
      `@startuml

participant "LendingService" as LendingService

' no outgoing calls were reported for checkout
@enduml
`,
    );
  });

  it('survives a graph with nothing in it at all', () => {
    const nothing = createCallGraph({ root: 'gone', meta: { generatedAt: AT } });
    const source = emitSequenceDiagram(nothing, { skinparams: false, staticNote: false });
    expect(source).toBe("@startuml\n\n' no outgoing calls were reported for gone\n@enduml\n");
  });

  it('comments out a message whose endpoint has no participant rather than crashing', () => {
    const broken = createCallGraph({
      root: CHECKOUT,
      participants: [participant(SERVICE, 'LendingService')],
      nodes: [node(CHECKOUT, SERVICE, 'checkout')],
      calls: [call(CHECKOUT, 'ghost', 1, 0)],
      meta: { generatedAt: AT, maxDepth: 1 },
    });
    const source = emitSequenceDiagram(broken);
    expect(source).toContain("' message omitted:");
    expect(source).toContain('@enduml');
  });
});

describe('activation', () => {
  it('brackets an expanded callee', () => {
    const source = emitSequenceDiagram(chain());
    const lines = source.split('\n');
    expect(lines.indexOf('activate Catalog')).toBeGreaterThan(
      lines.indexOf('LendingService -> Catalog : find()'),
    );
    expect(lines.indexOf('deactivate Catalog')).toBeGreaterThan(
      lines.indexOf('Catalog -> Repository : get()'),
    );
  });

  it('can be switched off entirely', () => {
    const source = emitSequenceDiagram(chain(), { activation: false });
    expect(source).not.toContain('activate ');
    expect(source).not.toContain('deactivate ');
    expect(source).toContain('Catalog -> Repository : get()');
  });
});

describe('repeated callees', () => {
  it('draws both messages but expands the subtree only once', () => {
    const repeated = chain(3, [
      call(CHECKOUT, FIND, 1, 0),
      call(FIND, GET, 2, 1),
      call(CHECKOUT, FIND, 1, 2),
    ]);
    const source = emitSequenceDiagram(repeated);
    const finds = source.split('\n').filter((line) => line === 'LendingService -> Catalog : find()');
    const gets = source.split('\n').filter((line) => line === 'Catalog -> Repository : get()');
    expect(finds).toHaveLength(2);
    expect(gets).toHaveLength(1);
  });
});
