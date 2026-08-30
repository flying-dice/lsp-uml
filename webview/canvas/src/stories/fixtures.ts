/**
 * Story fixtures: `UmlModel`s shaped like a real harvest, and the helpers that
 * turn them into the `CanvasGraph` the components consume.
 *
 * ## Why the library-lending domain
 *
 * `corpus/` holds the same lending model in six languages
 * (docs/06-test-corpus.md), and the matrix run harvests exactly these types. A
 * story built on Book/Dvd/Media/Loan/Member/LendingService is therefore a
 * picture of something the extension really produces, not an invented shape
 * that happens to exercise the markup — which is the difference between a
 * story that catches a regression and a story that only proves a component
 * mounts.
 *
 * ## Everything here is data
 *
 * No layout worker, no bridge, no host. Positions are a hand-authored layered
 * arrangement (see `LENDING_POSITIONS`) that mimics what elk's `layered`
 * algorithm with `elk.direction: UP` produces for this graph — supertypes
 * above subtypes — because running elk for real would drag a web worker into
 * every story and make the pictures non-deterministic.
 */

import {
  COMPLETENESS_FULL,
  COMPLETENESS_NONE,
  createModel,
  makeEntityId,
} from '../../../../src/ir';
import type {
  Completeness,
  EntityKind,
  SourceLocation,
  UmlEntity,
  UmlMember,
  UmlModel,
  UmlRelationship,
} from '../../../../src/ir';
import { buildGraph, gridLayout, positionGraph } from '../graph';
import type { CanvasGraph, XY } from '../graph';

// ---------------------------------------------------------------------------
// Small constructors
// ---------------------------------------------------------------------------

const ROOT = 'file:///work/corpus/typescript/src';

export const DOMAIN_URI = `${ROOT}/domain/media.ts`;
export const LOAN_URI = `${ROOT}/domain/loan.ts`;
export const MEMBER_URI = `${ROOT}/domain/member.ts`;
export const NOTIFIER_URI = `${ROOT}/domain/notifier.ts`;
export const SERVICES_URI = `${ROOT}/services/lendingService.ts`;
/** Never harvested — the file the ghost stubs point at. */
export const EXTERNAL_URI = `${ROOT}/../node_modules/@types/node/timers.d.ts`;

export function at(uri: string, line: number, length = 8): SourceLocation {
  return {
    uri,
    range: { start: { line, character: 2 }, end: { line, character: 2 + length } },
  };
}

export function member(
  name: string,
  overrides: Partial<UmlMember> & { readonly line?: number; readonly uri?: string } = {},
): UmlMember {
  const { line = 4, uri = DOMAIN_URI, ...rest } = overrides;
  return { name, kind: 'method', location: at(uri, line), ...rest };
}

export function entity(options: {
  readonly name: string;
  readonly uri?: string;
  readonly kind?: EntityKind;
  readonly qualifiedName?: string;
  readonly members?: readonly UmlMember[];
  readonly completeness?: Completeness;
  readonly line?: number;
}): UmlEntity {
  const uri = options.uri ?? DOMAIN_URI;
  return {
    id: makeEntityId(uri, options.qualifiedName ?? options.name),
    name: options.name,
    qualifiedName: options.qualifiedName ?? options.name,
    kind: options.kind ?? 'class',
    members: options.members ?? [],
    location: at(uri, options.line ?? 1, options.name.length),
    completeness: options.completeness ?? COMPLETENESS_FULL,
  };
}

export function partialCompleteness(overrides: Partial<Completeness>): Completeness {
  return { ...COMPLETENESS_FULL, ...overrides };
}

export function model(
  entities: readonly UmlEntity[],
  relationships: readonly UmlRelationship[] = [],
  notes: readonly string[] = [],
): UmlModel {
  return createModel({
    entities,
    relationships,
    meta: {
      generatedAt: '2026-08-30T09:00:00.000Z',
      scope: { kind: 'folder', uri: ROOT },
      phases: ['structure', 'dependencies'],
      ...(notes.length > 0 ? { notes } : {}),
    },
  });
}

// ---------------------------------------------------------------------------
// The lending domain
// ---------------------------------------------------------------------------

export const MEDIA = entity({
  name: 'Media',
  kind: 'interface',
  line: 6,
  members: [
    member('id', { kind: 'property', detail: ': string', visibility: 'public', line: 7 }),
    member('title', { kind: 'method', detail: '(): string', visibility: 'public', line: 8 }),
    member('loanPeriodDays', {
      kind: 'method',
      detail: '(): number',
      visibility: 'public',
      line: 9,
    }),
  ],
});

export const BOOK = entity({
  name: 'Book',
  line: 20,
  members: [
    member('new', { kind: 'constructor', detail: '(isbn: string)', visibility: 'public', line: 22 }),
    member('id', { kind: 'field', detail: ': string', visibility: 'private', line: 21 }),
    member('isbn', { kind: 'field', detail: ': string', visibility: 'private', line: 23 }),
    member('author', { kind: 'field', detail: ': string', visibility: 'protected', line: 24 }),
    member('pageCount', { kind: 'property', detail: ': number', visibility: 'public', line: 25 }),
    member('title', { kind: 'method', detail: '(): string', visibility: 'public', line: 27 }),
    member('loanPeriodDays', {
      kind: 'method',
      detail: '(): number',
      visibility: 'public',
      line: 29,
    }),
    member('fromIsbn', {
      kind: 'method',
      detail: '(isbn: string): Book',
      visibility: 'public',
      isStatic: true,
      line: 31,
    }),
  ],
});

export const DVD = entity({
  name: 'Dvd',
  line: 44,
  members: [
    member('id', { kind: 'field', detail: ': string', visibility: 'private', line: 45 }),
    member('runtimeMinutes', {
      kind: 'property',
      detail: ': number',
      visibility: 'public',
      line: 46,
    }),
    member('title', { kind: 'method', detail: '(): string', visibility: 'public', line: 48 }),
    member('loanPeriodDays', {
      kind: 'method',
      detail: '(): number',
      visibility: 'public',
      line: 50,
    }),
  ],
});

export const LOAN_STATUS = entity({
  name: 'LoanStatus',
  uri: LOAN_URI,
  kind: 'enum',
  line: 5,
  members: [
    member('Active', { kind: 'enumMember', uri: LOAN_URI, line: 6 }),
    member('Overdue', { kind: 'enumMember', uri: LOAN_URI, line: 7 }),
    member('Returned', { kind: 'enumMember', uri: LOAN_URI, line: 8 }),
  ],
});

export const LOAN = entity({
  name: 'Loan',
  uri: LOAN_URI,
  line: 14,
  completeness: partialCompleteness({ associations: 'none' }),
  members: [
    member('item', { kind: 'field', detail: ': Media', visibility: 'public', uri: LOAN_URI, line: 15 }),
    member('borrower', {
      kind: 'field',
      detail: ': Member',
      visibility: 'public',
      uri: LOAN_URI,
      line: 16,
    }),
    member('dueDate', { kind: 'field', detail: ': Date', visibility: 'public', uri: LOAN_URI, line: 17 }),
    member('status', {
      kind: 'field',
      detail: ': LoanStatus',
      visibility: 'public',
      uri: LOAN_URI,
      line: 18,
    }),
    member('isOverdue', {
      kind: 'method',
      detail: '(today: Date): boolean',
      visibility: 'public',
      uri: LOAN_URI,
      line: 20,
    }),
  ],
});

export const LIBRARY_MEMBER = entity({
  name: 'Member',
  uri: MEMBER_URI,
  line: 4,
  completeness: partialCompleteness({ members: 'partial', inheritance: 'partial' }),
  members: [
    member('name', { kind: 'field', detail: ': string', visibility: 'public', uri: MEMBER_URI, line: 5 }),
    member('loans', {
      kind: 'field',
      detail: ': Loan[]',
      visibility: 'private',
      uri: MEMBER_URI,
      line: 6,
    }),
    member('addLoan', {
      kind: 'method',
      detail: '(loan: Loan): void',
      visibility: 'public',
      uri: MEMBER_URI,
      line: 8,
    }),
    member('activeLoans', {
      kind: 'method',
      detail: '(): Loan[]',
      visibility: 'public',
      uri: MEMBER_URI,
      line: 12,
    }),
  ],
});

export const NOTIFIER = entity({
  name: 'Notifier',
  uri: NOTIFIER_URI,
  kind: 'interface',
  line: 3,
  completeness: partialCompleteness({ inheritance: 'none' }),
  members: [
    member('notify', {
      kind: 'method',
      detail: '(member: Member, loan: Loan): void',
      visibility: 'public',
      uri: NOTIFIER_URI,
      line: 4,
    }),
  ],
});

export const EMAIL_NOTIFIER = entity({
  name: 'EmailNotifier',
  uri: SERVICES_URI,
  line: 8,
  members: [
    member('smtpHost', {
      kind: 'field',
      detail: ': string',
      visibility: 'private',
      uri: SERVICES_URI,
      line: 9,
    }),
    member('notify', {
      kind: 'method',
      detail: '(member: Member, loan: Loan): void',
      visibility: 'public',
      uri: SERVICES_URI,
      line: 11,
    }),
  ],
});

export const CATALOG = entity({
  name: 'Catalog',
  uri: SERVICES_URI,
  line: 20,
  members: [
    member('items', {
      kind: 'field',
      detail: ': Media[]',
      visibility: 'private',
      uri: SERVICES_URI,
      line: 21,
    }),
    member('add', {
      kind: 'method',
      detail: '(item: Media): void',
      visibility: 'public',
      uri: SERVICES_URI,
      line: 23,
    }),
    member('findById', {
      kind: 'method',
      detail: '(id: string): Media | undefined',
      visibility: 'public',
      uri: SERVICES_URI,
      line: 27,
    }),
  ],
});

export const LENDING_SERVICE = entity({
  name: 'LendingService',
  uri: SERVICES_URI,
  line: 40,
  members: [
    member('catalog', {
      kind: 'field',
      detail: ': Catalog',
      visibility: 'private',
      uri: SERVICES_URI,
      line: 41,
    }),
    member('notifier', {
      kind: 'field',
      detail: ': Notifier',
      visibility: 'private',
      uri: SERVICES_URI,
      line: 42,
    }),
    member('checkOut', {
      kind: 'method',
      detail: '(memberId: string, itemId: string): Loan',
      visibility: 'public',
      uri: SERVICES_URI,
      line: 45,
    }),
    member('checkIn', {
      kind: 'method',
      detail: '(loan: Loan): void',
      visibility: 'public',
      uri: SERVICES_URI,
      line: 58,
    }),
    member('remindOverdue', {
      kind: 'method',
      detail: '(today: Date): void',
      visibility: 'private',
      uri: SERVICES_URI,
      line: 64,
    }),
  ],
});

/** An endpoint the harvest never reached — materialised as an `«external»` stub. */
export const PERSON_URI = `${ROOT}/domain/person.ts`;
export const EXTERNAL_CLOCK_ID = makeEntityId(EXTERNAL_URI, 'Clock');
export const EXTERNAL_PERSON_ID = makeEntityId(PERSON_URI, 'Person');

/** The location a ghost reveals: the file is known, the line is not. */
export const GHOST_LOCATION_LINE = 0;

export const LENDING_ENTITIES: readonly UmlEntity[] = [
  MEDIA,
  BOOK,
  DVD,
  LOAN,
  LOAN_STATUS,
  LIBRARY_MEMBER,
  NOTIFIER,
  EMAIL_NOTIFIER,
  CATALOG,
  LENDING_SERVICE,
];

export const LENDING_RELATIONSHIPS: readonly UmlRelationship[] = [
  { from: BOOK.id, to: MEDIA.id, kind: 'implementation' },
  { from: DVD.id, to: MEDIA.id, kind: 'implementation' },
  { from: EMAIL_NOTIFIER.id, to: NOTIFIER.id, kind: 'implementation' },
  { from: LOAN.id, to: MEDIA.id, kind: 'association', label: 'item' },
  { from: LOAN.id, to: LIBRARY_MEMBER.id, kind: 'association', label: 'borrower' },
  { from: LOAN.id, to: LOAN_STATUS.id, kind: 'association', label: 'status' },
  { from: LIBRARY_MEMBER.id, to: LOAN.id, kind: 'association', label: 'loans' },
  { from: CATALOG.id, to: MEDIA.id, kind: 'association', label: 'items' },
  { from: LENDING_SERVICE.id, to: CATALOG.id, kind: 'association', label: 'catalog' },
  { from: LENDING_SERVICE.id, to: NOTIFIER.id, kind: 'association', label: 'notifier' },
  { from: LENDING_SERVICE.id, to: LOAN.id, kind: 'dependency' },
];

/** The whole lending model, fully harvested apart from Loan/Member/Notifier. */
export const LENDING_MODEL: UmlModel = model(LENDING_ENTITIES, LENDING_RELATIONSHIPS);

/**
 * The same graph after a harvest that only ran the structure phase: nothing is
 * complete, and the top bar has three separate things to apologise for.
 */
export const PARTIAL_MODEL: UmlModel = model(
  [
    { ...MEDIA, completeness: partialCompleteness({ inheritance: 'none', associations: 'none' }) },
    { ...BOOK, completeness: partialCompleteness({ associations: 'none' }) },
    { ...DVD, completeness: { members: 'partial', inheritance: 'none', associations: 'none' } },
    { ...LOAN, completeness: COMPLETENESS_NONE, members: [] },
    { ...LIBRARY_MEMBER, completeness: partialCompleteness({ members: 'partial' }) },
  ],
  [
    { from: BOOK.id, to: MEDIA.id, kind: 'implementation' },
    { from: DVD.id, to: MEDIA.id, kind: 'implementation' },
    { from: LOAN.id, to: MEDIA.id, kind: 'association', label: 'item' },
    { from: LOAN.id, to: LIBRARY_MEMBER.id, kind: 'association', label: 'borrower' },
  ],
  ['No type hierarchy provider is available for TypeScript, so supertypes were inferred from syntax only.'],
);

/**
 * Two endpoints outside the harvest scope plus one relationship whose endpoint
 * id cannot be parsed at all — the three counters on the top bar's caveat line,
 * in one picture.
 */
export const DANGLING_MODEL: UmlModel = model(
  [LIBRARY_MEMBER, LOAN, LENDING_SERVICE],
  [
    { from: LIBRARY_MEMBER.id, to: EXTERNAL_PERSON_ID, kind: 'inheritance' },
    { from: LENDING_SERVICE.id, to: EXTERNAL_CLOCK_ID, kind: 'dependency' },
    { from: LOAN.id, to: LIBRARY_MEMBER.id, kind: 'association', label: 'borrower' },
    // No `#`, so `parseEntityId` refuses it and the edge is counted as dropped
    // rather than drawn (graph.ts, "Dangling edges become ghost nodes").
    { from: LOAN.id, to: 'not-an-entity-id', kind: 'association' },
  ],
);

export const EMPTY_MODEL: UmlModel = model([], []);

// ---------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------

/**
 * A layered arrangement of {@link LENDING_MODEL}, bottom-to-top: the interfaces
 * Media and Notifier on the top row, their implementors below, the services at
 * the bottom. It is what `elk.direction: UP` produces in spirit and it is fixed
 * in this file, so a story is the same picture on every run.
 */
export const LENDING_POSITIONS: Readonly<Record<string, XY>> = {
  [MEDIA.id]: { x: 300, y: 0 },
  [NOTIFIER.id]: { x: 760, y: 0 },
  [BOOK.id]: { x: 40, y: 220 },
  [DVD.id]: { x: 340, y: 220 },
  [LOAN_STATUS.id]: { x: 660, y: 220 },
  [EMAIL_NOTIFIER.id]: { x: 900, y: 220 },
  [LOAN.id]: { x: 340, y: 460 },
  [LIBRARY_MEMBER.id]: { x: 640, y: 460 },
  [CATALOG.id]: { x: 40, y: 460 },
  [LENDING_SERVICE.id]: { x: 340, y: 700 },
};

export interface GraphOptions {
  readonly collapsed?: readonly string[];
  readonly positions?: Readonly<Record<string, XY>>;
}

/**
 * `UmlModel` → a positioned `CanvasGraph`, the way `App.svelte` does it: build,
 * then place. Without explicit positions everything lands on the deterministic
 * fallback grid, which is exactly what the canvas draws when elk cannot start.
 */
export function graphOf(source: UmlModel, options: GraphOptions = {}): CanvasGraph {
  const graph = buildGraph(source, { collapsed: new Set(options.collapsed ?? []) });
  return positionGraph(graph, { ...gridLayout(graph.nodes), ...(options.positions ?? {}) });
}

/** The corpus-shaped picture, laid out. */
export function lendingGraph(collapsed: readonly string[] = []): CanvasGraph {
  return graphOf(LENDING_MODEL, { collapsed, positions: LENDING_POSITIONS });
}
