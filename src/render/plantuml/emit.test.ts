import { describe, expect, it } from 'vitest';

import type {
  Completeness,
  SourceLocation,
  UmlEntity,
  UmlMember,
  UmlRelationship,
} from '../../ir';
import { COMPLETENESS_FULL, createModel, makeEntityId } from '../../ir';

import { DEFAULT_HEADER, emitClassDiagram } from './emit';
import { PLANTUML_MIME_TYPE, plantumlRenderer } from './renderer';

const URI = 'file:///work/src/library.ts';
const GENERATED_AT = '2026-08-30T00:00:00.000Z';

function loc(line = 0, uri = URI): SourceLocation {
  return { uri, range: { start: { line, character: 0 }, end: { line, character: 1 } } };
}

function member(name: string, overrides: Partial<UmlMember> = {}): UmlMember {
  return { name, kind: 'field', location: loc(1), ...overrides };
}

function entity(qualifiedName: string, overrides: Partial<UmlEntity> = {}): UmlEntity {
  const uri = overrides.location?.uri ?? URI;
  return {
    id: makeEntityId(uri, qualifiedName),
    name: qualifiedName.split('.').at(-1) ?? qualifiedName,
    qualifiedName,
    kind: 'class',
    members: [],
    location: loc(0, uri),
    completeness: COMPLETENESS_FULL,
    ...overrides,
  };
}

function model(
  entities: readonly UmlEntity[],
  relationships: readonly UmlRelationship[] = [],
  notes?: readonly string[],
) {
  return createModel({
    entities,
    relationships,
    meta: { generatedAt: GENERATED_AT, ...(notes ? { notes } : {}) },
  });
}

/** Most goldens drop the header so the expected string stays about the mapping. */
const bare = { skinparams: false } as const;

describe('emitClassDiagram — document shape', () => {
  it('emits a bare wrapper for an empty model', () => {
    expect(emitClassDiagram(model([]), bare)).toBe('@startuml\n@enduml\n');
  });

  it('emits the default skinparam header and a title', () => {
    expect(emitClassDiagram(model([]), { title: 'Library' })).toBe(
      [
        '@startuml',
        'title Library',
        '',
        ...DEFAULT_HEADER,
        '@enduml',
        '',
      ].join('\n'),
    );
  });

  it('is deterministic: entity order does not depend on IR order', () => {
    const a = emitClassDiagram(model([entity('Zebra'), entity('Apple')]), bare);
    const b = emitClassDiagram(model([entity('Apple'), entity('Zebra')]), bare);
    expect(a).toBe(b);
    expect(a).toBe(
      ['@startuml', '', 'class "Apple" as Apple', 'class "Zebra" as Zebra', '@enduml', ''].join('\n'),
    );
  });
});

describe('emitClassDiagram — entities and members', () => {
  it('emits visibility symbols, static/abstract modifiers and operations', () => {
    const book = entity('Book', {
      members: [
        member('title', { visibility: 'public', detail: 'string' }),
        member('count', { visibility: 'private', isStatic: true, detail: 'number' }),
        member('borrow', { kind: 'method', visibility: 'protected', detail: '(to: Member): void' }),
        member('describe', { kind: 'method', visibility: 'package' }),
        member('summary', { kind: 'property', visibility: 'public', detail: ': string' }),
        member('create', { kind: 'constructor', visibility: 'public', detail: 'Book' }),
        member('untouched', { kind: 'field' }),
      ],
    });

    expect(emitClassDiagram(model([book]), bare)).toBe(
      [
        '@startuml',
        '',
        'class "Book" as Book {',
        '  +title : string',
        '  {static} -count : number',
        '  #borrow(to: Member): void',
        '  ~describe()',
        '  +summary : string',
        '  +create() : Book',
        '  untouched',
        '}',
        '@enduml',
        '',
      ].join('\n'),
    );
  });

  it('joins hover-derived signatures without inventing a separator', () => {
    // Every `detail` here is the real cleaned output of the hover pass for the
    // corpus member named (src/harvest/hoverSignature.test.ts). The three join
    // shapes that matters: `(` and `<` sit flush against the name, `=` reads as
    // a phrase, and an annotation keeps its colon.
    const service = entity('LendingService', {
      members: [
        member('catalog', { kind: 'property', detail: ': Catalog' }),
        member('checkout', {
          kind: 'method',
          detail: '(member: Member, itemId: string, today: Date): Loan | undefined',
        }),
        member('constructor', {
          kind: 'constructor',
          detail: '(catalog: Catalog, notifier: Notifier): LendingService',
        }),
        member('map', { kind: 'method', detail: '<U>(f: (t: T) => U): U[]' }),
      ],
    });
    const status = entity('LoanStatus', {
      kind: 'enum',
      members: [member('Active', { kind: 'enumMember', detail: '= "active"' })],
    });

    expect(emitClassDiagram(model([service, status]), bare)).toBe(
      [
        '@startuml',
        '',
        'class "LendingService" as LendingService {',
        '  catalog : Catalog',
        '  checkout(member: Member, itemId: string, today: Date): Loan | undefined',
        '  constructor(catalog: Catalog, notifier: Notifier): LendingService',
        '  map<U>(f: (t: T) => U): U[]',
        '}',
        'enum "LoanStatus" as LoanStatus {',
        // PlantUML has no escape for a quote inside a label, so `sanitizeText`
        // swaps it — the string literal survives, in single quotes.
        "  Active = 'active'",
        '}',
        '@enduml',
        '',
      ].join('\n'),
    );
  });

  it('maps every entity kind, and derives `abstract class` from an abstract member', () => {
    const entities = [
      entity('Shape', {
        kind: 'class',
        members: [member('area', { kind: 'method', visibility: 'public', isAbstract: true })],
      }),
      entity('Printable', { kind: 'interface' }),
      entity('Status', {
        kind: 'enum',
        members: [
          member('ON_LOAN', { kind: 'enumMember', visibility: 'public' }),
          member('AVAILABLE', { kind: 'enumMember' }),
        ],
      }),
      entity('Point', { kind: 'struct' }),
      entity('Notifier', { kind: 'trait' }),
      entity('Mystery', { kind: 'unknown' }),
    ];

    expect(emitClassDiagram(model(entities), bare)).toBe(
      [
        '@startuml',
        '',
        'class "Mystery" as Mystery <<unknown>>',
        'interface "Notifier" as Notifier <<trait>>',
        'class "Point" as Point <<struct>>',
        'interface "Printable" as Printable',
        'abstract class "Shape" as Shape {',
        '  {abstract} +area()',
        '}',
        'enum "Status" as Status {',
        '  ON_LOAN',
        '  AVAILABLE',
        '}',
        '@enduml',
        '',
      ].join('\n'),
    );
  });

  it('groups entities into packages by source directory when asked', () => {
    const entities = [
      entity('Book', { location: loc(0, 'file:///work/src/domain/book.ts') }),
      entity('Catalog', { location: loc(0, 'file:///work/src/services/catalog.ts') }),
      entity('Member', { location: loc(0, 'file:///work/src/domain/member.ts') }),
    ];

    expect(emitClassDiagram(model(entities), { ...bare, groupBy: 'directory' })).toBe(
      [
        '@startuml',
        '',
        'package "domain" {',
        '  class "Book" as Book',
        '  class "Member" as Member',
        '}',
        '',
        'package "services" {',
        '  class "Catalog" as Catalog',
        '}',
        '@enduml',
        '',
      ].join('\n'),
    );
  });
});

describe('emitClassDiagram — relationships', () => {
  it('emits every relationship kind with its arrow and optional label', () => {
    const entities = [
      entity('Base'),
      entity('Derived'),
      entity('Printable', { kind: 'interface' }),
      entity('Service'),
    ];
    const id = (name: string) => makeEntityId(URI, name);
    const relationships = [
      { from: id('Service'), to: id('Base'), kind: 'dependency' as const },
      { from: id('Derived'), to: id('Service'), kind: 'association' as const, label: 'service' },
      { from: id('Derived'), to: id('Printable'), kind: 'implementation' as const },
      { from: id('Derived'), to: id('Base'), kind: 'inheritance' as const },
    ];

    expect(emitClassDiagram(model(entities, relationships), bare)).toBe(
      [
        '@startuml',
        '',
        'class "Base" as Base',
        'class "Derived" as Derived',
        'interface "Printable" as Printable',
        'class "Service" as Service',
        '',
        'Derived --|> Base',
        'Derived ..|> Printable',
        'Derived --> Service : service',
        'Service ..> Base',
        '@enduml',
        '',
      ].join('\n'),
    );
  });

  it('stubs a dangling endpoint as an <<external>> box by default', () => {
    const relationships = [
      {
        from: makeEntityId(URI, 'Book'),
        to: makeEntityId('file:///work/src/people.ts', 'Member'),
        kind: 'association' as const,
        label: 'borrower',
      },
    ];

    expect(emitClassDiagram(model([entity('Book')], relationships), bare)).toBe(
      [
        '@startuml',
        '',
        'class "Book" as Book',
        '',
        "' endpoints outside the harvest scope",
        'class "Member" as Member <<external>>',
        '',
        'Book --> Member : borrower',
        '@enduml',
        '',
      ].join('\n'),
    );
  });

  it('omits dangling edges with a visible comment when asked to skip', () => {
    const relationships = [
      {
        from: makeEntityId(URI, 'Book'),
        to: makeEntityId('file:///work/src/people.ts', 'Member'),
        kind: 'association' as const,
      },
      {
        from: makeEntityId('file:///work/src/people.ts', 'Member'),
        to: makeEntityId(URI, 'Book'),
        kind: 'dependency' as const,
      },
    ];

    expect(
      emitClassDiagram(model([entity('Book')], relationships), {
        ...bare,
        danglingEndpoints: 'skip',
      }),
    ).toBe(
      [
        '@startuml',
        '',
        'class "Book" as Book',
        '',
        "' 2 relationship(s) omitted: endpoint outside the harvest scope",
        '@enduml',
        '',
      ].join('\n'),
    );
  });
});

describe('emitClassDiagram — completeness', () => {
  const partial: Completeness = { members: 'full', inheritance: 'none', associations: 'partial' };

  it('appends a partial-data note covering each incomplete axis and any meta note', () => {
    const diagram = emitClassDiagram(
      model([entity('Book', { completeness: partial })], [], [
        'Type hierarchy provider unavailable for TypeScript',
      ]),
      bare,
    );

    expect(diagram).toBe(
      [
        '@startuml',
        '',
        'class "Book" as Book',
        '',
        'note as PARTIAL_DATA',
        'Partial data — this diagram is not a complete picture:',
        '* inheritance missing — the language server exposes no type hierarchy',
        '* associations partial — some typed member references were not resolved',
        '* Type hierarchy provider unavailable for TypeScript',
        'end note',
        '@enduml',
        '',
      ].join('\n'),
    );
  });

  it('takes the worst level across entities and stays silent when everything is full', () => {
    const mixed = model([
      entity('Book', { completeness: COMPLETENESS_FULL }),
      entity('Member', { completeness: { ...COMPLETENESS_FULL, members: 'partial' } }),
    ]);
    expect(emitClassDiagram(mixed, bare)).toContain(
      '* members partial — some entities were only partially enumerated',
    );

    expect(emitClassDiagram(model([entity('Book')]), bare)).not.toContain('PARTIAL_DATA');
  });

  it('can be suppressed', () => {
    const diagram = emitClassDiagram(model([entity('Book', { completeness: partial })]), {
      ...bare,
      completenessNote: false,
    });
    expect(diagram).not.toContain('PARTIAL_DATA');
  });
});

describe('emitClassDiagram — escaping', () => {
  it('quotes labels PlantUML dislikes and derives safe, unique aliases', () => {
    const entities = [
      entity('Library.Box<T>', {
        members: [
          member('items', { visibility: 'public', detail: 'Array<T>' }),
          member('shape', { visibility: 'private', detail: 'record {\n  a: 1\n}' }),
        ],
      }),
      entity('9Lives'),
      entity('Say"Hi"'),
    ];

    expect(emitClassDiagram(model(entities), bare)).toBe(
      [
        '@startuml',
        '',
        'class "9Lives" as E_9Lives',
        'class "Library.Box<T>" as Library_Box_T {',
        '  +items : Array<T>',
        '  -shape : record a: 1',
        '}',
        `class "Say'Hi'" as Say_Hi`,
        '@enduml',
        '',
      ].join('\n'),
    );
  });

  it('disambiguates identical qualified names from different files', () => {
    const entities = [
      entity('Book', { location: loc(0, 'file:///work/src/a.ts') }),
      entity('Book', { location: loc(0, 'file:///work/src/b.ts') }),
    ];
    const relationships = [
      {
        from: makeEntityId('file:///work/src/b.ts', 'Book'),
        to: makeEntityId('file:///work/src/a.ts', 'Book'),
        kind: 'dependency' as const,
      },
    ];

    expect(emitClassDiagram(model(entities, relationships), bare)).toBe(
      [
        '@startuml',
        '',
        'class "Book" as Book',
        'class "Book" as Book_2',
        '',
        'Book_2 ..> Book',
        '@enduml',
        '',
      ].join('\n'),
    );
  });
});

describe('plantumlRenderer', () => {
  it('wraps the emitter in a text artifact', () => {
    const artifact = plantumlRenderer.render(model([entity('Book')]), bare);
    expect(artifact).toEqual({
      kind: 'text',
      mimeType: PLANTUML_MIME_TYPE,
      content: emitClassDiagram(model([entity('Book')]), bare),
    });
    expect(plantumlRenderer.id).toBe('plantuml');
  });
});
