/**
 * Unit tests for the pure LSP-shape → IR mapping.
 *
 * These run under bare vitest with no `vscode` module in sight, which is the
 * whole point of keeping the mapping out of the adapter: every awkward shape a
 * language server can emit is reproducible here as a literal, including ones
 * the corpus does not contain (namespaces, inner classes, C#-style events).
 *
 * Where a fixture mirrors something the card-01 spike actually observed from
 * tsserver, the test says so — those are regression guards for real behaviour,
 * not invented cases.
 */

import { describe, expect, it } from 'vitest';

import type { Range, UmlEntity } from '../ir';
import { COMPLETENESS_NONE, makeEntityId } from '../ir';
import type { PlainDocumentSymbol } from './mapSymbols';
import {
  STRUCTURE_ONLY,
  SymbolKindCode,
  hierarchyKindFor,
  isEntitySymbol,
  mapDocument,
  mapDocumentModel,
  mapDocumentSymbols,
  relationshipsFromImplementations,
  resolveDeclarationAt,
  resolveEntityAt,
  toEntityKind,
  toMemberKind,
  withCompletenessAxis,
  withMemberDetails,
} from './mapSymbols';

const URI = 'file:///work/src/library.ts';

function range(startLine: number, endLine = startLine, startChar = 0, endChar = 40): Range {
  return {
    start: { line: startLine, character: startChar },
    end: { line: endLine, character: endChar },
  };
}

function symbol(
  name: string,
  kind: number,
  lines: readonly [number, number],
  extras: Partial<PlainDocumentSymbol> = {},
): PlainDocumentSymbol {
  return {
    name,
    kind,
    range: range(lines[0], lines[1]),
    selectionRange: range(lines[0], lines[0], 6, 6 + name.length),
    ...extras,
  };
}

describe('kind mapping', () => {
  it('treats only type-like symbols as entities', () => {
    expect(isEntitySymbol(SymbolKindCode.Class)).toBe(true);
    expect(isEntitySymbol(SymbolKindCode.Interface)).toBe(true);
    expect(isEntitySymbol(SymbolKindCode.Enum)).toBe(true);
    expect(isEntitySymbol(SymbolKindCode.Struct)).toBe(true);
    expect(isEntitySymbol(SymbolKindCode.Function)).toBe(false);
    expect(isEntitySymbol(SymbolKindCode.Variable)).toBe(false);
  });

  it('refuses to turn a JSON object into a class', () => {
    // The JSON language server reports every `{}` as SymbolKind.Object. If
    // Object were an entity kind, harvesting a workspace would produce a box
    // per package.json stanza.
    expect(isEntitySymbol(SymbolKindCode.Object)).toBe(false);
    expect(toEntityKind(SymbolKindCode.Object)).toBe('unknown');
  });

  it('maps callables, values and constructors to member kinds', () => {
    expect(toMemberKind(SymbolKindCode.Method, 'class')).toBe('method');
    expect(toMemberKind(SymbolKindCode.Function, 'class')).toBe('method');
    expect(toMemberKind(SymbolKindCode.Operator, 'class')).toBe('method');
    expect(toMemberKind(SymbolKindCode.Constructor, 'class')).toBe('constructor');
    expect(toMemberKind(SymbolKindCode.Property, 'class')).toBe('property');
    expect(toMemberKind(SymbolKindCode.Field, 'class')).toBe('field');
    expect(toMemberKind(SymbolKindCode.Event, 'class')).toBe('field');
  });

  it('maps enum children to enumMember whatever kind the server claims', () => {
    // The card-01 finding: tsserver labels LoanStatus.Active a `Variable`.
    expect(toMemberKind(SymbolKindCode.Variable, 'enum')).toBe('enumMember');
    expect(toMemberKind(SymbolKindCode.Constant, 'enum')).toBe('enumMember');
    expect(toMemberKind(SymbolKindCode.EnumMember, 'enum')).toBe('enumMember');
    // ...but the same kind inside a class is a field, not an enum member.
    expect(toMemberKind(SymbolKindCode.Variable, 'class')).toBe('field');
  });

  it('returns undefined for children that are not members at all', () => {
    expect(toMemberKind(SymbolKindCode.Class, 'class')).toBeUndefined();
    expect(toMemberKind(SymbolKindCode.TypeParameter, 'class')).toBeUndefined();
    expect(toMemberKind(SymbolKindCode.Interface, 'interface')).toBeUndefined();
  });

  it('calls interface and trait realisation, everything else extension', () => {
    expect(hierarchyKindFor('interface')).toBe('implementation');
    expect(hierarchyKindFor('trait')).toBe('implementation');
    expect(hierarchyKindFor('class')).toBe('inheritance');
    expect(hierarchyKindFor('struct')).toBe('inheritance');
    expect(hierarchyKindFor('unknown')).toBe('inheritance');
  });
});

describe('mapDocumentSymbols', () => {
  it('maps a class with members, ids, locations and completeness', () => {
    const entities = mapDocumentSymbols(URI, [
      symbol('Book', SymbolKindCode.Class, [10, 30], {
        children: [
          symbol('title', SymbolKindCode.Property, [11, 11]),
          symbol('describe', SymbolKindCode.Method, [13, 15]),
        ],
      }),
    ]);

    expect(entities).toHaveLength(1);
    const book = entities[0]!;
    expect(book.id).toBe(makeEntityId(URI, 'Book'));
    expect(book.name).toBe('Book');
    expect(book.qualifiedName).toBe('Book');
    expect(book.kind).toBe('class');
    expect(book.location).toEqual({ uri: URI, range: range(10, 30) });
    expect(book.completeness).toEqual(STRUCTURE_ONLY);
    expect(book.members.map((member) => [member.name, member.kind])).toEqual([
      ['title', 'property'],
      ['describe', 'method'],
    ]);
  });

  it('reports visibility as unknown rather than guessing public', () => {
    // DocumentSymbol carries no modifiers and no other provider reports them.
    // docs/07-ir-reference.md forbids quietly promoting that to `public`.
    const [entity] = mapDocumentSymbols(URI, [
      symbol('Member', SymbolKindCode.Class, [0, 5], {
        children: [symbol('loans', SymbolKindCode.Field, [1, 1])],
      }),
    ]);
    expect(entity!.members[0]!.visibility).toBe('unknown');
    expect(entity!.members[0]!.isStatic).toBeUndefined();
    expect(entity!.members[0]!.isAbstract).toBeUndefined();
  });

  it('sorts members by source position, not provider order', () => {
    // tsserver returns MediaItem's members alphabetised; source order is
    // constructor, id, title, year, loanPeriodDays, describe.
    const entities = mapDocumentSymbols(URI, [
      symbol('MediaItem', SymbolKindCode.Class, [2, 15], {
        children: [
          symbol('constructor', SymbolKindCode.Constructor, [3, 7]),
          symbol('describe', SymbolKindCode.Method, [12, 14]),
          symbol('id', SymbolKindCode.Property, [4, 4]),
          symbol('loanPeriodDays', SymbolKindCode.Method, [10, 10]),
          symbol('title', SymbolKindCode.Property, [5, 5]),
          symbol('year', SymbolKindCode.Property, [6, 6]),
        ],
      }),
    ]);

    expect(entities[0]!.members.map((member) => member.name)).toEqual([
      'constructor',
      'id',
      'title',
      'year',
      'loanPeriodDays',
      'describe',
    ]);
  });

  it('keeps overloads as distinct members', () => {
    const entities = mapDocumentSymbols(URI, [
      symbol('Catalog', SymbolKindCode.Class, [0, 20], {
        children: [
          symbol('find', SymbolKindCode.Method, [2, 3]),
          symbol('find', SymbolKindCode.Method, [5, 6]),
          symbol('find', SymbolKindCode.Method, [8, 9]),
        ],
      }),
    ]);
    expect(entities[0]!.members).toHaveLength(3);
    expect(entities[0]!.members.map((member) => member.location.range.start.line)).toEqual([2, 5, 8]);
  });

  it('maps an enum whose members the server calls Variable', () => {
    const entities = mapDocumentSymbols(URI, [
      symbol('LoanStatus', SymbolKindCode.Enum, [0, 4], {
        children: [
          symbol('Active', SymbolKindCode.Variable, [1, 1]),
          symbol('Overdue', SymbolKindCode.Variable, [2, 2]),
          symbol('Returned', SymbolKindCode.Variable, [3, 3]),
        ],
      }),
    ]);
    expect(entities[0]!.kind).toBe('enum');
    expect(entities[0]!.members.map((member) => member.kind)).toEqual([
      'enumMember',
      'enumMember',
      'enumMember',
    ]);
  });

  it('drops empty and whitespace-only detail, keeps real detail', () => {
    // tsserver sends "" for everything; gopls and rust-analyzer send signatures.
    const entities = mapDocumentSymbols(URI, [
      symbol('Repo', SymbolKindCode.Class, [0, 9], {
        children: [
          symbol('a', SymbolKindCode.Method, [1, 1], { detail: '' }),
          symbol('b', SymbolKindCode.Method, [2, 2], { detail: '   ' }),
          symbol('c', SymbolKindCode.Method, [3, 3]),
          symbol('d', SymbolKindCode.Method, [4, 4], { detail: '(id: string) => T' }),
        ],
      }),
    ]);
    const details = entities[0]!.members.map((member) => member.detail);
    expect(details).toEqual([undefined, undefined, undefined, '(id: string) => T']);
  });

  it('promotes a nested type to its own entity with a dotted qualified name', () => {
    const entities = mapDocumentSymbols(URI, [
      symbol('Library', SymbolKindCode.Class, [0, 40], {
        children: [
          symbol('open', SymbolKindCode.Method, [1, 2]),
          symbol('Book', SymbolKindCode.Class, [10, 20], {
            children: [symbol('title', SymbolKindCode.Property, [11, 11])],
          }),
        ],
      }),
    ]);

    expect(entities.map((entity) => entity.qualifiedName)).toEqual(['Library.Book', 'Library']);
    const library = entities.find((entity) => entity.name === 'Library')!;
    expect(library.members.map((member) => member.name)).toEqual(['open']);
    const book = entities.find((entity) => entity.name === 'Book')!;
    expect(book.id).toBe(makeEntityId(URI, 'Library.Book'));
  });

  it('walks through namespaces without emitting a box for them', () => {
    const entities = mapDocumentSymbols(URI, [
      symbol('Domain', SymbolKindCode.Namespace, [0, 50], {
        children: [
          symbol('Media', SymbolKindCode.Module, [1, 40], {
            children: [symbol('Book', SymbolKindCode.Class, [2, 10])],
          }),
        ],
      }),
    ]);
    expect(entities).toHaveLength(1);
    expect(entities[0]!.qualifiedName).toBe('Domain.Media.Book');
  });

  it('finds types nested inside a function', () => {
    const entities = mapDocumentSymbols(URI, [
      symbol('makeStore', SymbolKindCode.Function, [0, 20], {
        children: [symbol('Store', SymbolKindCode.Class, [1, 10])],
      }),
    ]);
    expect(entities.map((entity) => entity.qualifiedName)).toEqual(['makeStore.Store']);
  });

  it('returns an empty entity list for a document with no symbols', () => {
    // The re-export barrel case: corpus/typescript/src/index.ts answers `[]`.
    expect(mapDocumentSymbols(URI, [])).toEqual([]);
  });

  it('tolerates a symbol with no children array at all', () => {
    const entities = mapDocumentSymbols(URI, [symbol('Marker', SymbolKindCode.Interface, [0, 1])]);
    expect(entities[0]!.members).toEqual([]);
    expect(entities[0]!.completeness.members).toBe('full');
  });

  it('exposes the identifier position as the provider anchor', () => {
    const { anchors } = mapDocument(URI, [symbol('Book', SymbolKindCode.Class, [10, 30])]);
    expect(anchors.get(makeEntityId(URI, 'Book'))).toEqual({
      start: { line: 10, character: 6 },
      end: { line: 10, character: 10 },
    });
  });

  it('stamps the structure phase and a caller-supplied timestamp', () => {
    const model = mapDocumentModel(URI, [symbol('Book', SymbolKindCode.Class, [0, 1])], '2026-08-30T00:00:00.000Z');
    expect(model.meta.phases).toEqual(['structure']);
    expect(model.meta.generatedAt).toBe('2026-08-30T00:00:00.000Z');
    expect(model.entities).toHaveLength(1);
  });
});

describe('resolveEntityAt', () => {
  const entities = mapDocumentSymbols(URI, [
    symbol('Outer', SymbolKindCode.Class, [0, 40], {
      children: [symbol('Inner', SymbolKindCode.Class, [10, 20])],
    }),
  ]);

  it('picks the innermost containing entity', () => {
    const hit = resolveEntityAt(entities, { uri: URI, position: { line: 12, character: 4 } });
    expect(hit?.qualifiedName).toBe('Outer.Inner');
  });

  it('picks the outer entity outside the nested range', () => {
    const hit = resolveEntityAt(entities, { uri: URI, position: { line: 3, character: 4 } });
    expect(hit?.qualifiedName).toBe('Outer');
  });

  it('returns undefined for a different file', () => {
    const hit = resolveEntityAt(entities, {
      uri: 'file:///work/src/other.ts',
      position: { line: 12, character: 4 },
    });
    expect(hit).toBeUndefined();
  });

  it('returns undefined outside every entity', () => {
    expect(
      resolveEntityAt(entities, { uri: URI, position: { line: 99, character: 0 } }),
    ).toBeUndefined();
  });

  it('respects character bounds on the first and last line', () => {
    const single: readonly UmlEntity[] = [
      {
        id: 'x',
        name: 'X',
        qualifiedName: 'X',
        kind: 'class',
        members: [],
        location: { uri: URI, range: { start: { line: 5, character: 4 }, end: { line: 5, character: 9 } } },
        completeness: COMPLETENESS_NONE,
      },
    ];
    expect(resolveEntityAt(single, { uri: URI, position: { line: 5, character: 3 } })).toBeUndefined();
    expect(resolveEntityAt(single, { uri: URI, position: { line: 5, character: 4 } })).toBeDefined();
    expect(resolveEntityAt(single, { uri: URI, position: { line: 5, character: 9 } })).toBeDefined();
    expect(resolveEntityAt(single, { uri: URI, position: { line: 5, character: 10 } })).toBeUndefined();
  });
});

describe('resolveDeclarationAt', () => {
  // `symbol()` puts each identifier at characters 6..6+name.length of the
  // declaration's first line, matching how tsserver reports selectionRange.
  const { entities, anchors } = mapDocument(URI, [
    symbol('Member', SymbolKindCode.Class, [2, 18], {
      children: [symbol('loans', SymbolKindCode.Field, [3, 3])],
    }),
  ]);

  it('resolves a hit that lands on the identifier', () => {
    const hit = resolveDeclarationAt(entities, anchors, {
      uri: URI,
      position: { line: 2, character: 6 },
    });
    expect(hit?.name).toBe('Member');
  });

  it('resolves a hit on the first character of the declaration', () => {
    const hit = resolveDeclarationAt(entities, anchors, {
      uri: URI,
      position: { line: 2, character: 0 },
    });
    expect(hit?.name).toBe('Member');
  });

  it('rejects a hit that is merely inside the body', () => {
    // The bug this rule exists to fix: tsserver returns the `[]` in
    // `private readonly loans: Loan[] = []` as an "implementation" of Loan.
    // Body containment would have called that an inheritance edge.
    const hit = resolveDeclarationAt(entities, anchors, {
      uri: URI,
      position: { line: 3, character: 35 },
    });
    expect(hit).toBeUndefined();
    // ...whereas the looser primitive does resolve it, which is why hierarchy
    // resolution must not use that one.
    expect(resolveEntityAt(entities, { uri: URI, position: { line: 3, character: 35 } })?.name).toBe(
      'Member',
    );
  });

  it('rejects a hit in another file', () => {
    expect(
      resolveDeclarationAt(entities, anchors, {
        uri: 'file:///work/src/other.ts',
        position: { line: 2, character: 6 },
      }),
    ).toBeUndefined();
  });
});

describe('relationshipsFromImplementations', () => {
  // Mirrors corpus/typescript/src/domain/media.ts and the observed provider
  // answer: asking MediaItem for implementations returns MediaItem, Book, Dvd,
  // each located at its own identifier.
  const { entities, anchors } = mapDocument(URI, [
    symbol('MediaItem', SymbolKindCode.Class, [2, 15]),
    symbol('Book', SymbolKindCode.Class, [17, 35]),
    symbol('Dvd', SymbolKindCode.Class, [37, 52]),
  ]);
  const mediaItem = entities.find((entity) => entity.name === 'MediaItem')!;

  /** A hit on the identifier of the type declared at `line`. */
  const at = (line: number) => ({ uri: URI, position: { line, character: 6 } });

  it('reverses the provider direction into subtype ──▷ supertype edges', () => {
    const edges = relationshipsFromImplementations(
      mediaItem,
      [at(2), at(17), at(37)],
      entities,
      anchors,
    );
    expect(edges).toEqual([
      { from: makeEntityId(URI, 'Book'), to: makeEntityId(URI, 'MediaItem'), kind: 'inheritance' },
      { from: makeEntityId(URI, 'Dvd'), to: makeEntityId(URI, 'MediaItem'), kind: 'inheritance' },
    ]);
  });

  it('drops the self-hit the provider includes', () => {
    expect(relationshipsFromImplementations(mediaItem, [at(2)], entities, anchors)).toEqual([]);
  });

  it('drops a value hit inside another type’s body', () => {
    // The observed `Member ──▷ Loan` false positive, in miniature.
    const valueHit = { uri: URI, position: { line: 20, character: 35 } };
    expect(relationshipsFromImplementations(mediaItem, [valueHit], entities, anchors)).toEqual([]);
  });

  it('drops hits that land outside the harvested scope', () => {
    const edges = relationshipsFromImplementations(
      mediaItem,
      [{ uri: 'file:///work/src/elsewhere.ts', position: { line: 4, character: 2 } }],
      entities,
      anchors,
    );
    expect(edges).toEqual([]);
  });

  it('deduplicates repeated hits on the same subtype', () => {
    const edges = relationshipsFromImplementations(
      mediaItem,
      [at(17), { uri: URI, position: { line: 17, character: 8 } }],
      entities,
      anchors,
    );
    expect(edges).toHaveLength(1);
  });

  it('emits implementation edges when the supertype is an interface', () => {
    const withInterface = mapDocument(URI, [
      symbol('Notifier', SymbolKindCode.Interface, [0, 5]),
      symbol('EmailNotifier', SymbolKindCode.Class, [10, 20]),
    ]);
    const notifier = withInterface.entities.find((entity) => entity.name === 'Notifier')!;
    const edges = relationshipsFromImplementations(
      notifier,
      [at(10)],
      withInterface.entities,
      withInterface.anchors,
    );
    expect(edges).toEqual([
      {
        from: makeEntityId(URI, 'EmailNotifier'),
        to: makeEntityId(URI, 'Notifier'),
        kind: 'implementation',
      },
    ]);
  });
});

describe('withCompletenessAxis', () => {
  it('restamps one axis and leaves the others alone', () => {
    const model = mapDocumentModel(URI, [symbol('Book', SymbolKindCode.Class, [0, 5])]);
    const stamped = withCompletenessAxis(model, 'inheritance', 'partial');
    expect(stamped.entities[0]!.completeness).toEqual({
      members: 'full',
      inheritance: 'partial',
      associations: 'none',
    });
    // The input is untouched — models are values, not mutable state.
    expect(model.entities[0]!.completeness.inheritance).toBe('none');
  });
});

describe('member anchors', () => {
  it('gives one identifier range per member, index-aligned with the sorted members', () => {
    // Provider order is not source order (card-01 finding 7), so `members` gets
    // sorted — and the anchors must travel with them or the signature pass would
    // hover the wrong member.
    const mapped = mapDocument(URI, [
      symbol('Book', SymbolKindCode.Class, [0, 20], {
        children: [
          symbol('describe', SymbolKindCode.Method, [10, 12]),
          symbol('title', SymbolKindCode.Property, [2, 2]),
          symbol('constructor', SymbolKindCode.Constructor, [4, 6]),
        ],
      }),
    ]);

    const id = makeEntityId(URI, 'Book');
    const entity = mapped.entities[0]!;
    const anchors = mapped.memberAnchors.get(id)!;

    expect(entity.members.map((each) => each.name)).toEqual(['title', 'constructor', 'describe']);
    expect(anchors).toHaveLength(3);
    expect(anchors.map((each) => each.start.line)).toEqual([2, 4, 10]);
    // The anchor is the *identifier*, not the declaration: hovering
    // `public readonly title: string` at its first character asks about the
    // `public` keyword, which no server describes.
    expect(anchors[0]!.start.character).toBe(6);
    expect(entity.members[0]!.location.range.start.character).toBe(0);
  });

  it('records an empty list for a type with no members', () => {
    const mapped = mapDocument(URI, [symbol('Marker', SymbolKindCode.Interface, [0, 1])]);
    expect(mapped.memberAnchors.get(makeEntityId(URI, 'Marker'))).toEqual([]);
  });
});

describe('withMemberDetails', () => {
  const book = mapDocument(URI, [
    symbol('Book', SymbolKindCode.Class, [0, 20], {
      children: [
        symbol('title', SymbolKindCode.Property, [2, 2]),
        symbol('pages', SymbolKindCode.Property, [3, 3], { detail: ': int' }),
      ],
    }),
  ]).entities[0]!;

  it('fills a member the symbol provider left bare', () => {
    const enriched = withMemberDetails(book, (member) =>
      member.name === 'title' ? ': string' : undefined,
    );
    expect(enriched.members.map((each) => each.detail)).toEqual([': string', ': int']);
  });

  it('NEVER overwrites a detail the symbol provider supplied', () => {
    // jdtls and gopls fill `DocumentSymbol.detail` themselves (docs/04
    // correction 14); their native text wins over anything a hover says.
    const enriched = withMemberDetails(book, () => ': WRONG');
    expect(enriched.members[1]!.detail).toBe(': int');
  });

  it('drops whitespace-only enrichment rather than storing an empty string', () => {
    const enriched = withMemberDetails(book, () => '   ');
    expect(enriched.members[0]!.detail).toBeUndefined();
  });

  it('returns the entity by reference when nothing changed', () => {
    expect(withMemberDetails(book, () => undefined)).toBe(book);
  });

  it('does not mutate the entity it was given', () => {
    withMemberDetails(book, () => ': string');
    expect(book.members[0]!.detail).toBeUndefined();
  });
});
