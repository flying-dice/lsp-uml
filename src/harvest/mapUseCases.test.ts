import { describe, expect, it } from 'vitest';

import type { HarvestScope } from '../ir';
import { EXTERNAL_MODULE, makeActorId, makeUseCaseId } from '../ir';

import type { CandidateCallers, PlainCaller, UseCaseCandidate } from './mapUseCases';
import {
  buildUseCaseModel,
  capNotes,
  directoryOf,
  modulePathOf,
  useCaseCandidates,
} from './mapUseCases';
import type { PlainDocumentSymbol } from './mapSymbols';
import { SymbolKindCode, mapDocument } from './mapSymbols';

const ROOT = 'file:///w/corpus/typescript';
const DOMAIN_DIR = `${ROOT}/src/domain`;
const MEMBER = `${DOMAIN_DIR}/member.ts`;
const MEDIA = `${DOMAIN_DIR}/media.ts`;
const LENDING = `${ROOT}/src/services/lendingService.ts`;
const CATALOG = `${ROOT}/src/services/catalog.ts`;
const AT = '2026-08-30T00:00:00.000Z';

const SCOPE: HarvestScope = { kind: 'folder', uri: DOMAIN_DIR };

function range(line: number, character = 0, endCharacter = character + 4) {
  return { start: { line, character }, end: { line: line + 1, character: endCharacter } };
}

function symbol(
  name: string,
  kind: number,
  line: number,
  children?: readonly PlainDocumentSymbol[],
): PlainDocumentSymbol {
  return {
    name,
    kind,
    range: range(line),
    // Deliberately a different range from `range`: a member's declaration and
    // its identifier are not the same span, and the anchor must be the latter.
    selectionRange: { start: { line, character: 7 }, end: { line, character: 7 + name.length } },
    ...(children === undefined ? {} : { children }),
  };
}

// ---------------------------------------------------------------------------
// Candidates
// ---------------------------------------------------------------------------

describe('useCaseCandidates', () => {
  const document = mapDocument(MEMBER, [
    symbol('Member', SymbolKindCode.Class, 2, [
      symbol('loans', SymbolKindCode.Field, 3),
      symbol('constructor', SymbolKindCode.Constructor, 5),
      symbol('addLoan', SymbolKindCode.Method, 11),
      symbol('activeLoans', SymbolKindCode.Method, 15),
    ]),
  ]);

  it('takes methods and constructors, and nothing else', () => {
    expect(useCaseCandidates([document]).map((entry) => entry.name)).toEqual([
      'Member.constructor',
      'Member.addLoan',
      'Member.activeLoans',
    ]);
  });

  it('aims at the identifier, not at the declaration’s first character', () => {
    const addLoan = useCaseCandidates([document]).find((entry) => entry.name === 'Member.addLoan');
    expect(addLoan?.anchor).toEqual({
      start: { line: 11, character: 7 },
      end: { line: 11, character: 14 },
    });
    // …while the location stays the whole declaration, which is what a reader is
    // shown and what a live session watches.
    expect(addLoan?.location.range.start).toEqual({ line: 11, character: 0 });
  });

  it('spells an id the way an entity id is spelled, with the qualified name', () => {
    const nested = mapDocument(MEDIA, [
      symbol('Library', SymbolKindCode.Namespace, 0, [
        symbol('Book', SymbolKindCode.Class, 1, [symbol('borrow', SymbolKindCode.Method, 2)]),
      ]),
    ]);
    const [candidate] = useCaseCandidates([nested]);
    expect(candidate?.id).toBe(makeUseCaseId(MEDIA, 'Library.Book.borrow'));
    // The *display* name stays short — a reader wants `Book.borrow`, not the path.
    expect(candidate?.name).toBe('Book.borrow');
  });

  it('preserves document-then-declaration order, which is what makes the cap reproducible', () => {
    const media = mapDocument(MEDIA, [
      symbol('MediaItem', SymbolKindCode.Class, 2, [
        symbol('loanPeriodDays', SymbolKindCode.Method, 8),
        symbol('describe', SymbolKindCode.Method, 10),
      ]),
    ]);
    expect(useCaseCandidates([document, media]).map((entry) => entry.name)).toEqual([
      'Member.constructor',
      'Member.addLoan',
      'Member.activeLoans',
      'MediaItem.loanPeriodDays',
      'MediaItem.describe',
    ]);
  });

  it('carries a server-supplied detail through, and omits an absent one', () => {
    const withDetail = mapDocument(MEMBER, [
      symbol('Member', SymbolKindCode.Class, 0, [
        { ...symbol('addLoan', SymbolKindCode.Method, 1), detail: '(loan: Loan): void' },
      ]),
    ]);
    expect(useCaseCandidates([withDetail])[0]?.detail).toBe('(loan: Loan): void');
    expect(useCaseCandidates([document])[0]?.detail).toBeUndefined();
  });

  it('is empty for a document of free functions — they are members of nothing', () => {
    const free = mapDocument(MEMBER, [symbol('helper', SymbolKindCode.Function, 0)]);
    expect(useCaseCandidates([free])).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Module paths
// ---------------------------------------------------------------------------

describe('modulePathOf', () => {
  const roots = [ROOT];

  it('names the caller file’s directory, relative to its workspace root', () => {
    expect(modulePathOf(LENDING, roots)).toBe('src/services');
  });

  it('falls back to the root’s own name for a file sitting at the root', () => {
    expect(modulePathOf(`${ROOT}/tsconfig.json`, roots)).toBe('typescript');
  });

  it('collapses everything outside every root into one external actor', () => {
    expect(modulePathOf('file:///usr/lib/node_modules/x/index.d.ts', roots)).toBe(EXTERNAL_MODULE);
    expect(modulePathOf(LENDING, [])).toBe(EXTERNAL_MODULE);
  });

  it('resolves to the innermost root in a nested multi-root workspace', () => {
    expect(modulePathOf(LENDING, ['file:///w', 'file:///w/corpus', ROOT])).toBe('src/services');
  });

  it('tolerates a trailing slash on a root', () => {
    expect(modulePathOf(LENDING, [`${ROOT}/`])).toBe('src/services');
  });

  it('percent-decodes a path so a folder with a space reads as one', () => {
    expect(modulePathOf(`${ROOT}/src/my%20services/a.ts`, roots)).toBe('src/my services');
  });
});

describe('directoryOf', () => {
  it('drops the last segment', () => {
    expect(directoryOf(LENDING)).toBe(`${ROOT}/src/services`);
  });

  it('leaves a bare path alone rather than returning nothing', () => {
    expect(directoryOf('lendingService.ts')).toBe('lendingService.ts');
  });
});

// ---------------------------------------------------------------------------
// Assembly
// ---------------------------------------------------------------------------

function candidate(name: string, uri = MEMBER, line = 11): UseCaseCandidate {
  return {
    id: makeUseCaseId(uri, name),
    name,
    location: { uri, range: range(line) },
    anchor: range(line),
  };
}

function caller(name: string, uri: string, line = 3, callSiteCount = 1): PlainCaller {
  return { name, uri, line, callSiteCount };
}

function build(results: readonly CandidateCallers[], candidatesFound = results.length) {
  return buildUseCaseModel({
    boundary: { name: 'src/domain', uri: DOMAIN_DIR },
    scope: SCOPE,
    workspaceRoots: [ROOT],
    results,
    candidatesFound,
    maxCallerLookups: 200,
    notes: [],
    generatedAt: AT,
  });
}

describe('buildUseCaseModel', () => {
  it('promotes a callable with an outside caller and names the caller’s module as an actor', () => {
    const model = build([
      { candidate: candidate('Member.addLoan'), callers: [caller('checkout', LENDING)] },
    ]);
    expect(model.useCases.map((entry) => entry.name)).toEqual(['Member.addLoan']);
    expect(model.actors.map((entry) => entry.name)).toEqual(['src/services']);
    expect(model.links).toEqual([
      {
        actorId: makeActorId('src/services'),
        useCaseId: makeUseCaseId(MEMBER, 'Member.addLoan'),
        callSiteCount: 1,
      },
    ]);
  });

  it('drops a caller inside the boundary — super.describe() is not a use of it', () => {
    const model = build([
      {
        candidate: candidate('MediaItem.describe', MEDIA),
        callers: [caller('describe', MEDIA, 30), caller('checkout', LENDING)],
      },
    ]);
    expect(model.useCases[0]?.externalCallerCount).toBe(1);
    expect(model.actors.map((entry) => entry.name)).toEqual(['src/services']);
  });

  it('does not draw a callable whose only callers are inside, and counts it instead', () => {
    const model = build([
      { candidate: candidate('MediaItem.describe', MEDIA), callers: [caller('describe', MEDIA, 30)] },
      { candidate: candidate('Loan.isOverdue', MEDIA), callers: [] },
    ]);
    expect(model.useCases).toEqual([]);
    expect(model.actors).toEqual([]);
    expect(model.meta.caps.callablesWithoutExternalCallers).toBe(2);
  });

  it('counts distinct callers, and sums their call sites onto the link', () => {
    const model = build([
      {
        candidate: candidate('Member.addLoan'),
        callers: [
          caller('checkout', LENDING, 12, 2),
          caller('renew', LENDING, 30, 1),
          caller('addItem', CATALOG, 5, 3),
        ],
      },
    ]);
    expect(model.useCases[0]?.externalCallerCount).toBe(3);
    // Both callers live in src/services, so there is one actor and one link
    // carrying every call site behind it.
    expect(model.actors).toHaveLength(1);
    expect(model.links).toEqual([
      {
        actorId: makeActorId('src/services'),
        useCaseId: makeUseCaseId(MEMBER, 'Member.addLoan'),
        callSiteCount: 6,
      },
    ]);
  });

  it('floors a caller with no reported call site at one, rather than drawing a zero', () => {
    const model = build([
      { candidate: candidate('Member.addLoan'), callers: [caller('checkout', LENDING, 3, 0)] },
    ]);
    expect(model.links[0]?.callSiteCount).toBe(1);
  });

  it('treats the same name at two declarations as two callers', () => {
    const model = build([
      {
        candidate: candidate('Member.addLoan'),
        callers: [caller('run', LENDING, 4), caller('run', LENDING, 40)],
      },
    ]);
    expect(model.useCases[0]?.externalCallerCount).toBe(2);
  });

  it('gives an in-workspace actor its directory and leaves the external one location-free', () => {
    const model = build([
      {
        candidate: candidate('Member.addLoan'),
        callers: [caller('checkout', LENDING), caller('bind', 'file:///elsewhere/lib.d.ts')],
      },
    ]);
    const services = model.actors.find((entry) => entry.name === 'src/services');
    const external = model.actors.find((entry) => entry.name === EXTERNAL_MODULE);
    expect(services?.location?.uri).toBe(`${ROOT}/src/services`);
    expect(external?.location).toBeUndefined();
  });

  it('marks nothing as declared — everything a harvest produces is derived', () => {
    const model = build([
      { candidate: candidate('Member.addLoan'), callers: [caller('checkout', LENDING)] },
    ]);
    expect(model.useCases[0]?.provenance).toBeUndefined();
    expect(model.useCases[0]?.declaredName).toBeUndefined();
    expect(model.actors[0]?.provenance).toBeUndefined();
  });

  it('records the caps the caveat is generated from', () => {
    const model = build(
      [
        { candidate: candidate('Member.addLoan'), callers: [caller('checkout', LENDING)] },
        { candidate: candidate('Member.activeLoans'), callers: [] },
      ],
      9,
    );
    expect(model.meta.caps).toEqual({
      maxCallerLookups: 200,
      callablesFound: 9,
      callablesQueried: 2,
      callablesWithoutExternalCallers: 1,
    });
  });

  it('is byte-identical whatever order the concurrent walk returned results in', () => {
    const results: CandidateCallers[] = [
      { candidate: candidate('Member.addLoan'), callers: [caller('checkout', LENDING)] },
      {
        candidate: candidate('MediaItem.describe', MEDIA),
        callers: [caller('checkout', LENDING), caller('addItem', CATALOG, 9)],
      },
      { candidate: candidate('Member.activeLoans'), callers: [] },
    ];
    expect(JSON.stringify(build(results))).toBe(JSON.stringify(build([...results].reverse())));
  });

  it('is empty but well formed when nothing was scanned at all', () => {
    const model = build([], 0);
    expect(model.useCases).toEqual([]);
    expect(model.actors).toEqual([]);
    expect(model.links).toEqual([]);
    expect(model.boundary.name).toBe('src/domain');
    expect(model.meta.irVersion).toBe('1');
  });

  it('classifies against a file scope as strictly as against a folder one', () => {
    const model = buildUseCaseModel({
      boundary: { name: 'src/domain', uri: MEMBER },
      scope: { kind: 'file', uri: MEMBER },
      workspaceRoots: [ROOT],
      results: [
        {
          candidate: candidate('Member.addLoan'),
          // A sibling file inside the same folder is now *outside* the boundary.
          callers: [caller('describe', MEDIA, 30), caller('checkout', LENDING)],
        },
      ],
      candidatesFound: 1,
      maxCallerLookups: 200,
      notes: [],
      generatedAt: AT,
    });
    expect(model.actors.map((entry) => entry.name)).toEqual(['src/domain', 'src/services']);
  });
});

// ---------------------------------------------------------------------------
// Disclosures
// ---------------------------------------------------------------------------

describe('capNotes', () => {
  it('says nothing when everything was scanned and everything was used', () => {
    expect(
      capNotes({
        maxCallerLookups: 200,
        callablesFound: 4,
        callablesQueried: 4,
        callablesWithoutExternalCallers: 0,
      }),
    ).toEqual([]);
  });

  it('names how many of how many were scanned when the budget stopped it', () => {
    const [note] = capNotes({
      maxCallerLookups: 200,
      callablesFound: 640,
      callablesQueried: 200,
      callablesWithoutExternalCallers: 0,
    });
    expect(note).toContain('Scanned 200 of 640 callables');
    expect(note).toContain('200');
  });

  it('says that a callable with no outside caller is not the same as an unused one', () => {
    const [note] = capNotes({
      maxCallerLookups: 200,
      callablesFound: 31,
      callablesQueried: 31,
      callablesWithoutExternalCallers: 26,
    });
    expect(note).toContain('26 scanned callable(s) had no caller outside the boundary');
    expect(note).toContain('not the same as unused');
    expect(note).toMatch(/framework|runtime|reflection/);
  });
});
