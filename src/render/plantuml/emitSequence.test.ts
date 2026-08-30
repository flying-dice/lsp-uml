import { describe, expect, it } from 'vitest';

import type { Call, CallGraph, CallNode, CallParticipant } from '../../ir';
import { createCallGraph, makeExternalParticipantId, makeParticipantId } from '../../ir';

import { DEFAULT_SEQUENCE_HEADER, emitSequenceDiagram } from './emitSequence';

/**
 * Emit and strip the header block so a golden stays about the mapping.
 *
 * The emitter has no `skinparams` switch any more (boards/project-backlog/31,
 * KISS 0.45 — nothing in production ever set one), so the test trims output the
 * emitter really produced instead of asking for a different document.
 * "drops autonumber from the default header…" below still pins that the header
 * IS written, and which one.
 */
function bare(graph: CallGraph): string {
  const full = DEFAULT_SEQUENCE_HEADER.join('\n');
  const empty = DEFAULT_SEQUENCE_HEADER.filter((line) => line !== 'autonumber').join('\n');
  return emitSequenceDiagram(graph).replace(`\n\n${full}`, '').replace(`\n\n${empty}`, '');
}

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
    expect(bare(recursive)).toBe(
      `@startuml

participant "LendingService" as LendingService

LendingService -> LendingService : overdueFine()
activate LendingService
note right of LendingService: recursive call — overdueFine() is not expanded again
deactivate LendingService

note across
Static call sites, not observed execution:
message order follows the order calls appear in the source,
and conditional or repeated execution is not shown.
end note
@enduml
`,
    );
  });
});

describe('truncation at depth', () => {
  const truncated = chain(1, [call(CHECKOUT, FIND, 1, 0, 'truncated')]);

  it('keeps the message and marks it as collapsed', () => {
    const source = emitSequenceDiagram(truncated);
    // The spec: calls beyond the depth are *shown as collapsed messages marked
    // as truncated* — the arrow survives, and the gap is explicit.
    expect(source).toContain('LendingService -> Catalog : find()');
    expect(source).toContain(
      'note right of Catalog: depth limit 1 reached — calls made by find() are not shown',
    );
  });

  it('never uses the `...` delay marker, which cannot sit next to an activation', () => {
    // PlantUML: "You cannot Activate/Deactivate just after a ...". A truncated
    // call is normally inside a caller's activation bar, so the marker took the
    // whole diagram down (boards/project-backlog/25).
    expect(emitSequenceDiagram(truncated)).not.toContain('...');
    expect(
      emitSequenceDiagram(
        chain(3, [call(CHECKOUT, FIND, 1, 0), call(FIND, GET, 2, 1, 'truncated')]),
      ),
    ).not.toContain('...');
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
    expect(source).toContain('depth limit 1 reached');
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
    // A `legend`, never `note as <ALIAS>`: a named free-floating note is a
    // class-diagram construct and makes the whole sequence diagram a syntax
    // error (boards/project-backlog/25).
    expect(source).not.toContain('note as ');
    expect(source).toContain(
      [
        'legend',
        'Partial data — this diagram is not a complete picture:',
        '* Call hierarchy reached 1 target outside the workspace.',
        'endlegend',
      ].join('\n'),
    );
  });

  it('emits at most one legend, since PlantUML keeps only the last one', () => {
    const source = emitSequenceDiagram(withExternal);
    expect(source.split('\n').filter((line) => line === 'legend')).toHaveLength(1);
  });
});

describe('the static-data caveat', () => {
  it('is present on every diagram, branch or no branch', () => {
    expect(emitSequenceDiagram(chain())).toContain('Static call sites, not observed execution:');
    expect(emitSequenceDiagram(chain())).toContain(
      'and conditional or repeated execution is not shown.',
    );
  });

  it('cannot be turned off — there is no switch, deliberately', () => {
    // The emitter used to expose `staticNote: false`. A static call hierarchy
    // never sees a condition, so the caveat is never untrue; an option to omit
    // it was an option to publish a diagram that reads as observed execution.
    // Removed in boards/project-backlog/31.
    const options: Record<string, unknown> = { staticNote: false };
    expect(emitSequenceDiagram(chain(), options)).toContain('Static call sites');
  });

  it('uses `note across` while there is a lifeline for it to span', () => {
    expect(emitSequenceDiagram(chain())).toContain('\nnote across\nStatic call sites,');
  });

  it('falls back to the legend when there is no lifeline to span', () => {
    // `note across` on a participant-less diagram is itself a syntax error, so
    // the caveat moves into the legend rather than being dropped or emitted
    // broken (boards/project-backlog/25).
    const nothing = createCallGraph({
      root: 'gone',
      meta: { generatedAt: AT, notes: ['The language server reported no call hierarchy.'] },
    });
    const source = bare(nothing);
    expect(source).not.toContain('note across');
    expect(source).toBe(
      `@startuml

legend
No lifelines: no calls were reported for gone.

Static call sites, not observed execution:
message order follows the order calls appear in the source,
and conditional or repeated execution is not shown.

Partial data — this diagram is not a complete picture:
* The language server reported no call hierarchy.
endlegend
@enduml
`,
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

    expect(bare(empty)).toBe(
      `@startuml

participant "LendingService" as LendingService

' no outgoing calls were reported for checkout

note across
Static call sites, not observed execution:
message order follows the order calls appear in the source,
and conditional or repeated execution is not shown.
end note
@enduml
`,
    );
  });

  it('survives a graph with nothing in it at all', () => {
    // Not a comment: `@startuml`, a comment and `@enduml` is not a diagram, and
    // PlantUML answers it with a syntax error. The legend is both valid and the
    // only thing that tells the reader why the picture is empty.
    const nothing = createCallGraph({ root: 'gone', meta: { generatedAt: AT } });
    expect(bare(nothing)).toBe(
      [
        '@startuml',
        '',
        'legend',
        'No lifelines: no calls were reported for gone.',
        '',
        'Static call sites, not observed execution:',
        'message order follows the order calls appear in the source,',
        'and conditional or repeated execution is not shown.',
        'endlegend',
        '@enduml',
        '',
      ].join('\n'),
    );
  });

  it('drops autonumber from the default header when there is nothing to number', () => {
    // `autonumber` with no messages makes PlantUML guess "class diagram" and
    // then reject the directive, killing the whole render.
    const nothing = createCallGraph({ root: 'gone', meta: { generatedAt: AT } });
    expect(emitSequenceDiagram(nothing)).not.toContain('autonumber');
    expect(emitSequenceDiagram(nothing)).toContain('skinparam shadowing false');
    // A diagram that has messages still numbers them.
    expect(emitSequenceDiagram(chain())).toContain('autonumber');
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
