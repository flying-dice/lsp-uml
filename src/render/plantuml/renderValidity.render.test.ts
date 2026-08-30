/**
 * The render-validity gate: `npm run test:render`
 * (boards/project-backlog/25-sequence-note-syntax-render-validity.md).
 *
 * ## Why this exists
 *
 * Every other test of the two emitters asserts on the text we *intended* to
 * write. None of them asked the only authority that matters — PlantUML — whether
 * that text is a diagram. It was not: `emitSequence.ts` emitted `note as
 * PARTIAL_DATA`, a class-diagram construct, and PlantUML answered every
 * TypeScript sequence diagram with "Syntax Error? (Assumed diagram type:
 * sequence)". A hundred green golden tests said nothing, because a golden test
 * and the emitter agreed with each other and neither had met the engine.
 *
 * So this suite renders the emitters' real output through the real
 * `@plantuml/core` — the same TeaVM build the preview webview loads, taken from
 * `out/media/plantuml/` where `npm run build` puts it — inside a headless
 * Chromium, and fails on any syntax-error marker in the produced SVG.
 *
 * ## Shape
 *
 * - A tiny static server hands the page `viz-global.js` (classic script) and
 *   `plantuml.js` (ES module), because Chromium refuses module imports over
 *   `file:`. One browser and one page for the whole suite: the engine's cold
 *   start dominates, a warm render is tens of milliseconds.
 * - The page is *not* `renderPreviewHtml`. This gate asks "is the source a valid
 *   diagram?", so it talks to `renderToString` directly; the preview document,
 *   its CSP and its export path are the subject of `src/preview/html.test.ts`
 *   and of card 11's export work.
 * - Each fixture is rendered across that emitter's **whole option matrix**, in
 *   both palettes for the corpus-shaped ones. A per-fixture `it` loops the
 *   combinations and reports every failing one at once, rather than dying on the
 *   first.
 *
 * ## Keeping the gate honest
 *
 * `detects a diagram PlantUML cannot parse` renders the exact broken source this
 * card was filed about and requires it to be *caught*. A validity gate that
 * cannot fail is worse than no gate, because it looks like one.
 */

import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import type { Browser, Page } from 'playwright';
import { chromium } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type {
  Call,
  CallGraph,
  CallParticipant,
  SourceLocation,
  UmlEntity,
  UmlMember,
  UmlModel,
  UmlRelationship,
  UseCaseModel,
} from '../../ir';
import {
  COMPLETENESS_FULL,
  createCallGraph,
  createModel,
  createUseCaseModel,
  makeActorId,
  makeEntityId,
  makeExternalParticipantId,
  makeParticipantId,
  makeUseCaseId,
} from '../../ir';

import type { EmitClassDiagramOptions } from './emit';
import { emitClassDiagram } from './emit';
import type { EmitSequenceDiagramOptions } from './emitSequence';
import { emitSequenceDiagram } from './emitSequence';
import type { EmitActivityDiagramOptions } from './emitActivity';
import { emitActivityDiagram } from './emitActivity';
import type { EmitUseCaseDiagramOptions } from './emitUseCase';
import { emitUseCaseDiagram } from './emitUseCase';

// ---------------------------------------------------------------------------
// The engine, in a browser
// ---------------------------------------------------------------------------

/** Where `esbuild.mjs` copies `@plantuml/core`. vitest runs at the repo root. */
const ASSET_DIR = path.resolve(process.cwd(), 'out/media/plantuml');

const HARNESS_PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8" /><title>render validity</title></head>
<body>
<script src="/viz-global.js"></script>
<script type="module">
import { renderToString } from '/plantuml.js';
window.__render = (source, dark) =>
  new Promise((resolve, reject) =>
    renderToString(source.split('\\n'), resolve, reject, { dark: dark }));
window.__engineReady = true;
</script>
</body></html>`;

/**
 * PlantUML does not report a syntax problem through the error callback — it
 * renders its own explanatory error picture and calls that a success
 * (src/preview/html.ts:32-37). These are the strings that picture contains and a
 * real diagram does not.
 */
const ERROR_MARKERS: readonly RegExp[] = [
  /Syntax Error\?/,
  /\[From \w+ \(line \d+\)/,
  /Error line \d+/,
  /cannot be parsed/i,
];

/** What the harness page publishes on its global object. */
interface EngineWindow {
  __render(source: string, dark: boolean): Promise<string>;
}

interface Engine {
  render(source: string, dark: boolean): Promise<string>;
  readonly consoleErrors: readonly string[];
  close(): Promise<void>;
}

async function startEngine(): Promise<Engine> {
  const server = http.createServer((request, response) => {
    const url = (request.url ?? '/').split('?')[0] ?? '/';
    if (url === '/') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end(HARNESS_PAGE);
      return;
    }
    readFile(path.join(ASSET_DIR, path.basename(url))).then(
      (body) => {
        response.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8' });
        response.end(body);
      },
      () => {
        response.writeHead(404);
        response.end(`not built: ${url} — run npm run build`);
      },
    );
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('the harness server did not bind a port');
  }

  let browser: Browser;
  let page: Page;
  const consoleErrors: string[] = [];
  try {
    browser = await chromium.launch();
    page = await browser.newPage();
    page.on('console', (message) => {
      if (message.type() === 'error') {
        consoleErrors.push(message.text());
      }
    });
    page.on('pageerror', (error) => consoleErrors.push(String(error)));
    await page.goto(`http://127.0.0.1:${address.port}/`);
    await page.waitForFunction('globalThis.__engineReady === true', undefined, { timeout: 120_000 });
  } catch (error) {
    server.close();
    throw error;
  }

  return {
    render: (source, dark) =>
      page.evaluate(
        ({ text, isDark }: { text: string; isDark: boolean }) =>
          (globalThis as unknown as EngineWindow).__render(text, isDark),
        { text: source, isDark: dark },
      ),
    consoleErrors,
    async close() {
      await browser.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

/** The rendered SVG stripped to its text, which is where the markers live. */
function svgText(svg: string): string {
  return svg.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

function syntaxProblem(svg: string): string | undefined {
  if (!svg.includes('<svg')) {
    return 'the engine returned something that is not an SVG';
  }
  const text = svgText(svg);
  const marker = ERROR_MARKERS.find((pattern) => pattern.test(text));
  return marker === undefined ? undefined : `PlantUML error diagram (${marker.source}): ${text}`;
}

// ---------------------------------------------------------------------------
// Fixtures — corpus-shaped, not toy-shaped
// ---------------------------------------------------------------------------

const AT = '2026-08-30T00:00:00.000Z';
const DOMAIN = 'file:///w/corpus/typescript/src/domain/media.ts';
const SERVICES = 'file:///w/corpus/typescript/src/services/lendingService.ts';
const CATALOG_URI = 'file:///w/corpus/typescript/src/services/catalog.ts';
const REPO_URI = 'file:///w/corpus/typescript/src/services/repository.ts';

function loc(uri: string, line = 0): SourceLocation {
  return { uri, range: { start: { line, character: 0 }, end: { line, character: 1 } } };
}

function member(name: string, overrides: Partial<UmlMember> = {}): UmlMember {
  return { name, kind: 'field', location: loc(DOMAIN, 1), ...overrides };
}

function entity(
  qualifiedName: string,
  uri: string,
  overrides: Partial<UmlEntity> = {},
): UmlEntity {
  return {
    id: makeEntityId(uri, qualifiedName),
    name: qualifiedName.split('.').at(-1) ?? qualifiedName,
    qualifiedName,
    kind: 'class',
    members: [],
    location: loc(uri),
    completeness: COMPLETENESS_FULL,
    ...overrides,
  };
}

function relate(
  from: string,
  to: string,
  kind: UmlRelationship['kind'],
  label?: string,
): UmlRelationship {
  return { from, to, kind, ...(label === undefined ? {} : { label }) };
}

/**
 * What a real `corpus/typescript` harvest looks like once tsserver has had its
 * say: generics and dotted names in labels, hover detail carrying `<`, `>` and
 * parentheses, every entity kind the mapping table knows, two entities only
 * partially harvested, an inheritance edge pointing at a type outside the
 * harvest scope, and three `meta.notes`.
 */
const CORPUS_MODEL: UmlModel = createModel({
  entities: [
    entity('Library.Book', DOMAIN, {
      members: [
        member('id', { visibility: 'private', detail: 'string' }),
        member('title', { visibility: 'public', detail: 'string' }),
        member('constructor', {
          kind: 'constructor',
          visibility: 'public',
          detail: '(id: string, title: string)',
        }),
        member('borrow', {
          kind: 'method',
          visibility: 'public',
          detail: '(by: Member, until: Date): Promise<Loan>',
        }),
        member('describe', { kind: 'method', visibility: 'protected', isAbstract: true }),
      ],
      completeness: { members: 'partial', inheritance: 'full', associations: 'partial' },
    }),
    entity('Library.Media', DOMAIN, {
      kind: 'interface',
      members: [member('title', { kind: 'property', visibility: 'public', detail: 'string' })],
    }),
    entity('Library.Format', DOMAIN, {
      kind: 'enum',
      members: [
        member('Hardback', { kind: 'enumMember' }),
        member('Paperback', { kind: 'enumMember' }),
      ],
    }),
    entity('Box<T>', DOMAIN, {
      kind: 'struct',
      members: [member('of', { kind: 'method', visibility: 'public', detail: '(value: T): Box<T>' })],
    }),
    entity('Comparable<T>', DOMAIN, {
      kind: 'trait',
      members: [member('compareTo', { kind: 'method', detail: '(other: T): number' })],
    }),
    entity('legacy.thing', DOMAIN, { kind: 'unknown' }),
    entity('LendingService', SERVICES, {
      members: [
        member('catalog', { visibility: 'private', detail: 'Catalog' }),
        member('checkout', {
          kind: 'method',
          visibility: 'public',
          detail: '(isbn: string): Promise<Loan | undefined>',
        }),
        member('MAX_LOANS', { isStatic: true, visibility: 'public', detail: 'number' }),
      ],
      completeness: { members: 'full', inheritance: 'none', associations: 'partial' },
    }),
    entity('Catalog', CATALOG_URI, {
      members: [member('find', { kind: 'method', visibility: 'public', detail: '(isbn: string): Book' })],
    }),
  ],
  relationships: [
    relate(
      makeEntityId(DOMAIN, 'Library.Book'),
      makeEntityId(DOMAIN, 'Library.Media'),
      'implementation',
    ),
    relate(
      makeEntityId(SERVICES, 'LendingService'),
      makeEntityId(CATALOG_URI, 'Catalog'),
      'association',
      'catalog',
    ),
    relate(
      makeEntityId(CATALOG_URI, 'Catalog'),
      makeEntityId(DOMAIN, 'Library.Book'),
      'dependency',
      'find(): Book',
    ),
    // Deliberately dangling: the supertype was never harvested, so `stub` must
    // draw an <<external>> box for it and `skip` must drop the edge.
    relate(
      makeEntityId(DOMAIN, 'Library.Book'),
      makeEntityId('file:///w/node_modules/@types/lib/index.d.ts', 'Record<string, unknown>'),
      'inheritance',
    ),
  ],
  meta: {
    generatedAt: AT,
    notes: [
      'Call hierarchy reached 3 targets outside the workspace.',
      'The language server exposes no type hierarchy for 2 types.',
      'Association harvesting stopped after 200 definition lookups.',
    ],
  },
});

/**
 * Every member carrying a **hover-derived signature**
 * (decisions/15-hover-display-signatures.md, card 29).
 *
 * Before card 29 a TypeScript member line was a bare name, so nothing here had
 * ever met the engine with a real signature on it. These `detail` strings are
 * the actual cleaned output for `corpus/typescript`
 * (src/harvest/hoverSignature.test.ts) plus the shapes that make a member line
 * dangerous rather than merely long: a `|` union, `=>` arrows, nested generics,
 * a quoted string literal in an enum initialiser, `{}` and `[]` in a mapped
 * type, and a signature far wider than any box.
 */
const SIGNATURE_MODEL: UmlModel = createModel({
  entities: [
    entity('LendingService', SERVICES, {
      members: [
        member('catalog', { kind: 'property', detail: ': Catalog' }),
        member('notifier', { kind: 'property', detail: ': Notifier' }),
        member('constructor', {
          kind: 'constructor',
          detail: '(catalog: Catalog, notifier: Notifier): LendingService',
        }),
        member('checkout', {
          kind: 'method',
          detail: '(member: Member, itemId: string, today: Date): Loan | undefined',
        }),
        member('overdueFine', { kind: 'method', detail: '(daysOverdue: number): number' }),
        member('onDone', { kind: 'property', detail: ': (loan: Loan, err?: Error) => Promise<void>' }),
        member('registerOverdueNotificationHandlerForEveryBranch', {
          kind: 'method',
          detail:
            '(handler: (loan: Loan, member: Member, daysOverdue: number) => Promise<void>, ' +
            'options?: { retries: number; backoff: number[] }): Disposable',
        }),
      ],
    }),
    entity('Repository<T>', REPO_URI, {
      members: [
        member('items', { kind: 'property', detail: ': Map<string, T>' }),
        member('add', { kind: 'method', detail: '(id: string, item: T): void' }),
        member('get', { kind: 'method', detail: '(id: string): T | undefined' }),
        // A generic method: the cleaned signature starts at `<`, not `(`.
        member('mapAll', { kind: 'method', detail: '<U>(f: (value: T) => U): U[]' }),
      ],
    }),
    entity('LoanStatus', DOMAIN, {
      kind: 'enum',
      members: [
        member('Active', { kind: 'enumMember', detail: '= "active"' }),
        member('Overdue', { kind: 'enumMember', detail: '= "overdue"' }),
        member('Returned', { kind: 'enumMember', detail: '= "returned"' }),
      ],
    }),
    entity('Notifier', DOMAIN, {
      kind: 'interface',
      members: [
        member('notify', { kind: 'method', detail: '(recipient: Member, message: string): void' }),
      ],
    }),
  ],
  relationships: [
    relate(makeEntityId(SERVICES, 'LendingService'), makeEntityId(DOMAIN, 'Notifier'), 'dependency'),
  ],
  meta: {
    generatedAt: AT,
    notes: [
      'Signature lookup capped at 500 members; 12 more carry names only. ' +
        'Narrow the scope, or turn `lsp-uml.signatures` off to skip the pass entirely.',
    ],
  },
});

/** Names a language server really can hand back, and every one of them is a trap. */
const HOSTILE_MODEL: UmlModel = createModel({
  entities: [
    entity('Weird."quoted".{braced}', DOMAIN, {
      members: [
        member('a|b', { detail: 'Map<string, () => void>' }),
        member('c}d{e', { kind: 'method', detail: '(x: "lit") => number' }),
        member('note as X', { detail: 'string' }),
        member('--dash', { detail: 'A -- B' }),
      ],
    }),
    entity('Ünïcödé—Name', DOMAIN, { kind: 'interface' }),
    entity('@startuml', DOMAIN, { kind: 'enum', members: [member('@enduml', { kind: 'enumMember' })] }),
  ],
  relationships: [
    relate(
      makeEntityId(DOMAIN, 'Weird."quoted".{braced}'),
      makeEntityId(DOMAIN, 'Ünïcödé—Name'),
      'implementation',
      'as "x"',
    ),
  ],
  meta: { generatedAt: AT, notes: ['A note with "quotes", {braces} and a -- dash.'] },
});

const EMPTY_MODEL: UmlModel = createModel({ meta: { generatedAt: AT } });

const NOTES_ONLY_MODEL: UmlModel = createModel({
  meta: { generatedAt: AT, notes: ['No symbols were harvested from this file.'] },
});

// --- call graphs ------------------------------------------------------------

const SERVICE_P = makeParticipantId(SERVICES, 'LendingService');
const CATALOG_P = makeParticipantId(CATALOG_URI, 'Catalog');
const REPO_P = makeParticipantId(REPO_URI, 'Repository');
const DATE_P = makeExternalParticipantId('Date');
const BOX_P = makeParticipantId(DOMAIN, 'Box<T>');

const CHECKOUT = `${SERVICE_P}.checkout`;
const FIND = `${CATALOG_P}.find`;
const GET = `${REPO_P}.get`;
const OVERDUE = `${SERVICE_P}.overdueFine`;
const SET_DATE = `${DATE_P}.setDate`;
const BOX_OF = `${BOX_P}.of`;

function participant(
  id: string,
  name: string,
  overrides: Partial<CallParticipant> = {},
): CallParticipant {
  return { id, name, kind: 'entity', isExternal: false, ...overrides };
}

function call(from: string, to: string, depth: number, order: number, marker?: Call['marker']): Call {
  return { from, to, depth, order, ...(marker === undefined ? {} : { marker }) };
}

/** The graph the bug was reported on: `LendingService.checkout`, with caveats. */
const CORPUS_GRAPH: CallGraph = createCallGraph({
  root: CHECKOUT,
  participants: [
    participant(SERVICE_P, 'LendingService'),
    participant(CATALOG_P, 'Catalog'),
    participant(REPO_P, 'Repository'),
    participant(DATE_P, 'Date', { kind: 'external', isExternal: true }),
  ],
  nodes: [
    { id: CHECKOUT, participantId: SERVICE_P, symbolName: 'checkout', isExternal: false },
    { id: FIND, participantId: CATALOG_P, symbolName: 'find', isExternal: false },
    { id: GET, participantId: REPO_P, symbolName: 'get', isExternal: false },
    { id: OVERDUE, participantId: SERVICE_P, symbolName: 'overdueFine', isExternal: false },
    { id: SET_DATE, participantId: DATE_P, symbolName: 'setDate', isExternal: true },
  ],
  calls: [
    call(CHECKOUT, FIND, 1, 0),
    call(FIND, GET, 2, 1),
    call(GET, SET_DATE, 3, 2, 'truncated'),
    call(CHECKOUT, OVERDUE, 1, 3),
    call(OVERDUE, OVERDUE, 2, 4, 'recursion'),
    call(CHECKOUT, FIND, 1, 5),
  ],
  meta: {
    generatedAt: AT,
    maxDepth: 3,
    includeExternal: true,
    notes: [
      'Call hierarchy reached 1 target outside the workspace.',
      'Depth limit 3 stopped 4 branches.',
    ],
  },
});

/** One participant, no calls — the "this method calls nothing" answer. */
const NO_CALLS_GRAPH: CallGraph = createCallGraph({
  root: CHECKOUT,
  participants: [participant(SERVICE_P, 'LendingService')],
  nodes: [{ id: CHECKOUT, participantId: SERVICE_P, symbolName: 'checkout', isExternal: false }],
  calls: [],
  meta: { generatedAt: AT, maxDepth: 3, notes: ['The call hierarchy provider returned nothing.'] },
});

/** No participants at all — the degradation path, and where `note across` dies. */
const NOTHING_GRAPH: CallGraph = createCallGraph({
  root: 'gone',
  meta: { generatedAt: AT, notes: ['The language server reported no call hierarchy.'] },
});

/** A message whose callee has no participant: the emitter comments it out. */
const DANGLING_GRAPH: CallGraph = createCallGraph({
  root: CHECKOUT,
  participants: [participant(SERVICE_P, 'LendingService')],
  nodes: [{ id: CHECKOUT, participantId: SERVICE_P, symbolName: 'checkout', isExternal: false }],
  calls: [call(CHECKOUT, 'ghost', 1, 0)],
  meta: { generatedAt: AT, maxDepth: 1, notes: ['1 call target could not be resolved.'] },
});

/** Generics, quotes and braces on a lifeline label. */
const HOSTILE_GRAPH: CallGraph = createCallGraph({
  root: CHECKOUT,
  participants: [
    participant(SERVICE_P, 'LendingService'),
    participant(BOX_P, 'Box<T>'),
    participant(makeParticipantId(DOMAIN, 'Weird'), 'Box{"T"} -- note as X'),
  ],
  nodes: [
    { id: CHECKOUT, participantId: SERVICE_P, symbolName: 'checkout', isExternal: false },
    { id: BOX_OF, participantId: BOX_P, symbolName: 'of<T>', isExternal: false },
    {
      id: `${makeParticipantId(DOMAIN, 'Weird')}.x`,
      participantId: makeParticipantId(DOMAIN, 'Weird'),
      symbolName: '"quoted"',
      isExternal: false,
    },
  ],
  calls: [
    call(CHECKOUT, BOX_OF, 1, 0),
    call(CHECKOUT, `${makeParticipantId(DOMAIN, 'Weird')}.x`, 1, 1, 'truncated'),
  ],
  meta: { generatedAt: AT, maxDepth: 1, notes: ['A note with "quotes" and a -- dash.'] },
});

/**
 * Three levels of nesting, all of them entered from a different owner
 * (boards/project-backlog/35).
 *
 * The sequence emitter draws depth as `activate`/`deactivate` on a lifeline;
 * `emitActivityDiagram` draws it as a `partition` inside a `partition` inside a
 * `partition`, which is a construct nothing else in this suite produces and which
 * `activity-beta` parses with its own rules. `HOSTILE_GRAPH` covers what happens
 * when the labels on those boxes are hostile; this covers the boxes themselves.
 */
const DEEP_GRAPH: CallGraph = createCallGraph({
  root: CHECKOUT,
  participants: [
    participant(SERVICE_P, 'LendingService'),
    participant(CATALOG_P, 'Catalog'),
    participant(REPO_P, 'Repository'),
    participant(BOX_P, 'Box<T>'),
  ],
  nodes: [
    { id: CHECKOUT, participantId: SERVICE_P, symbolName: 'checkout', isExternal: false },
    { id: FIND, participantId: CATALOG_P, symbolName: 'find', isExternal: false },
    { id: GET, participantId: REPO_P, symbolName: 'get', isExternal: false },
    { id: BOX_OF, participantId: BOX_P, symbolName: 'of<T>', isExternal: false },
    { id: OVERDUE, participantId: SERVICE_P, symbolName: 'overdueFine', isExternal: false },
  ],
  calls: [
    call(CHECKOUT, FIND, 1, 0),
    call(FIND, GET, 2, 1),
    call(GET, BOX_OF, 3, 2),
    // A nested call back into the *root's own* owner: the case a group-by-entity
    // partition rule would have flattened (decisions/18).
    call(GET, OVERDUE, 3, 3, 'truncated'),
    call(CHECKOUT, OVERDUE, 1, 4),
  ],
  meta: {
    generatedAt: AT,
    maxDepth: 3,
    includeExternal: false,
    notes: ['Depth limit 3 stopped 1 branch.'],
  },
});

// --- use-case models --------------------------------------------------------

/*
 * The use-case emitter's own hostile set (boards/project-backlog/34). Its shapes
 * are different from the other two emitters', so the fixtures are too: a
 * `rectangle` with a body, a `rectangle` with none, arrow labels, and a `legend`
 * that is the *only* thing on the page in the degenerate case.
 */

const DOMAIN_DIR = 'file:///w/corpus/typescript/src/domain';
const MEMBER_URI = `${DOMAIN_DIR}/member.ts`;

const USE_CASE_CAPS = {
  maxCallerLookups: 200,
  callablesFound: 14,
  callablesQueried: 14,
  callablesWithoutExternalCallers: 9,
};

/** What a real `corpus/typescript/src/domain` boundary scan produces. */
const CORPUS_USE_CASES: UseCaseModel = createUseCaseModel({
  boundary: { name: 'src/domain', uri: DOMAIN_DIR },
  useCases: [
    {
      id: makeUseCaseId(DOMAIN, 'MediaItem.describe'),
      name: 'MediaItem.describe',
      detail: '(): string',
      location: { uri: DOMAIN, range: { start: { line: 12, character: 2 }, end: { line: 14, character: 3 } } },
      externalCallerCount: 1,
    },
    {
      id: makeUseCaseId(DOMAIN, 'MediaItem.loanPeriodDays'),
      name: 'MediaItem.loanPeriodDays',
      location: { uri: DOMAIN, range: { start: { line: 9, character: 2 }, end: { line: 9, character: 30 } } },
      externalCallerCount: 1,
    },
    {
      id: makeUseCaseId(MEMBER_URI, 'Member.addLoan'),
      name: 'Member.addLoan',
      location: { uri: MEMBER_URI, range: { start: { line: 11, character: 2 }, end: { line: 13, character: 3 } } },
      externalCallerCount: 2,
    },
    {
      id: makeUseCaseId(DOMAIN, 'Box<T>.of'),
      name: 'Box<T>.of',
      location: { uri: DOMAIN, range: { start: { line: 40, character: 2 }, end: { line: 42, character: 3 } } },
      externalCallerCount: 1,
    },
  ],
  actors: [
    {
      id: makeActorId('src/services'),
      name: 'src/services',
      location: {
        uri: 'file:///w/corpus/typescript/src/services',
        range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
      },
    },
    { id: makeActorId('external'), name: 'external' },
  ],
  links: [
    { actorId: makeActorId('external'), useCaseId: makeUseCaseId(DOMAIN, 'Box<T>.of'), callSiteCount: 1 },
    {
      actorId: makeActorId('src/services'),
      useCaseId: makeUseCaseId(MEMBER_URI, 'Member.addLoan'),
      callSiteCount: 4,
    },
    {
      actorId: makeActorId('src/services'),
      useCaseId: makeUseCaseId(DOMAIN, 'MediaItem.describe'),
      callSiteCount: 1,
    },
    {
      actorId: makeActorId('src/services'),
      useCaseId: makeUseCaseId(DOMAIN, 'MediaItem.loanPeriodDays'),
      callSiteCount: 1,
    },
  ],
  meta: {
    generatedAt: AT,
    caps: USE_CASE_CAPS,
    notes: [
      'Scanned 200 of 640 callables; the lookup budget (200) stopped the scan.',
      '9 scanned callable(s) had no caller outside the boundary and are not drawn.',
    ],
  },
});

/** Nothing calls in: a boxless `rectangle` and a legend, and nothing else. */
const NO_USE_CASES: UseCaseModel = createUseCaseModel({
  boundary: { name: 'src/services', uri: 'file:///w/corpus/typescript/src/services' },
  meta: {
    generatedAt: AT,
    caps: { ...USE_CASE_CAPS, callablesWithoutExternalCallers: 14 },
    notes: ['The language server returned no call hierarchy for any callable in this folder.'],
  },
});

/** Names a server really can hand back, in every label position this emitter has. */
const HOSTILE_USE_CASES: UseCaseModel = createUseCaseModel({
  boundary: { name: 'src/{weird}."scoped"' },
  useCases: [
    {
      id: makeUseCaseId(DOMAIN, 'Weird."quoted".{braced}'),
      name: 'Weird."quoted".{braced}',
      detail: '(x: "lit") => number',
      location: { uri: DOMAIN, range: { start: { line: 0, character: 0 }, end: { line: 1, character: 0 } } },
      externalCallerCount: 1,
    },
    {
      id: makeUseCaseId(DOMAIN, 'Ünïcödé—Name.rectangle'),
      name: 'Ünïcödé—Name.rectangle',
      location: { uri: DOMAIN, range: { start: { line: 2, character: 0 }, end: { line: 3, character: 0 } } },
      externalCallerCount: 1,
    },
    {
      // A declared name beside a derived one — the annotation path decision 17
      // shapes the model for, rendered before anything writes it.
      id: makeUseCaseId(DOMAIN, 'LendingService.checkout'),
      name: 'LendingService.checkout',
      location: { uri: DOMAIN, range: { start: { line: 5, character: 0 }, end: { line: 6, character: 0 } } },
      externalCallerCount: 1,
      provenance: 'declared',
      declaredName: 'Check out a "book"',
    },
  ],
  actors: [
    { id: makeActorId('src/a "b" {c}'), name: 'src/a "b" {c}' },
    { id: makeActorId('src/-- dashed'), name: 'src/-- dashed' },
  ],
  links: [
    {
      actorId: makeActorId('src/a "b" {c}'),
      useCaseId: makeUseCaseId(DOMAIN, 'Weird."quoted".{braced}'),
      callSiteCount: 12,
    },
    {
      actorId: makeActorId('src/-- dashed'),
      useCaseId: makeUseCaseId(DOMAIN, 'Ünïcödé—Name.rectangle'),
      callSiteCount: 1,
    },
    // Deliberately dangling: the emitter must comment it out, and a comment must
    // not take the diagram down with it.
    { actorId: makeActorId('src/ghost'), useCaseId: 'ghost', callSiteCount: 1 },
  ],
  meta: {
    generatedAt: AT,
    caps: USE_CASE_CAPS,
    notes: ['A note with "quotes", {braces} and a -- dash.'],
  },
});

/** One actor, one use case, no caveats at all — the smallest real picture. */
const MINIMAL_USE_CASES: UseCaseModel = createUseCaseModel({
  boundary: { name: 'src/domain' },
  useCases: [
    {
      id: makeUseCaseId(MEMBER_URI, 'Member.addLoan'),
      name: 'Member.addLoan',
      location: { uri: MEMBER_URI, range: { start: { line: 11, character: 2 }, end: { line: 13, character: 3 } } },
      externalCallerCount: 1,
    },
  ],
  actors: [{ id: makeActorId('src/services'), name: 'src/services' }],
  links: [
    {
      actorId: makeActorId('src/services'),
      useCaseId: makeUseCaseId(MEMBER_URI, 'Member.addLoan'),
      callSiteCount: 1,
    },
  ],
  meta: { generatedAt: AT, caps: USE_CASE_CAPS },
});

// ---------------------------------------------------------------------------
// Option matrices — every switch each emitter exposes
// ---------------------------------------------------------------------------

/*
 * These matrices used to be 16 and 16 combinations wide. Both emitters shed
 * their switches in the wave-2 clean-code sprint (boards/project-backlog/31,
 * KISS 0.45): `danglingEndpoints`, `skinparams` and `completenessNote` on the
 * class side, `skinparams`, `activation`, `staticNote` and `notesFooter` on the
 * sequence side — every one of them exercised only from a test, and two of them
 * (`'skip'`, `staticNote: false`) able only to make the output less honest.
 *
 * Nothing was lost here. None of the removed flags was a *negative control* for
 * this gate: the suite's control is the hand-written broken document in "the
 * gate itself" below, and its coverage comes from the five hostile models and
 * five hostile graphs it sweeps — the diagram shapes PlantUML actually chokes
 * on. `groupBy` survives because `src/app/classDiagramCommand.ts:264` really
 * sets it, so both its values still reach the engine.
 */
const CLASS_OPTIONS: readonly EmitClassDiagramOptions[] = (['none', 'directory'] as const).map(
  (groupBy) => ({ groupBy, title: 'corpus/typescript — Library' }),
);

const SEQUENCE_OPTIONS: readonly EmitSequenceDiagramOptions[] = [
  { title: 'LendingService.checkout' },
];

/**
 * The activity emitter's two output shapes (boards/project-backlog/35).
 *
 * `declaredNames` is the authored-annotation seam decision 18 records: nothing
 * populates it yet, but when something does it changes what an action label
 * *is* — arbitrary human prose inside `:…;` rather than a symbol name — and adds
 * a provenance line to the legend. Both belong in front of the engine now rather
 * than the first time a tag is parsed.
 */
const ACTIVITY_OPTIONS: readonly EmitActivityDiagramOptions[] = [
  { title: 'LendingService.checkout' },
  {
    title: 'LendingService.checkout',
    declaredNames: new Map([
      [FIND, 'Validate the loan request'],
      // A declared name is prose, and prose is where the punctuation lives.
      [GET, 'Fetch "the" item; then stop'],
    ]),
  },
];

/**
 * The use-case emitter has one switch, and the title is not decorative here: it
 * is where the "derived use-case view" wording lands, and an em dash in a
 * `title` line is exactly the kind of thing that has broken a diagram before.
 * Both values are swept.
 */
const USE_CASE_OPTIONS: readonly EmitUseCaseDiagramOptions[] = [
  {},
  { title: 'src/domain — derived use-case view' },
];

function describeOptions(options: object): string {
  return JSON.stringify(options);
}

// ---------------------------------------------------------------------------
// The suite
// ---------------------------------------------------------------------------

let engine: Engine;

beforeAll(async () => {
  engine = await startEngine();
}, 180_000);

afterAll(async () => {
  await engine?.close();
});

/**
 * Render `source` in both palettes and return a failure description, or
 * `undefined` when PlantUML was happy with it.
 */
async function check(source: string, palettes: readonly boolean[]): Promise<string | undefined> {
  for (const dark of palettes) {
    const svg = await engine.render(source, dark);
    const problem = syntaxProblem(svg);
    if (problem !== undefined) {
      return `${problem}\n--- palette: ${dark ? 'dark' : 'light'} — source ---\n${source}`;
    }
  }
  return undefined;
}

async function sweep(
  cases: readonly { readonly label: string; readonly source: string }[],
  palettes: readonly boolean[],
): Promise<void> {
  const failures: string[] = [];
  for (const { label, source } of cases) {
    const problem = await check(source, palettes);
    if (problem !== undefined) {
      failures.push(`${label}\n${problem}`);
    }
  }
  expect(failures.join('\n\n========\n\n')).toBe('');
}

describe('the gate itself', () => {
  it('detects a diagram PlantUML cannot parse', async () => {
    // The exact bug this card was filed for. If this ever renders clean the
    // marker list has gone stale and the whole suite is decorative.
    const broken = [
      '@startuml',
      'participant "LendingService" as LendingService',
      'LendingService -> LendingService : checkout()',
      '',
      'note as PARTIAL_DATA',
      'Partial data — this diagram is not a complete picture:',
      '* Call hierarchy reached 1 target outside the workspace.',
      'end note',
      '@enduml',
      '',
    ].join('\n');
    expect(syntaxProblem(await engine.render(broken, false))).toMatch(/Syntax Error/);
  }, 60_000);

  it('accepts a diagram PlantUML can parse', async () => {
    const fine = '@startuml\nAlice -> Bob : hello()\n@enduml\n';
    expect(syntaxProblem(await engine.render(fine, false))).toBeUndefined();
  }, 60_000);
});

describe('emitClassDiagram renders', () => {
  const models: readonly { readonly name: string; readonly model: UmlModel }[] = [
    { name: 'a corpus/typescript-shaped model with caveats', model: CORPUS_MODEL },
    { name: 'every member carrying a hover-derived signature', model: SIGNATURE_MODEL },
    { name: 'hostile symbol names', model: HOSTILE_MODEL },
    { name: 'an empty model', model: EMPTY_MODEL },
    { name: 'a model that is nothing but caveats', model: NOTES_ONLY_MODEL },
  ];

  for (const { name, model } of models) {
    it(`${name}, across every option combination`, async () => {
      await sweep(
        CLASS_OPTIONS.map((options) => ({
          label: `emitClassDiagram(${name}, ${describeOptions(options)})`,
          source: emitClassDiagram(model, options),
        })),
        model === CORPUS_MODEL || model === SIGNATURE_MODEL ? [false, true] : [false],
      );
    }, 300_000);
  }
});

describe('emitSequenceDiagram renders', () => {
  const graphs: readonly { readonly name: string; readonly graph: CallGraph }[] = [
    { name: 'the reported corpus graph — recursion, truncation, externals, caveats', graph: CORPUS_GRAPH },
    { name: 'a root with no outgoing calls', graph: NO_CALLS_GRAPH },
    { name: 'a graph with no participants at all', graph: NOTHING_GRAPH },
    { name: 'a message whose callee has no lifeline', graph: DANGLING_GRAPH },
    { name: 'hostile lifeline labels', graph: HOSTILE_GRAPH },
  ];

  for (const { name, graph } of graphs) {
    it(`${name}, across every option combination`, async () => {
      await sweep(
        SEQUENCE_OPTIONS.map((options) => ({
          label: `emitSequenceDiagram(${name}, ${describeOptions(options)})`,
          source: emitSequenceDiagram(graph, options),
        })),
        graph === CORPUS_GRAPH ? [false, true] : [false],
      );
    }, 300_000);
  }
});

/**
 * `activity-beta` is a *different parser* inside PlantUML, with adjacency rules
 * of its own that no golden test can discover — which is exactly the lesson card
 * 25 paid for on the sequence side. Every shape `emitActivityDiagram` can produce
 * meets the engine here: nested partitions, a `note right` inside one, a note as
 * the last thing before `stop`, a bare `start`/`stop` with nothing between them,
 * a `legend` after `stop`, and hostile text in both an action label and a box
 * label.
 */
describe('emitActivityDiagram renders', () => {
  const graphs: readonly { readonly name: string; readonly graph: CallGraph }[] = [
    { name: 'the corpus graph — recursion, truncation, externals, caveats', graph: CORPUS_GRAPH },
    { name: 'three levels of nested partitions', graph: DEEP_GRAPH },
    { name: 'a root with no outgoing calls', graph: NO_CALLS_GRAPH },
    { name: 'a graph with no participants at all', graph: NOTHING_GRAPH },
    { name: 'an action whose callee has no node', graph: DANGLING_GRAPH },
    { name: 'hostile action and partition labels', graph: HOSTILE_GRAPH },
  ];

  for (const { name, graph } of graphs) {
    it(`${name}, across every option combination`, async () => {
      await sweep(
        ACTIVITY_OPTIONS.map((options) => ({
          label: `emitActivityDiagram(${name}, ${describeOptions({
            ...options,
            declaredNames: options.declaredNames === undefined ? undefined : 'set',
          })})`,
          source: emitActivityDiagram(graph, options),
        })),
        graph === CORPUS_GRAPH || graph === DEEP_GRAPH ? [false, true] : [false],
      );
    }, 300_000);
  }
});

/**
 * A use-case diagram is a *third* PlantUML dialect, and it shares nothing with
 * the two above except the wrapper: `rectangle`, `usecase`, `actor` and a
 * `left to right direction` directive. Card 25's lesson is that a construct
 * valid in one diagram type can abandon another one entirely, so every shape
 * this emitter can produce meets the engine here: a rectangle with a body, a
 * rectangle with none (the degenerate case, where the legend is the only other
 * thing on the page), a commented-out link, labelled and unlabelled arrows, and
 * hostile text in the boundary label, an actor label, a use-case label and a
 * note.
 */
describe('emitUseCaseDiagram renders', () => {
  const models: readonly { readonly name: string; readonly model: UseCaseModel }[] = [
    { name: 'a corpus/typescript-shaped boundary with caveats', model: CORPUS_USE_CASES },
    { name: 'a boundary nothing calls into', model: NO_USE_CASES },
    { name: 'hostile boundary, actor, use-case and note labels', model: HOSTILE_USE_CASES },
    { name: 'one actor, one use case, no caveats', model: MINIMAL_USE_CASES },
  ];

  for (const { name, model } of models) {
    it(`${name}, across every option combination`, async () => {
      await sweep(
        USE_CASE_OPTIONS.map((options) => ({
          label: `emitUseCaseDiagram(${name}, ${describeOptions(options)})`,
          source: emitUseCaseDiagram(model, options),
        })),
        model === CORPUS_USE_CASES ? [false, true] : [false],
      );
    }, 300_000);
  }
});

describe('the engine', () => {
  it('logged no console errors while rendering any of it', () => {
    expect(engine.consoleErrors).toEqual([]);
  });
});
