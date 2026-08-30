import { describe, expect, it } from 'vitest';

import type { Call, CallGraph, CallNode, CallParticipant } from '../../ir';
import { createCallGraph, makeExternalParticipantId, makeParticipantId } from '../../ir';

import { DEFAULT_ACTIVITY_HEADER, emitActivityDiagram } from './emitActivity';

/**
 * Emit and strip the header block, so a golden stays about the mapping rather
 * than about the two `skinparam` lines. `renders the corpus chain exactly` below
 * pins the full document, header included.
 */
function bare(graph: CallGraph, options?: Parameters<typeof emitActivityDiagram>[1]): string {
  return emitActivityDiagram(graph, options).replace(
    `\n\n${DEFAULT_ACTIVITY_HEADER.join('\n')}`,
    '',
  );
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

function call(from: string, to: string, depth: number, order: number, marker?: Call['marker']): Call {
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

describe('emitActivityDiagram — the golden shape', () => {
  it('renders the corpus chain exactly, header and all', () => {
    expect(emitActivityDiagram(chain(), { title: 'LendingService.checkout' })).toBe(
      `@startuml
title LendingService.checkout

skinparam shadowing false
skinparam defaultFontName Sans-Serif

start
:Catalog.find();
partition "Catalog" {
  :Repository.get();
}
stop

legend
Static call sites, not observed execution:
message order follows the order calls appear in the source,
and conditional or repeated execution is not shown.

Conditional logic is not visible to the language server:
this shows calls in source order, not branches.
endlegend
@enduml
`,
    );
  });

  it('is deterministic — the same graph twice is byte-identical', () => {
    expect(emitActivityDiagram(chain())).toBe(emitActivityDiagram(chain()));
  });

  it('always opens and closes the diagram and ends with a newline', () => {
    const source = emitActivityDiagram(chain());
    expect(source.startsWith('@startuml\n')).toBe(true);
    expect(source.endsWith('@enduml\n')).toBe(true);
  });

  it('always brackets the flow in start and stop', () => {
    const lines = emitActivityDiagram(chain()).split('\n');
    expect(lines.filter((line) => line === 'start')).toHaveLength(1);
    expect(lines.filter((line) => line === 'stop')).toHaveLength(1);
    expect(lines.indexOf('stop')).toBeGreaterThan(lines.indexOf('start'));
  });

  it('does not carry the sequence emitter’s autonumber', () => {
    // Numbering actions would imply an execution sequence the walk cannot vouch
    // for — the whole point of the standing caveat below them.
    expect(emitActivityDiagram(chain())).not.toContain('autonumber');
  });
});

describe('no control flow is ever invented', () => {
  const fanOut = chain(3, [
    call(CHECKOUT, FIND, 1, 0),
    call(CHECKOUT, GET, 1, 1),
    call(CHECKOUT, FIND, 1, 2),
  ]);

  it('draws no decision diamond, on any graph', () => {
    for (const source of [emitActivityDiagram(chain()), emitActivityDiagram(fanOut)]) {
      expect(source).not.toMatch(/^if /m);
      expect(source).not.toMatch(/^else/m);
      expect(source).not.toMatch(/^endif/m);
      expect(source).not.toMatch(/^switch /m);
    }
  });

  it('draws fan-out sequentially, never as fork/join', () => {
    // Three calls from one caller are three call sites in source order, not
    // three parallel branches. Fork would replace the only ordering fact in the
    // data with a claim of concurrency (decisions/18).
    const source = emitActivityDiagram(fanOut);
    expect(source).not.toContain('fork');
    expect(source).not.toContain('end merge');
    const actions = source.split('\n').filter((line) => line.trim().startsWith(':'));
    expect(actions).toEqual([':Catalog.find();', ':Repository.get();', ':Catalog.find();']);
  });

  it('draws no loop construct, even for recursion', () => {
    const OVERDUE = `${SERVICE}.overdueFine`;
    const recursive = createCallGraph({
      root: OVERDUE,
      participants: [participant(SERVICE, 'LendingService')],
      nodes: [node(OVERDUE, SERVICE, 'overdueFine')],
      calls: [call(OVERDUE, OVERDUE, 1, 0, 'recursion')],
      meta: { generatedAt: AT, maxDepth: 3 },
    });
    // Line-anchored: "repeated" appears inside the standing caveat, which is a
    // sentence about execution rather than a loop construct.
    const source = emitActivityDiagram(recursive);
    expect(source).not.toMatch(/^repeat/m);
    expect(source).not.toMatch(/^while /m);
    expect(source).not.toMatch(/^backward/m);
    expect(source).not.toMatch(/^-->/m);
  });

  it('carries the no-branches caveat on every diagram, branch or no branch', () => {
    for (const graph of [chain(), fanOut]) {
      expect(emitActivityDiagram(graph)).toContain(
        'Conditional logic is not visible to the language server:\nthis shows calls in source order, not branches.',
      );
    }
  });

  it('carries the sequence view’s static-call disclosure verbatim', () => {
    // Verbatim is a code property: both emitters read STATIC_CALL_CAVEAT from
    // ./disclosures.ts (decisions/18).
    expect(emitActivityDiagram(chain())).toContain(
      [
        'Static call sites, not observed execution:',
        'message order follows the order calls appear in the source,',
        'and conditional or repeated execution is not shown.',
      ].join('\n'),
    );
  });

  it('has no switch to turn either caveat off', () => {
    const options: Record<string, unknown> = { staticNote: false, noBranchesNote: false };
    const source = emitActivityDiagram(chain(), options);
    expect(source).toContain('Static call sites');
    expect(source).toContain('not branches.');
  });
});

describe('nesting', () => {
  it('wraps an expanded callee’s calls in a partition named for its owner', () => {
    expect(bare(chain())).toContain(
      ['start', ':Catalog.find();', 'partition "Catalog" {', '  :Repository.get();', '}', 'stop'].join(
        '\n',
      ),
    );
  });

  it('nests partitions as deep as the walk went', () => {
    const DEEP = `${SERVICE}.audit`;
    const deep = createCallGraph({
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
        node(DEEP, SERVICE, 'audit'),
      ],
      calls: [call(CHECKOUT, FIND, 1, 0), call(FIND, GET, 2, 1), call(GET, DEEP, 3, 2)],
      meta: { generatedAt: AT, maxDepth: 3 },
    });

    expect(bare(deep)).toContain(
      [
        'start',
        ':Catalog.find();',
        'partition "Catalog" {',
        '  :Repository.get();',
        '  partition "Repository" {',
        '    :LendingService.audit();',
        '  }',
        '}',
        'stop',
      ].join('\n'),
    );
  });

  it('opens a box per expansion, so a same-owner nested call is still nested', () => {
    // The trap a group-by-entity rule falls into: `checkout → validate → find`
    // would flatten to two siblings and claim checkout called find, which it did
    // not. One box per expansion cannot make that claim.
    const VALIDATE = `${SERVICE}.validate`;
    const sameOwner = createCallGraph({
      root: CHECKOUT,
      participants: [participant(SERVICE, 'LendingService'), participant(CATALOG, 'Catalog')],
      nodes: [
        node(CHECKOUT, SERVICE, 'checkout'),
        node(VALIDATE, SERVICE, 'validate'),
        node(FIND, CATALOG, 'find'),
      ],
      calls: [call(CHECKOUT, VALIDATE, 1, 0), call(VALIDATE, FIND, 2, 1)],
      meta: { generatedAt: AT, maxDepth: 3 },
    });

    expect(bare(sameOwner)).toContain(
      [
        'start',
        ':LendingService.validate();',
        'partition "LendingService" {',
        '  :Catalog.find();',
        '}',
        'stop',
      ].join('\n'),
    );
  });

  it('gives a leaf call no box of its own', () => {
    const leafOnly = chain(3, [call(CHECKOUT, FIND, 1, 0)]);
    expect(bare(leafOnly)).toContain('start\n:Catalog.find();\nstop');
    expect(emitActivityDiagram(leafOnly)).not.toContain('partition');
  });

  it('draws both actions but expands a repeated callee only once', () => {
    const repeated = chain(3, [
      call(CHECKOUT, FIND, 1, 0),
      call(FIND, GET, 2, 1),
      call(CHECKOUT, FIND, 1, 2),
    ]);
    const source = emitActivityDiagram(repeated);
    const finds = source.split('\n').filter((line) => line.trim() === ':Catalog.find();');
    const gets = source.split('\n').filter((line) => line.trim() === ':Repository.get();');
    expect(finds).toHaveLength(2);
    expect(gets).toHaveLength(1);
  });
});

describe('recursion', () => {
  const OVERDUE = `${SERVICE}.overdueFine`;

  const recursive = createCallGraph({
    root: OVERDUE,
    participants: [participant(SERVICE, 'LendingService')],
    nodes: [node(OVERDUE, SERVICE, 'overdueFine')],
    calls: [call(OVERDUE, OVERDUE, 1, 0, 'recursion')],
    meta: { generatedAt: AT, maxDepth: 3 },
  });

  it('renders the recursive case in full', () => {
    expect(bare(recursive)).toBe(
      `@startuml

start
:LendingService.overdueFine();
note right: recursive call — overdueFine() is not expanded again
stop

legend
Static call sites, not observed execution:
message order follows the order calls appear in the source,
and conditional or repeated execution is not shown.

Conditional logic is not visible to the language server:
this shows calls in source order, not branches.
endlegend
@enduml
`,
    );
  });

  it('emits the action exactly once', () => {
    const actions = emitActivityDiagram(recursive)
      .split('\n')
      .filter((line) => line === ':LendingService.overdueFine();');
    expect(actions).toHaveLength(1);
  });
});

describe('truncation at depth', () => {
  const truncated = chain(1, [call(CHECKOUT, FIND, 1, 0, 'truncated')]);

  it('keeps the action and names the depth that stopped it', () => {
    // The action survives: an action that simply had no partition under it would
    // read as "this callee calls nothing", which is a different claim.
    const source = emitActivityDiagram(truncated);
    expect(source).toContain(':Catalog.find();');
    expect(source).toContain(
      'note right: depth limit 1 reached — calls made by find() are not shown',
    );
  });

  it('never uses the `...` delay marker', () => {
    expect(emitActivityDiagram(truncated)).not.toContain('...');
  });

  it('names whichever depth the walk was allowed', () => {
    expect(emitActivityDiagram(chain(2, [call(CHECKOUT, FIND, 2, 0, 'truncated')]))).toContain(
      'depth limit 2 reached',
    );
  });

  it('does not expand a truncated callee even when the graph carries its calls', () => {
    // A hand-built graph that contradicts itself: the emitter trusts the marker.
    const contradictory = chain(1, [
      call(CHECKOUT, FIND, 1, 0, 'truncated'),
      call(FIND, GET, 2, 1),
    ]);
    const source = emitActivityDiagram(contradictory);
    expect(source).toContain('depth limit 1 reached');
    expect(source).not.toContain('partition');
    // The unreachable call is still not silently dropped — it is emitted flat.
    expect(source).toContain(':Repository.get();');
  });

  it('puts the marker note inside the partition it belongs to', () => {
    const nested = chain(2, [call(CHECKOUT, FIND, 1, 0), call(FIND, GET, 2, 1, 'truncated')]);
    expect(bare(nested)).toContain(
      [
        ':Catalog.find();',
        'partition "Catalog" {',
        '  :Repository.get();',
        '  note right: depth limit 2 reached — calls made by get() are not shown',
        '}',
      ].join('\n'),
    );
  });
});

describe('owners and external callees', () => {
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

  it('qualifies every action with its owner, external or not', () => {
    expect(emitActivityDiagram(withExternal)).toContain(':Date.setDate();');
    expect(emitActivityDiagram(chain())).toContain(':Catalog.find();');
  });

  it('falls back to the owner in the node id when the participant is missing', () => {
    // A hand-built or partially merged graph: the action is still attributable.
    const orphaned = createCallGraph({
      root: CHECKOUT,
      participants: [participant(SERVICE, 'LendingService')],
      nodes: [node(CHECKOUT, SERVICE, 'checkout'), node(FIND, CATALOG, 'find')],
      calls: [call(CHECKOUT, FIND, 1, 0)],
      meta: { generatedAt: AT, maxDepth: 1 },
    });
    expect(emitActivityDiagram(orphaned)).toContain(':Catalog.find();');
  });

  it('renders the graph notes next to the picture they qualify', () => {
    const source = emitActivityDiagram(withExternal);
    expect(source).not.toContain('note as ');
    expect(source).toContain(
      [
        'Partial data — this diagram is not a complete picture:',
        '* Call hierarchy reached 1 target outside the workspace.',
        'endlegend',
      ].join('\n'),
    );
  });

  it('emits at most one legend, since PlantUML keeps only the last one', () => {
    expect(
      emitActivityDiagram(withExternal)
        .split('\n')
        .filter((line) => line === 'legend'),
    ).toHaveLength(1);
  });
});

describe('escaping', () => {
  it('strips the characters that would end an action or close a partition', () => {
    const nasty = makeParticipantId(URI, 'Box{"T"}');
    const graph = createCallGraph({
      root: CHECKOUT,
      participants: [participant(SERVICE, 'LendingService'), participant(nasty, 'Box{"T"}')],
      nodes: [node(CHECKOUT, SERVICE, 'checkout'), node(`${nasty}.of`, nasty, 'of;now')],
      calls: [call(CHECKOUT, `${nasty}.of`, 1, 0)],
      meta: { generatedAt: AT, maxDepth: 1 },
    });

    const source = emitActivityDiagram(graph);
    // Braces gone (a `}` closes the partition early), quotes downgraded, and the
    // `;` that would cut the label in half replaced.
    expect(source).toContain(`:Box'T'.of now();`);
    expect(source).not.toContain('{"T"}');
  });

  it('collapses newlines, which would end the statement', () => {
    const multiline = makeParticipantId(URI, 'Two\nLines');
    const graph = createCallGraph({
      root: CHECKOUT,
      participants: [participant(SERVICE, 'LendingService'), participant(multiline, 'Two\nLines')],
      nodes: [node(CHECKOUT, SERVICE, 'checkout'), node(`${multiline}.go`, multiline, 'go')],
      calls: [call(CHECKOUT, `${multiline}.go`, 1, 0)],
      meta: { generatedAt: AT, maxDepth: 1 },
    });
    expect(emitActivityDiagram(graph)).toContain(':Two Lines.go();');
  });

  it('sanitizes a partition label', () => {
    const hostile = makeParticipantId(URI, 'Weird');
    const graph = createCallGraph({
      root: CHECKOUT,
      participants: [
        participant(SERVICE, 'LendingService'),
        participant(hostile, 'Box{"T"} -- note as X'),
      ],
      nodes: [
        node(CHECKOUT, SERVICE, 'checkout'),
        node(`${hostile}.a`, hostile, 'a'),
        node(`${hostile}.b`, hostile, 'b'),
      ],
      calls: [call(CHECKOUT, `${hostile}.a`, 1, 0), call(`${hostile}.a`, `${hostile}.b`, 2, 1)],
      meta: { generatedAt: AT, maxDepth: 2 },
    });
    expect(emitActivityDiagram(graph)).toContain(`partition "Box'T' -- note as X" {`);
  });

  it('sanitizes the title and the notes', () => {
    const source = emitActivityDiagram(
      createCallGraph({
        root: CHECKOUT,
        participants: [participant(SERVICE, 'LendingService')],
        nodes: [node(CHECKOUT, SERVICE, 'checkout')],
        meta: { generatedAt: AT, maxDepth: 1, notes: ['A note with "quotes" and {braces}.'] },
      }),
      { title: 'Weird."quoted".{braced}' },
    );
    expect(source).toContain(`title Weird.'quoted'.braced`);
    expect(source).toContain(`* A note with 'quotes' and braces.`);
  });
});

describe('empty and degenerate graphs', () => {
  const noCalls = createCallGraph({
    root: CHECKOUT,
    participants: [participant(SERVICE, 'LendingService')],
    nodes: [node(CHECKOUT, SERVICE, 'checkout')],
    calls: [],
    meta: { generatedAt: AT, maxDepth: 3 },
  });

  it('renders a root with no calls as a valid, explicit diagram', () => {
    expect(bare(noCalls)).toBe(
      `@startuml

start
stop

legend
No actions: no calls were reported for checkout.

Static call sites, not observed execution:
message order follows the order calls appear in the source,
and conditional or repeated execution is not shown.

Conditional logic is not visible to the language server:
this shows calls in source order, not branches.
endlegend
@enduml
`,
    );
  });

  it('survives a graph with nothing in it at all', () => {
    const nothing = createCallGraph({ root: 'gone', meta: { generatedAt: AT } });
    expect(bare(nothing)).toContain('No actions: no calls were reported for gone.');
    expect(bare(nothing)).toContain('start\nstop');
  });

  it('comments out an action whose callee has no node rather than inventing one', () => {
    const broken = createCallGraph({
      root: CHECKOUT,
      participants: [participant(SERVICE, 'LendingService')],
      nodes: [node(CHECKOUT, SERVICE, 'checkout')],
      calls: [call(CHECKOUT, 'ghost', 1, 0)],
      meta: { generatedAt: AT, maxDepth: 1 },
    });
    const source = emitActivityDiagram(broken);
    expect(source).toContain("' action omitted: ghost");
    expect(source).toContain('@enduml');
  });
});

describe('declared action names (decisions/18 — authored annotations)', () => {
  it('uses a declared name in place of the callee symbol', () => {
    const source = emitActivityDiagram(chain(), {
      declaredNames: new Map([[FIND, 'Validate loan']]),
    });
    expect(source).toContain(':Validate loan;');
    expect(source).not.toContain(':Catalog.find();');
  });

  it('discloses that a label did not come from the language server', () => {
    const source = emitActivityDiagram(chain(), {
      declaredNames: new Map([[FIND, 'Validate loan']]),
    });
    expect(source).toContain(
      'Some actions are labelled from names declared in the source, not from the callable they call.',
    );
  });

  it('says nothing about provenance when every label is a symbol', () => {
    expect(emitActivityDiagram(chain())).not.toContain('labelled from names declared');
  });

  it('decorates only — it adds no action, drops none, and reorders nothing', () => {
    const plain = emitActivityDiagram(chain())
      .split('\n')
      .filter((line) => line.trim().startsWith(':')).length;
    const labelled = emitActivityDiagram(chain(), {
      declaredNames: new Map([[FIND, 'Validate loan']]),
    })
      .split('\n')
      .filter((line) => line.trim().startsWith(':')).length;
    expect(labelled).toBe(plain);
  });

  it('ignores a declared name that sanitizes away to nothing', () => {
    const source = emitActivityDiagram(chain(), { declaredNames: new Map([[FIND, '  {} ']]) });
    expect(source).toContain(':Catalog.find();');
    expect(source).not.toContain('labelled from names declared');
  });
});
