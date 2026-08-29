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
