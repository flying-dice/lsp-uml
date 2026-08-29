import { describe, expect, it } from 'vitest';

import type { Completeness, SourceLocation, UmlEntity, UmlMember, UmlRelationship } from './model';
import {
  COMPLETENESS_NONE,
  IR_VERSION,
  createModel,
  findEntity,
  makeEntityId,
  makeRelationshipKey,
  mergeCompleteness,
  mergeEntities,
  mergeModels,
  parseEntityId,
} from './model';

const URI = 'file:///work/src/library.ts';

function loc(line: number, character = 0): SourceLocation {
  return { uri: URI, range: { start: { line, character }, end: { line, character: character + 1 } } };
}

function member(name: string, overrides: Partial<UmlMember> = {}): UmlMember {
  return { name, kind: 'field', location: loc(1), ...overrides };
}

function entity(qualifiedName: string, overrides: Partial<UmlEntity> = {}): UmlEntity {
  return {
    id: makeEntityId(URI, qualifiedName),
    name: qualifiedName.split('.').at(-1) ?? qualifiedName,
    qualifiedName,
    kind: 'class',
    members: [],
    location: loc(0),
    completeness: COMPLETENESS_NONE,
    ...overrides,
  };
}

function completeness(overrides: Partial<Completeness> = {}): Completeness {
  return { ...COMPLETENESS_NONE, ...overrides };
}

describe('entity ids', () => {
  it('builds a uri#qualifiedName id', () => {
    expect(makeEntityId(URI, 'Library.Book')).toBe(`${URI}#Library.Book`);
  });

  it('round-trips through parseEntityId', () => {
    const id = makeEntityId(URI, 'Library.Book');
    expect(parseEntityId(id)).toEqual({ uri: URI, qualifiedName: 'Library.Book' });
  });

  it('splits on the last separator so uris containing # survive', () => {
    const id = makeEntityId('untitled:Untitled-1#frag', 'Book');
    expect(parseEntityId(id)).toEqual({ uri: 'untitled:Untitled-1#frag', qualifiedName: 'Book' });
  });

  it('rejects malformed ids', () => {
    expect(parseEntityId('Book')).toBeUndefined();
    expect(parseEntityId('#Book')).toBeUndefined();
    expect(parseEntityId(`${URI}#`)).toBeUndefined();
  });

  it('is stable for the same inputs', () => {
    expect(makeEntityId(URI, 'Book')).toBe(makeEntityId(URI, 'Book'));
  });
});

describe('makeRelationshipKey', () => {
  const base: UmlRelationship = {
    from: makeEntityId(URI, 'Book'),
    to: makeEntityId(URI, 'Media'),
    kind: 'inheritance',
  };

  it('ignores the display-only label', () => {
    expect(makeRelationshipKey({ ...base, label: 'x' })).toBe(makeRelationshipKey(base));
  });

  it('distinguishes kind and direction', () => {
    expect(makeRelationshipKey({ ...base, kind: 'dependency' })).not.toBe(makeRelationshipKey(base));
    expect(makeRelationshipKey({ ...base, from: base.to, to: base.from })).not.toBe(
      makeRelationshipKey(base),
    );
  });
});

describe('createModel', () => {
  it('stamps the IR version and defaults the timestamp', () => {
    const model = createModel();
    expect(model.meta.irVersion).toBe(IR_VERSION);
    expect(Date.parse(model.meta.generatedAt)).not.toBeNaN();
    expect(model.entities).toEqual([]);
  });

  it('keeps a caller-supplied timestamp and scope', () => {
    const model = createModel({
      meta: { generatedAt: '2026-08-30T00:00:00.000Z', scope: { kind: 'file', uri: URI } },
    });
    expect(model.meta.generatedAt).toBe('2026-08-30T00:00:00.000Z');
    expect(model.meta.scope).toEqual({ kind: 'file', uri: URI });
  });
});

describe('mergeCompleteness', () => {
  it('takes the best level per axis', () => {
    const a = completeness({ members: 'full', inheritance: 'none' });
    const b = completeness({ members: 'partial', inheritance: 'partial', associations: 'full' });
    expect(mergeCompleteness(a, b)).toEqual({
      members: 'full',
      inheritance: 'partial',
      associations: 'full',
    });
  });

  it('is commutative', () => {
    const a = completeness({ members: 'partial' });
    const b = completeness({ members: 'full', associations: 'partial' });
    expect(mergeCompleteness(a, b)).toEqual(mergeCompleteness(b, a));
  });
});

describe('mergeEntities', () => {
  it('unions members, deduping by kind, name and position', () => {
    const a = entity('Book', { members: [member('title'), member('isbn', { location: loc(2) })] });
    const b = entity('Book', { members: [member('title'), member('pages', { location: loc(3) })] });
    expect(mergeEntities(a, b).members.map((m) => m.name)).toEqual(['title', 'isbn', 'pages']);
  });

  it('treats same-named members at different positions as distinct (overloads)', () => {
    const a = entity('Book', { members: [member('borrow', { kind: 'method' })] });
    const b = entity('Book', {
      members: [member('borrow', { kind: 'method', location: loc(9) })],
    });
    expect(mergeEntities(a, b).members).toHaveLength(2);
  });

  it('upgrades an unknown kind but never overwrites a known one', () => {
    const unknown = entity('Book', { kind: 'unknown' });
    const known = entity('Book', { kind: 'interface' });
    expect(mergeEntities(unknown, known).kind).toBe('interface');
    expect(mergeEntities(known, unknown).kind).toBe('interface');
  });

  it('accumulates completeness', () => {
    const a = entity('Book', { completeness: completeness({ members: 'full' }) });
    const b = entity('Book', { completeness: completeness({ inheritance: 'partial' }) });
    expect(mergeEntities(a, b).completeness).toEqual({
      members: 'full',
      inheritance: 'partial',
      associations: 'none',
    });
  });
});

describe('mergeModels', () => {
  const meta = { generatedAt: '2026-08-30T00:00:00.000Z' };

  it('returns an empty model when given nothing', () => {
    const merged = mergeModels();
    expect(merged.entities).toEqual([]);
    expect(merged.relationships).toEqual([]);
    expect(merged.meta.irVersion).toBe(IR_VERSION);
  });

  it('dedupes entities by id and preserves first-seen order', () => {
    const structure = createModel({ entities: [entity('Book'), entity('Member')], meta });
    const later = createModel({ entities: [entity('Member'), entity('Loan')], meta });
    expect(mergeModels(structure, later).entities.map((e) => e.qualifiedName)).toEqual([
      'Book',
      'Member',
      'Loan',
    ]);
  });

  it('dedupes relationships and fills in a missing label', () => {
    const from = makeEntityId(URI, 'Loan');
    const to = makeEntityId(URI, 'Book');
    const first = createModel({ relationships: [{ from, to, kind: 'association' }], meta });
    const second = createModel({
      relationships: [{ from, to, kind: 'association', label: 'book' }],
      meta,
    });
    const merged = mergeModels(first, second);
    expect(merged.relationships).toEqual([{ from, to, kind: 'association', label: 'book' }]);
  });

  it('keeps the first label when both passes supply one', () => {
    const from = makeEntityId(URI, 'Loan');
    const to = makeEntityId(URI, 'Book');
    const merged = mergeModels(
      createModel({ relationships: [{ from, to, kind: 'association', label: 'book' }], meta }),
      createModel({ relationships: [{ from, to, kind: 'association', label: 'item' }], meta }),
    );
    expect(merged.relationships[0]?.label).toBe('book');
  });

  it('keeps relationships whose endpoints are outside the harvested set', () => {
    const merged = mergeModels(
      createModel({
        entities: [entity('Loan')],
        relationships: [
          { from: makeEntityId(URI, 'Loan'), to: 'file:///lib/std.ts#Date', kind: 'dependency' },
        ],
        meta,
      }),
    );
    expect(merged.relationships).toHaveLength(1);
    expect(findEntity(merged, 'file:///lib/std.ts#Date')).toBeUndefined();
  });

  it('unions phases and notes and reports the newest timestamp', () => {
    const merged = mergeModels(
      createModel({
        meta: {
          generatedAt: '2026-08-30T00:00:00.000Z',
          phases: ['structure'],
          notes: ['no type hierarchy'],
          scope: { kind: 'workspace' },
        },
      }),
      createModel({
        meta: {
          generatedAt: '2026-08-30T01:00:00.000Z',
          phases: ['structure', 'dependencies'],
          notes: ['no type hierarchy'],
        },
      }),
    );
    expect(merged.meta.generatedAt).toBe('2026-08-30T01:00:00.000Z');
    expect(merged.meta.phases).toEqual(['structure', 'dependencies']);
    expect(merged.meta.notes).toEqual(['no type hierarchy']);
    expect(merged.meta.scope).toEqual({ kind: 'workspace' });
  });

  it('does not mutate its inputs', () => {
    const a = createModel({ entities: [entity('Book')], meta });
    const b = createModel({ entities: [entity('Book', { members: [member('title')] })], meta });
    mergeModels(a, b);
    expect(a.entities[0]?.members).toEqual([]);
    expect(b.entities[0]?.members).toHaveLength(1);
  });

  it('is associative over entity content', () => {
    const a = createModel({ entities: [entity('Book', { members: [member('a')] })], meta });
    const b = createModel({
      entities: [entity('Book', { members: [member('b', { location: loc(2) })] })],
      meta,
    });
    const c = createModel({
      entities: [entity('Book', { members: [member('c', { location: loc(3) })] })],
      meta,
    });
    const left = mergeModels(mergeModels(a, b), c);
    const right = mergeModels(a, mergeModels(b, c));
    expect(left.entities).toEqual(right.entities);
  });
});

describe('findEntity', () => {
  it('finds by id and returns undefined otherwise', () => {
    const model = createModel({ entities: [entity('Book')] });
    expect(findEntity(model, makeEntityId(URI, 'Book'))?.name).toBe('Book');
    expect(findEntity(model, makeEntityId(URI, 'Missing'))).toBeUndefined();
  });
});
