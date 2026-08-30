import { describe, expect, it } from 'vitest';

import type { Call, CallGraph, CallNode, CallParticipant, SourceLocation } from './index';
import {
  IR_VERSION,
  callsFrom,
  createCallGraph,
  findCallNode,
  findParticipant,
  isExternalParticipantId,
  makeCallNodeId,
  makeExternalParticipantId,
  makeParticipantId,
  mergeCallGraphs,
  orderCallsFrom,
  participantOf,
  participantsInFirstUseOrder,
  qualifiedCallName,
  withoutExternals,
} from './index';

const URI = 'file:///work/src/services/lendingService.ts';
const CATALOG_URI = 'file:///work/src/services/catalog.ts';

function at(line: number, character = 2): SourceLocation {
  return {
    uri: URI,
    range: { start: { line, character }, end: { line, character: character + 8 } },
  };
}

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

describe('identity', () => {
  it('builds a participant id from uri and container', () => {
    expect(makeParticipantId(URI, 'LendingService')).toBe(`${URI}#LendingService`);
  });

  it('marks external participant ids so they cannot be confused with a uri', () => {
    const id = makeExternalParticipantId('Date');
    expect(id).toBe('external:Date');
    expect(isExternalParticipantId(id)).toBe(true);
    expect(isExternalParticipantId(makeParticipantId(URI, 'LendingService'))).toBe(false);
  });

  it('includes the declaration position in a call node id so overloads stay distinct', () => {
    const owner = makeParticipantId(URI, 'LendingService');
    const first = makeCallNodeId(owner, 'checkout', at(11));
    const second = makeCallNodeId(owner, 'checkout', at(40));
    expect(first).not.toBe(second);
    expect(first).toBe(`${owner}.checkout@11:2`);
  });

  it('omits the position when the server reported no location', () => {
    expect(makeCallNodeId('external:Date', 'setDate')).toBe('external:Date.setDate');
  });
});

describe('createCallGraph', () => {
  it('stamps the IR version and defaults the empty collections', () => {
    const graph = createCallGraph({ root: 'r', meta: { generatedAt: '2026-08-30T00:00:00.000Z' } });
    expect(graph.meta.irVersion).toBe(IR_VERSION);
    expect(graph.meta.generatedAt).toBe('2026-08-30T00:00:00.000Z');
    expect(graph.participants).toEqual([]);
    expect(graph.nodes).toEqual([]);
    expect(graph.calls).toEqual([]);
    expect(graph.meta.maxDepth).toBe(0);
    expect(graph.meta.includeExternal).toBe(false);
  });

  it('derives truncated from the calls when it is not stated', () => {
    const plain = createCallGraph({ root: 'a', calls: [call('a', 'b', 1, 0)] });
    expect(plain.meta.truncated).toBe(false);

    const cut = createCallGraph({ root: 'a', calls: [call('a', 'b', 1, 0, 'truncated')] });
    expect(cut.meta.truncated).toBe(true);
  });

  it('lets an explicit truncated flag win — a walk may know more than its calls show', () => {
    const graph = createCallGraph({ root: 'a', calls: [], meta: { truncated: true } });
    expect(graph.meta.truncated).toBe(true);
  });
});

describe('queries', () => {
  const service = makeParticipantId(URI, 'LendingService');
  const catalog = makeParticipantId(CATALOG_URI, 'Catalog');
  const checkout = `${service}.checkout`;
  const find = `${catalog}.find`;

  const graph: CallGraph = createCallGraph({
    root: checkout,
    participants: [participant(service, 'LendingService'), participant(catalog, 'Catalog')],
    nodes: [node(checkout, service, 'checkout'), node(find, catalog, 'find')],
    calls: [call(checkout, find, 1, 0), call(checkout, find, 1, 1)],
    meta: { generatedAt: '2026-08-30T00:00:00.000Z', maxDepth: 3 },
  });

  it('finds nodes and participants by id', () => {
    expect(findCallNode(graph, find)?.symbolName).toBe('find');
    expect(findCallNode(graph, 'nope')).toBeUndefined();
    expect(findParticipant(graph, catalog)?.name).toBe('Catalog');
    expect(participantOf(graph, find)?.name).toBe('Catalog');
    expect(participantOf(graph, 'nope')).toBeUndefined();
  });

  it('qualifies a call name with its participant, falling back to the id', () => {
    expect(qualifiedCallName(graph, find)).toBe('Catalog.find');
    expect(qualifiedCallName(graph, 'nope')).toBe('nope');
  });

  it('keeps repeated calls as separate messages', () => {
    // The whole reason a CallGraph is not a UmlModel: mergeModels would collapse
    // these two into one edge (decisions/08).
    expect(callsFrom(graph, checkout)).toHaveLength(2);
  });
});

describe('participantsInFirstUseOrder', () => {
  it('puts the root first, then each participant as the calls reach it', () => {
    const a = makeParticipantId(URI, 'A');
    const b = makeParticipantId(URI, 'B');
    const c = makeParticipantId(URI, 'C');
    const graph = createCallGraph({
      root: 'a.run',
      // Deliberately shuffled relative to use order.
      participants: [participant(c, 'C'), participant(b, 'B'), participant(a, 'A')],
      nodes: [node('a.run', a, 'run'), node('b.step', b, 'step'), node('c.step', c, 'step')],
      calls: [call('a.run', 'b.step', 1, 0), call('a.run', 'c.step', 1, 1)],
    });

    expect(participantsInFirstUseOrder(graph).map((p) => p.name)).toEqual(['A', 'B', 'C']);
  });

  it('keeps a participant no call mentions rather than dropping it', () => {
    const a = makeParticipantId(URI, 'A');
    const orphan = makeParticipantId(URI, 'Orphan');
    const graph = createCallGraph({
      root: 'a.run',
      participants: [participant(a, 'A'), participant(orphan, 'Orphan')],
      nodes: [node('a.run', a, 'run')],
      calls: [],
    });

    expect(participantsInFirstUseOrder(graph).map((p) => p.name)).toEqual(['A', 'Orphan']);
  });
});

describe('orderCallsFrom', () => {
  it('renumbers a breadth-first walk into the order a sequence diagram is read in', () => {
    // Collected: root→A, root→B, A→A1, B→B1. Read: root→A, A→A1, root→B, B→B1.
    const ordered = orderCallsFrom('root', [
      { from: 'root', to: 'A' },
      { from: 'root', to: 'B' },
      { from: 'A', to: 'A1' },
      { from: 'B', to: 'B1' },
    ]);
    expect(ordered.map((c) => `${c.from}->${c.to}`)).toEqual([
      'root->A',
      'A->A1',
      'root->B',
      'B->B1',
    ]);
  });

  it('does not descend through a marked call — the walk never went there', () => {
    const ordered = orderCallsFrom('root', [
      { from: 'root', to: 'A', marker: 'truncated' as const },
      { from: 'A', to: 'A1' },
    ]);
    // `A→A1` is unreachable through a truncated edge, so it is appended rather
    // than nested — and never silently dropped.
    expect(ordered.map((c) => c.to)).toEqual(['A', 'A1']);
  });

  it('expands a callee reached twice only under its first message', () => {
    const ordered = orderCallsFrom('root', [
      { from: 'root', to: 'A' },
      { from: 'A', to: 'H' },
      { from: 'root', to: 'A' },
      { from: 'H', to: 'deep' },
    ]);
    expect(ordered.map((c) => `${c.from}->${c.to}`)).toEqual([
      'root->A',
      'A->H',
      'H->deep',
      'root->A',
    ]);
  });

  it('appends anything the root cannot reach instead of losing it', () => {
    const ordered = orderCallsFrom('root', [{ from: 'orphan', to: 'x' }]);
    expect(ordered).toHaveLength(1);
  });
});

/**
 * The expand-in-place merge (features/generate-sequence-diagram.feature,
 * "Expanding depth from within the diagram"; decisions/14).
 */
describe('mergeCallGraphs', () => {
  const service = makeParticipantId(URI, 'LendingService');
  const catalog = makeParticipantId(CATALOG_URI, 'Catalog');
  const store = makeParticipantId(CATALOG_URI, 'Store');

  const checkout = `${service}.checkout`;
  const find = `${catalog}.find`;
  const save = `${service}.save`;
  const get = `${store}.get`;

  const site = (line: number): SourceLocation => at(line, 4);

  /** `checkout → find (truncated)`, `checkout → save`. */
  function base(): CallGraph {
    return createCallGraph({
      root: checkout,
      participants: [participant(service, 'LendingService'), participant(catalog, 'Catalog')],
      nodes: [
        node(checkout, service, 'checkout'),
        node(find, catalog, 'find'),
        node(save, service, 'save'),
      ],
      calls: [
        { ...call(checkout, find, 1, 0, 'truncated'), callSite: site(12) },
        { ...call(checkout, save, 1, 1), callSite: site(13) },
      ],
      meta: { generatedAt: '2026-08-30T00:00:00.000Z', maxDepth: 1 },
    });
  }

  /** A walk rooted at `find`: `find → get`. */
  function addition(): CallGraph {
    return createCallGraph({
      root: find,
      participants: [participant(catalog, 'Catalog'), participant(store, 'Store')],
      nodes: [node(find, catalog, 'find'), node(get, store, 'get')],
      calls: [{ ...call(find, get, 1, 0), callSite: site(40) }],
      meta: { generatedAt: '2026-08-30T01:00:00.000Z', maxDepth: 1 },
    });
  }

  it('inserts the expanded subtree under its own caller, not at the bottom', () => {
    // The whole point: a sequence diagram reads top to bottom, so `find`'s
    // message must sit between `find` and `save`, not after both.
    const merged = mergeCallGraphs(base(), addition());
    expect(merged.calls.map((c) => `${c.from}->${c.to}`)).toEqual([
      `${checkout}->${find}`,
      `${find}->${get}`,
      `${checkout}->${save}`,
    ]);
    expect(merged.calls.map((c) => c.order)).toEqual([0, 1, 2]);
  });

  it('clears the truncation marker on the call it just followed', () => {
    const merged = mergeCallGraphs(base(), addition());
    expect(merged.calls[0]?.marker).toBeUndefined();
    expect(merged.meta.truncated).toBe(false);
  });

  it('appends new participants rather than re-sorting the columns', () => {
    // Lifeline columns are laid out in first-use order, so an expansion must
    // only ever add columns to the right of the ones the user is looking at.
    const merged = mergeCallGraphs(base(), addition());
    expect(merged.participants.map((p) => p.id)).toEqual([service, catalog, store]);
    expect(merged.nodes.map((n) => n.id)).toEqual([checkout, find, save, get]);
    expect(merged.root).toBe(checkout);
  });

  it('rebases the addition’s depths onto where the expanded node sits', () => {
    const merged = mergeCallGraphs(base(), addition());
    // `find` is at depth 1 in the base, so its own calls land at depth 2.
    expect(merged.calls.find((c) => c.to === get)?.depth).toBe(2);
    expect(merged.meta.maxDepth).toBe(2);
  });

  it('is idempotent — merging the same expansion twice adds nothing', () => {
    const once = mergeCallGraphs(base(), addition());
    const twice = mergeCallGraphs(once, addition());
    expect(twice.calls).toHaveLength(once.calls.length);
    expect(twice.nodes).toHaveLength(once.nodes.length);
    expect(twice.participants).toHaveLength(once.participants.length);
  });

  it('keeps duplicate messages that are genuinely two calls', () => {
    // Two calls to `get` from two places in `find`'s body are two messages, and
    // matching on `from|to` alone would collapse them — the exact mistake
    // `mergeModels` makes and decision 08 rejects.
    const twoSites = createCallGraph({
      root: find,
      participants: [participant(catalog, 'Catalog'), participant(store, 'Store')],
      nodes: [node(find, catalog, 'find'), node(get, store, 'get')],
      calls: [
        { ...call(find, get, 1, 0), callSite: site(40) },
        { ...call(find, get, 1, 1), callSite: site(44) },
      ],
      meta: { generatedAt: '2026-08-30T01:00:00.000Z', maxDepth: 1 },
    });
    const merged = mergeCallGraphs(base(), twoSites);
    expect(merged.calls.filter((c) => c.to === get)).toHaveLength(2);
  });

  it('merges notes without duplicating them', () => {
    const noted = createCallGraph({
      ...addition(),
      meta: { generatedAt: '2026-08-30T01:00:00.000Z', maxDepth: 1, notes: ['shared', 'fresh'] },
      root: find,
    });
    const withNote = createCallGraph({
      ...base(),
      meta: { generatedAt: '2026-08-30T00:00:00.000Z', maxDepth: 1, notes: ['shared'] },
      root: checkout,
    });
    expect(mergeCallGraphs(withNote, noted).meta.notes).toEqual(['shared', 'fresh']);
  });

  it('adds a subtree whose root the base has never heard of, rather than dropping it', () => {
    const stray = createCallGraph({
      root: 'orphan',
      participants: [participant(store, 'Store')],
      nodes: [node('orphan', store, 'orphan'), node(get, store, 'get')],
      calls: [call('orphan', get, 1, 0)],
      meta: { generatedAt: '2026-08-30T01:00:00.000Z', maxDepth: 1 },
    });
    const merged = mergeCallGraphs(base(), stray);
    expect(merged.calls).toHaveLength(3);
    // Unreachable from the root, so it is appended — visible, not silent.
    expect(merged.calls[2]?.from).toBe('orphan');
  });

  it('handles an expansion that found nothing — a leaf really is a leaf', () => {
    const leaf = createCallGraph({
      root: find,
      participants: [participant(catalog, 'Catalog')],
      nodes: [node(find, catalog, 'find')],
      calls: [],
      meta: { generatedAt: '2026-08-30T01:00:00.000Z', maxDepth: 1 },
    });
    const merged = mergeCallGraphs(base(), leaf);
    expect(merged.calls).toHaveLength(2);
    // The marker still goes: we looked, and there was nothing there.
    expect(merged.calls[0]?.marker).toBeUndefined();
  });
});

describe('withoutExternals', () => {
  const service = makeParticipantId(URI, 'LendingService');
  const date = makeExternalParticipantId('Date');
  const checkout = `${service}.checkout`;
  const setDate = `${date}.setDate`;
  const helper = `${service}.helper`;

  const graph = createCallGraph({
    root: checkout,
    participants: [
      participant(service, 'LendingService'),
      participant(date, 'Date', { kind: 'external', isExternal: true }),
    ],
    nodes: [
      node(checkout, service, 'checkout'),
      node(setDate, date, 'setDate', true),
      node(helper, service, 'helper'),
    ],
    calls: [
      call(checkout, setDate, 1, 0),
      call(checkout, helper, 1, 1),
      call(helper, setDate, 2, 2, 'truncated'),
    ],
    meta: { includeExternal: true, maxDepth: 2 },
  });

  it('drops external nodes, participants and every call touching them', () => {
    const filtered = withoutExternals(graph);
    expect(filtered.participants.map((p) => p.name)).toEqual(['LendingService']);
    expect(filtered.nodes.map((n) => n.id)).toEqual([checkout, helper]);
    expect(filtered.calls).toHaveLength(1);
    expect(filtered.calls[0]?.to).toBe(helper);
  });

  it('renumbers order densely so golden output has no holes', () => {
    expect(withoutExternals(graph).calls.map((c) => c.order)).toEqual([0]);
  });

  it('recomputes truncated — the only truncated call pointed at an external', () => {
    expect(graph.meta.truncated).toBe(true);
    expect(withoutExternals(graph).meta.truncated).toBe(false);
  });

  it('records what it removed rather than under-reporting silently', () => {
    const notes = withoutExternals(graph).meta.notes ?? [];
    expect(notes.some((note) => note.includes('outside the workspace'))).toBe(true);
    expect(notes.some((note) => note.includes('includeExternal'))).toBe(true);
  });

  it('is an identity when there is nothing external to remove', () => {
    const clean = createCallGraph({
      root: checkout,
      participants: [participant(service, 'LendingService')],
      nodes: [node(checkout, service, 'checkout')],
      calls: [],
    });
    expect(withoutExternals(clean)).toBe(clean);
  });
});
