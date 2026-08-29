import { describe, expect, it } from 'vitest';

import type { Range } from '../ir';

import type { PlainCallHierarchyItem, PlainOutgoingCall, UnorderedCall } from './mapCalls';
import {
  CallGraphBuilder,
  decideMarker,
  describeCallable,
  fileNameOf,
  findEnclosingCallable,
  firstCallSite,
  isCallableKind,
  isWorkspaceUri,
  orderCalls,
  sortByCallSite,
} from './mapCalls';
import type { PlainDocumentSymbol } from './mapSymbols';
import { SymbolKindCode, mapDocument } from './mapSymbols';

const URI = 'file:///w/src/services/lendingService.ts';
const ROOT = 'file:///w';

function range(startLine: number, startChar = 0, endLine = startLine, endChar = 40): Range {
  return { start: { line: startLine, character: startChar }, end: { line: endLine, character: endChar } };
}

/** `LendingService` with `checkout` and `overdueFine`, shaped like tsserver's reply. */
const LENDING_SERVICE: PlainDocumentSymbol = {
  name: 'LendingService',
  kind: SymbolKindCode.Class,
  range: range(5, 0, 31, 1),
  selectionRange: range(5, 13, 5, 27),
  children: [
    {
      name: 'checkout',
      kind: SymbolKindCode.Method,
      range: range(11, 2, 22, 3),
      selectionRange: range(11, 2, 11, 10),
      children: [],
    },
    {
      name: 'overdueFine',
      kind: SymbolKindCode.Method,
      range: range(25, 2, 30, 3),
      selectionRange: range(25, 2, 25, 13),
      children: [],
    },
    {
      name: 'catalog',
      kind: SymbolKindCode.Property,
      range: range(7, 4, 7, 30),
      selectionRange: range(7, 21, 7, 28),
      children: [],
    },
  ],
};

function item(
  name: string,
  uri: string,
  selection: Range,
  kind: number = SymbolKindCode.Method,
): PlainCallHierarchyItem {
  return { name, kind, uri, range: selection, selectionRange: selection };
}

describe('isCallableKind', () => {
  it('accepts the kinds a sequence diagram can start from', () => {
    for (const kind of [
      SymbolKindCode.Method,
      SymbolKindCode.Function,
      SymbolKindCode.Constructor,
      SymbolKindCode.Operator,
    ]) {
      expect(isCallableKind(kind)).toBe(true);
    }
  });

  it('rejects the kinds features/diagram-type-picker.feature says are not callable', () => {
    for (const kind of [SymbolKindCode.Class, SymbolKindCode.Enum, SymbolKindCode.Property]) {
      expect(isCallableKind(kind)).toBe(false);
    }
  });
});

describe('findEnclosingCallable', () => {
  it('finds the method whose body the cursor is in', () => {
    const found = findEnclosingCallable([LENDING_SERVICE], { line: 15, character: 8 });
    expect(found?.symbol.name).toBe('checkout');
    expect(found?.containerPath).toEqual(['LendingService']);
  });

  it('finds the method when the cursor is on its name', () => {
    expect(findEnclosingCallable([LENDING_SERVICE], { line: 11, character: 4 })?.symbol.name).toBe(
      'checkout',
    );
  });

  it('returns undefined in a class body but outside every member', () => {
    // Line 6 is the class's own line region between members.
    expect(findEnclosingCallable([LENDING_SERVICE], { line: 6, character: 0 })).toBeUndefined();
  });

  it('returns undefined outside the class entirely — the friendly-message path', () => {
    expect(findEnclosingCallable([LENDING_SERVICE], { line: 0, character: 0 })).toBeUndefined();
  });

  it('never resolves a non-callable member such as a property', () => {
    expect(findEnclosingCallable([LENDING_SERVICE], { line: 7, character: 24 })).toBeUndefined();
  });

  it('prefers the innermost callable — a callback inside a method wins', () => {
    const outer: PlainDocumentSymbol = {
      name: 'activeLoans',
      kind: SymbolKindCode.Method,
      range: range(16, 2, 18, 3),
      selectionRange: range(16, 2, 16, 13),
      children: [
        {
          name: 'predicate',
          kind: SymbolKindCode.Function,
          range: range(17, 20, 17, 60),
          selectionRange: range(17, 20, 17, 29),
          children: [],
        },
      ],
    };
    expect(findEnclosingCallable([outer], { line: 17, character: 30 })?.symbol.name).toBe(
      'predicate',
    );
    expect(findEnclosingCallable([outer], { line: 16, character: 4 })?.symbol.name).toBe(
      'activeLoans',
    );
  });
});

describe('isWorkspaceUri', () => {
  it('accepts a file under a workspace root', () => {
    expect(isWorkspaceUri(URI, [ROOT])).toBe(true);
  });

  it('rejects a file outside every root', () => {
    expect(isWorkspaceUri('file:///elsewhere/lib.es5.d.ts', [ROOT])).toBe(false);
  });

  it('rejects dependency directories even when they sit inside a root', () => {
    // On disk this is inside the workspace; it is still not the user's code.
    expect(isWorkspaceUri(`${ROOT}/node_modules/typescript/lib/lib.es5.d.ts`, [ROOT])).toBe(false);
    expect(isWorkspaceUri(`${ROOT}/.venv/lib/site.py`, [ROOT])).toBe(false);
  });

  it('does not treat a sibling directory with a shared prefix as inside', () => {
    expect(isWorkspaceUri('file:///workspace-other/a.ts', ['file:///workspace'])).toBe(false);
  });

  it('treats everything non-dependency as inside when no folder is open', () => {
    expect(isWorkspaceUri('file:///scratch/a.ts', [])).toBe(true);
    expect(isWorkspaceUri('file:///scratch/node_modules/a.ts', [])).toBe(false);
  });
});

describe('fileNameOf', () => {
  it('takes the last path segment', () => {
    expect(fileNameOf(URI)).toBe('lendingService.ts');
    expect(fileNameOf('file:///w/a/')).toBe('a');
  });
});

describe('describeCallable', () => {
  const entities = mapDocument(URI, [LENDING_SERVICE]).entities;

  it('puts a method on its class lifeline and keeps the entity join', () => {
    const described = describeCallable(item('checkout', URI, range(11, 2, 11, 10)), entities, false);
    expect(described.participant.name).toBe('LendingService');
    expect(described.participant.kind).toBe('entity');
    expect(described.participant.isExternal).toBe(false);
    expect(described.participant.entityId).toBe(entities[0]?.id);
    expect(described.node.symbolName).toBe('checkout');
    expect(described.node.participantId).toBe(described.participant.id);
  });

  it('falls back to a module lifeline named after the file for a free function', () => {
    const free = item('helper', URI, range(40, 0, 40, 6), SymbolKindCode.Function);
    const described = describeCallable(free, entities, false);
    expect(described.participant.kind).toBe('module');
    expect(described.participant.name).toBe('lendingService.ts');
    expect(described.participant.entityId).toBeUndefined();
  });

  it('flags a callee outside the workspace and gives it a uri-free id', () => {
    const setDate = item('setDate', 'file:///lib/lib.es5.d.ts', range(900, 4, 900, 11));
    const described = describeCallable(setDate, [], true);
    expect(described.participant.kind).toBe('external');
    expect(described.participant.isExternal).toBe(true);
    expect(described.node.isExternal).toBe(true);
    // No URI in the id: the same type reached through two lib files is one lifeline.
    expect(described.participant.id).toBe('external:lib.es5.d.ts');
  });

  it('names an external after its resolved container when the file was mapped', () => {
    const libUri = 'file:///lib/lib.es5.d.ts';
    const libEntities = mapDocument(libUri, [
      {
        name: 'Date',
        kind: SymbolKindCode.Interface,
        range: range(900, 0, 950, 1),
        selectionRange: range(900, 10, 900, 14),
        children: [],
      },
    ]).entities;
    const described = describeCallable(
      item('setDate', libUri, range(905, 4, 905, 11)),
      libEntities,
      true,
    );
    expect(described.participant.id).toBe('external:Date');
    expect(described.participant.name).toBe('Date');
  });

  it('gives two overloads at different positions distinct node ids', () => {
    const a = describeCallable(item('find', URI, range(11, 2, 11, 6)), entities, false);
    const b = describeCallable(item('find', URI, range(40, 2, 40, 6)), entities, false);
    expect(a.node.id).not.toBe(b.node.id);
  });
});

describe('sortByCallSite', () => {
  function outgoing(name: string, ...starts: [number, number][]): PlainOutgoingCall {
    return {
      to: item(name, URI, range(1)),
      fromRanges: starts.map(([line, character]) => range(line, character, line, character + 4)),
    };
  }

  it('orders by the earliest call site in the caller body', () => {
    const sorted = sortByCallSite([outgoing('notify', [21, 4]), outgoing('find', [13, 4])]);
    expect(sorted.map((call) => call.to.name)).toEqual(['find', 'notify']);
  });

  it('uses the earliest of several ranges for a callee called twice', () => {
    const sorted = sortByCallSite([
      outgoing('describe', [21, 40]),
      outgoing('addLoan', [20, 4], [5, 2]),
    ]);
    expect(sorted.map((call) => call.to.name)).toEqual(['addLoan', 'describe']);
  });

  it('breaks ties on the same line by character', () => {
    const sorted = sortByCallSite([outgoing('b', [18, 30]), outgoing('a', [18, 4])]);
    expect(sorted.map((call) => call.to.name)).toEqual(['a', 'b']);
  });

  it('sorts a callee with no reported range last, and stably by name', () => {
    const sorted = sortByCallSite([outgoing('z'), outgoing('a'), outgoing('mid', [3, 0])]);
    expect(sorted.map((call) => call.to.name)).toEqual(['mid', 'a', 'z']);
  });

  it('does not mutate its input', () => {
    const input = [outgoing('b', [9, 0]), outgoing('a', [1, 0])];
    sortByCallSite(input);
    expect(input.map((call) => call.to.name)).toEqual(['b', 'a']);
  });
});

describe('firstCallSite', () => {
  it('returns the earliest range, attributed to the caller file', () => {
    const call: PlainOutgoingCall = {
      to: item('addLoan', URI, range(1)),
      fromRanges: [range(20, 4, 20, 11), range(5, 2, 5, 9)],
    };
    expect(firstCallSite(call, URI)).toEqual({ uri: URI, range: range(5, 2, 5, 9) });
  });

  it('returns undefined when the server reported no range', () => {
    expect(firstCallSite({ to: item('x', URI, range(1)), fromRanges: [] }, URI)).toBeUndefined();
  });
});

describe('decideMarker', () => {
  // r → A → B, the parent chain a breadth-first walk records.
  const parents = new Map([
    ['r', 'r'],
    ['A', 'r'],
    ['B', 'A'],
  ]);

  it('marks a direct self-call as recursion', () => {
    expect(
      decideMarker({ callerId: 'A', calleeId: 'A', depth: 2, maxDepth: 5, parents }),
    ).toBe('recursion');
  });

  it('marks a call back to an ancestor on the path as recursion', () => {
    expect(
      decideMarker({ callerId: 'B', calleeId: 'r', depth: 3, maxDepth: 5, parents }),
    ).toBe('recursion');
  });

  it('does NOT mark a shared helper two siblings both call', () => {
    // `C` is not on B's path — calling it is ordinary reuse, not recursion.
    expect(
      decideMarker({ callerId: 'B', calleeId: 'C', depth: 3, maxDepth: 5, parents }),
    ).toBeUndefined();
  });

  it('marks a call that would land at the depth limit as truncated', () => {
    expect(
      decideMarker({ callerId: 'A', calleeId: 'C', depth: 2, maxDepth: 2, parents }),
    ).toBe('truncated');
  });

  it('prefers recursion over truncation at the limit', () => {
    // "we stopped because you set maxDepth" would send the user to a setting
    // that cannot help; the real answer is that the function calls itself.
    expect(
      decideMarker({ callerId: 'A', calleeId: 'A', depth: 2, maxDepth: 2, parents }),
    ).toBe('recursion');
  });

  it('leaves an ordinary call inside the limit unmarked', () => {
    expect(
      decideMarker({ callerId: 'A', calleeId: 'C', depth: 2, maxDepth: 5, parents }),
    ).toBeUndefined();
  });

  it('terminates on a malformed parent map rather than looping', () => {
    const cyclic = new Map([
      ['X', 'Y'],
      ['Y', 'X'],
    ]);
    expect(
      decideMarker({ callerId: 'X', calleeId: 'Z', depth: 1, maxDepth: 5, parents: cyclic }),
    ).toBeUndefined();
  });
});

describe('orderCalls', () => {
  const c = (from: string, to: string, depth: number, marker?: UnorderedCall['marker']): UnorderedCall => ({
    from,
    to,
    depth,
    ...(marker === undefined ? {} : { marker }),
  });

  it('turns a breadth-first walk into the depth-first order a reader expects', () => {
    // Collected level by level: root→A, root→B, then A→A1, B→B1.
    const collected = [c('r', 'A', 1), c('r', 'B', 1), c('A', 'A1', 2), c('B', 'B1', 2)];
    expect(orderCalls('r', collected).map((call) => `${call.from}->${call.to}`)).toEqual([
      'r->A',
      'A->A1',
      'r->B',
      'B->B1',
    ]);
  });

  it('preserves each caller sibling order', () => {
    const collected = [c('r', 'B', 1), c('r', 'A', 1)];
    expect(orderCalls('r', collected).map((call) => call.to)).toEqual(['B', 'A']);
  });

  it('never follows a marked call, so recursion cannot run away', () => {
    const collected = [c('r', 'r', 1, 'recursion')];
    expect(orderCalls('r', collected)).toHaveLength(1);
  });

  it('does not expand a truncated callee even if edges below it exist', () => {
    const collected = [c('r', 'A', 1, 'truncated'), c('A', 'A1', 2)];
    const ordered = orderCalls('r', collected);
    // Both survive — the second is appended as unreachable, never dropped.
    expect(ordered).toHaveLength(2);
    expect(ordered[0]?.to).toBe('A');
  });

  it('shows a repeated callee twice but expands its subtree once', () => {
    const collected = [c('r', 'A', 1), c('r', 'A', 1), c('A', 'A1', 2)];
    expect(orderCalls('r', collected).map((call) => `${call.from}->${call.to}`)).toEqual([
      'r->A',
      'A->A1',
      'r->A',
    ]);
  });

  it('appends unreachable edges rather than losing them', () => {
    const collected = [c('r', 'A', 1), c('orphan', 'X', 1)];
    expect(orderCalls('r', collected)).toHaveLength(2);
  });

  it('handles a cycle in a hand-built graph without recursing forever', () => {
    const collected = [c('r', 'A', 1), c('A', 'r', 2)];
    expect(orderCalls('r', collected)).toHaveLength(2);
  });
});

describe('CallGraphBuilder', () => {
  const entities = mapDocument(URI, [LENDING_SERVICE]).entities;
  const checkout = describeCallable(item('checkout', URI, range(11, 2, 11, 10)), entities, false);
  const overdue = describeCallable(item('overdueFine', URI, range(25, 2, 25, 13)), entities, false);

  it('is first-write-wins for participants and nodes', () => {
    const builder = new CallGraphBuilder();
    const first = builder.add(checkout);
    const again = builder.add(checkout);
    expect(again).toBe(first);

    const graph = builder.build(first.id, {
      generatedAt: '2026-08-30T00:00:00.000Z',
      maxDepth: 3,
      includeExternal: false,
    });
    expect(graph.nodes).toHaveLength(1);
    expect(graph.participants).toHaveLength(1);
  });

  it('numbers the calls densely in pre-order', () => {
    const builder = new CallGraphBuilder();
    const root = builder.add(checkout);
    const other = builder.add(overdue);
    builder.addCall({ from: root.id, to: other.id, depth: 1 });
    builder.addCall({ from: other.id, to: other.id, depth: 2, marker: 'recursion' });

    const graph = builder.build(root.id, {
      generatedAt: '2026-08-30T00:00:00.000Z',
      maxDepth: 3,
      includeExternal: false,
    });
    expect(graph.calls.map((call) => call.order)).toEqual([0, 1]);
    expect(graph.meta.truncated).toBe(false);
  });

  it('carries notes through, de-duplicated, and merges the caller-supplied ones', () => {
    const builder = new CallGraphBuilder();
    const root = builder.add(checkout);
    builder.note('same note');
    builder.note('same note');

    const graph = builder.build(root.id, {
      generatedAt: '2026-08-30T00:00:00.000Z',
      maxDepth: 3,
      includeExternal: false,
      notes: ['from the caller'],
    });
    expect(graph.meta.notes).toEqual(['from the caller', 'same note']);
  });
});
