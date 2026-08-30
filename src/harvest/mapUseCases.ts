/**
 * Pure boundary analysis: symbols in, {@link UseCaseModel} out
 * (decisions/17-derived-use-case-view.md).
 *
 * **No `vscode` import**, no I/O, no async — the sibling of `mapSymbols.ts` and
 * `mapCalls.ts`, and for the same reason: every decision about *shape* is
 * testable under bare vitest, and `passes/boundary.ts` is left with nothing but
 * the provider round trips and their timing.
 *
 * Three decisions live here, and each one is where the view could quietly start
 * lying if it were made carelessly:
 *
 *  1. **Which symbols are candidates.** Callable members of harvested types, in
 *     a stable order. Not filtered by visibility — `DocumentSymbol` carries no
 *     modifiers, so "public" is never known — and deliberately so: a genuinely
 *     private method cannot be called from outside the boundary, so the evidence
 *     filters it out better than a guessed modifier would (decision 17).
 *  2. **Which callers are outside.** URI-prefix containment against the scope,
 *     which is the same test `scopeContains` makes for a live diagram session.
 *     An *inside* caller is not a use of the boundary and contributes nothing —
 *     `Book.describe` calling `super.describe()` is the corpus case that makes
 *     this matter.
 *  3. **What an actor is called.** The directory of the calling file, spelled
 *     relative to the workspace root. A path, on purpose: `src/services` cannot
 *     be misread as a person the way a class name could.
 */

import type {
  HarvestScope,
  Range,
  SourceLocation,
  UseCaseActor,
  UseCaseBoundary,
  UseCaseCaps,
  UseCaseLink,
  UseCaseModel,
} from '../ir';
import {
  EXTERNAL_MODULE,
  callableMembers,
  createModel,
  createUseCaseModel,
  makeActorId,
  makeUseCaseId,
  orderedUseCaseModel,
  scopeContains,
} from '../ir';

import type { MappedDocument } from './mapSymbols';

// ---------------------------------------------------------------------------
// Candidates
// ---------------------------------------------------------------------------

/**
 * One callable inside the boundary, before anything is known about who calls it.
 *
 * It carries both a `location` (the whole declaration, which is what the IR
 * shows a reader) and an `anchor` (the identifier's range, which is where a
 * provider command must be aimed). They are different ranges and confusing them
 * is the mistake `MappedDocument.memberAnchors` exists to prevent: `public
 * readonly id: string` starts at `public`, a position the server describes as
 * nothing at all.
 */
export interface UseCaseCandidate {
  readonly id: string;
  /** `Member.addLoan` — qualified within its document. */
  readonly name: string;
  readonly detail?: string;
  readonly location: SourceLocation;
  /** The identifier's range. Aim `prepareCallHierarchy` here, not at `location`. */
  readonly anchor: Range;
}

/**
 * Every callable member of every harvested type, in document-then-declaration
 * order.
 *
 * The order is part of the contract, exactly as it is for
 * `callableMembers`: the boundary pass caps this list, and a cap is only
 * meaningful — and only reproducible between two runs — if the order is.
 *
 * A member with no anchor is skipped rather than aimed at its declaration's
 * first character: a provider asked about a modifier keyword answers nothing,
 * and spending a round trip to learn that is worse than not spending it.
 */
export function useCaseCandidates(
  documents: readonly MappedDocument[],
): readonly UseCaseCandidate[] {
  const candidates: UseCaseCandidate[] = [];

  for (const document of documents) {
    // `callableMembers` walks a whole model, and it is the single place that
    // knows which member kinds can be called at all (src/ir/memberQueries.ts).
    // Wrapping one document's entities in a throwaway model is cheaper than
    // restating that knowledge here and letting the two drift.
    const model = createModel({ entities: document.entities });

    for (const { entity, member } of callableMembers(model)) {
      // `memberAnchors` is index-aligned with `entity.members`, so the anchor is
      // found by the member's position in its own entity, not by name — two
      // overloads share a name and must not share an anchor.
      const memberIndex = entity.members.indexOf(member);
      const anchor = document.memberAnchors.get(entity.id)?.[memberIndex];
      if (anchor === undefined) {
        continue;
      }
      const name = `${entity.name}.${member.name}`;
      candidates.push({
        id: makeUseCaseId(entity.location.uri, `${entity.qualifiedName}.${member.name}`),
        name,
        ...(member.detail === undefined ? {} : { detail: member.detail }),
        location: member.location,
        anchor,
      });
    }
  }

  return candidates;
}

// ---------------------------------------------------------------------------
// Callers
// ---------------------------------------------------------------------------

/**
 * One caller, reduced to what the model needs. A `vscode.CallHierarchyItem`
 * plus its `fromRanges` collapses to this; nothing `vscode`-shaped crosses into
 * this module.
 */
export interface PlainCaller {
  /** The calling callable's own name, e.g. `checkout`. */
  readonly name: string;
  /** The file the call is written in. */
  readonly uri: string;
  /** The caller's declaration line — part of its identity, so overloads differ. */
  readonly line: number;
  /** How many call sites this caller has into the candidate. At least 1. */
  readonly callSiteCount: number;
}

/** A candidate and every caller the server reported for it, inside and outside. */
export interface CandidateCallers {
  readonly candidate: UseCaseCandidate;
  readonly callers: readonly PlainCaller[];
}

/** Two callers are the same caller when they are the same declaration. */
function callerIdentity(caller: PlainCaller): string {
  return `${caller.uri}#${caller.name}@${caller.line}`;
}

// ---------------------------------------------------------------------------
// Module paths — what an actor is called
// ---------------------------------------------------------------------------

/** The directory part of a URI, without its trailing slash. */
export function directoryOf(uri: string): string {
  const at = uri.lastIndexOf('/');
  return at <= 0 ? uri : uri.slice(0, at);
}

function lastSegment(path: string): string {
  const at = path.lastIndexOf('/');
  return at < 0 ? path : path.slice(at + 1);
}

/** Percent-decoding that never throws — a malformed URI keeps its raw text. */
function readable(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/**
 * What to call the module a caller lives in: the caller file's **directory**,
 * relative to the workspace root that contains it.
 *
 * `file:///w/corpus/typescript/src/services/lendingService.ts` under the root
 * `file:///w/corpus/typescript` is `src/services`.
 *
 * Two edges, both answered rather than guessed:
 *
 * - a file sitting **at** a workspace root has no relative directory, so the
 *   root's own last segment is used (`typescript`) — a package name is a better
 *   label than an empty string;
 * - a file under **no** root is outside the workspace entirely (`node_modules`,
 *   a standard library, a generated `.d.ts`) and collapses into the single
 *   {@link EXTERNAL_MODULE} actor. One box, because "everything we do not ship"
 *   is one fact about the boundary, and thirty of them would bury the ones that
 *   matter.
 *
 * The longest matching root wins, which is what makes nested multi-root
 * workspaces resolve to the inner project rather than its parent.
 */
export function modulePathOf(uri: string, roots: readonly string[]): string {
  let best: string | undefined;
  for (const candidate of roots) {
    const root = candidate.endsWith('/') ? candidate.slice(0, -1) : candidate;
    if (uri.startsWith(`${root}/`) && (best === undefined || root.length > best.length)) {
      best = root;
    }
  }
  if (best === undefined) {
    return EXTERNAL_MODULE;
  }

  const relative = uri.slice(best.length + 1);
  const at = relative.lastIndexOf('/');
  return readable(at < 0 ? lastSegment(best) : relative.slice(0, at));
}

// ---------------------------------------------------------------------------
// Assembly
// ---------------------------------------------------------------------------

export interface BuildUseCaseModelInput {
  readonly boundary: UseCaseBoundary;
  /** The scope, for the inside/outside test. */
  readonly scope: HarvestScope;
  readonly workspaceRoots: readonly string[];
  /** One entry per candidate that was actually asked about. */
  readonly results: readonly CandidateCallers[];
  /** How many candidates the scope held, including any the cap left unasked. */
  readonly candidatesFound: number;
  readonly maxCallerLookups: number;
  readonly notes: readonly string[];
  /** Injectable so golden output is byte-identical run to run. */
  readonly generatedAt?: string;
}

/**
 * Fold per-candidate caller lists into the finished model.
 *
 * Everything a reader will be told is decided here, so the rules are worth
 * stating flatly:
 *
 * - A candidate becomes a **use case** only if at least one caller is outside
 *   the boundary. Zero-caller candidates are counted, not listed — the count is
 *   the honest form of "we are not showing you these", and decision 17's second
 *   disclosure is that the set is not the same as "unused".
 * - `externalCallerCount` counts **distinct callers**, so one function calling a
 *   method three times is one caller; the three call sites show up on the link.
 * - A **link** is per (actor module, use case) and sums the call sites of every
 *   caller in that module, so an edge's number is the number of places in that
 *   module a reader can go and look at.
 * - The result is passed through `orderedUseCaseModel`, so a model built from a
 *   concurrent walk is byte-identical to one built from a sequential one.
 */
export function buildUseCaseModel(input: BuildUseCaseModelInput): UseCaseModel {
  const outsideOf = (uri: string): boolean => !scopeContains(input.scope, uri);

  const useCases: {
    readonly id: string;
    readonly name: string;
    readonly detail?: string;
    readonly location: SourceLocation;
    readonly externalCallerCount: number;
  }[] = [];
  const actors = new Map<string, UseCaseActor>();
  const callSites = new Map<string, UseCaseLink>();
  let withoutExternalCallers = 0;

  for (const { candidate, callers } of input.results) {
    const outside = callers.filter((caller) => outsideOf(caller.uri));
    if (outside.length === 0) {
      withoutExternalCallers += 1;
      continue;
    }

    const distinct = new Set(outside.map(callerIdentity));
    useCases.push({
      id: candidate.id,
      name: candidate.name,
      ...(candidate.detail === undefined ? {} : { detail: candidate.detail }),
      location: candidate.location,
      externalCallerCount: distinct.size,
    });

    for (const caller of outside) {
      const modulePath = modulePathOf(caller.uri, input.workspaceRoots);
      const actorId = makeActorId(modulePath);
      if (!actors.has(actorId)) {
        actors.set(actorId, {
          id: actorId,
          name: modulePath,
          // An external actor has no one directory to point at; everything
          // inside the workspace does, and it is the folder a reader would open.
          ...(modulePath === EXTERNAL_MODULE
            ? {}
            : {
                location: {
                  uri: directoryOf(caller.uri),
                  range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
                },
              }),
        });
      }

      const key = `${actorId} ${candidate.id}`;
      const existing = callSites.get(key);
      callSites.set(key, {
        actorId,
        useCaseId: candidate.id,
        callSiteCount: (existing?.callSiteCount ?? 0) + Math.max(1, caller.callSiteCount),
      });
    }
  }

  const caps: UseCaseCaps = {
    maxCallerLookups: input.maxCallerLookups,
    callablesFound: input.candidatesFound,
    callablesQueried: input.results.length,
    callablesWithoutExternalCallers: withoutExternalCallers,
  };

  return orderedUseCaseModel(
    createUseCaseModel({
      boundary: input.boundary,
      useCases,
      actors: [...actors.values()],
      links: [...callSites.values()],
      meta: {
        caps,
        ...(input.generatedAt === undefined ? {} : { generatedAt: input.generatedAt }),
        ...(input.notes.length > 0 ? { notes: [...input.notes] } : {}),
      },
    }),
  );
}

// ---------------------------------------------------------------------------
// The standing disclosures
// ---------------------------------------------------------------------------

/**
 * The notes every derived use-case view carries about its own scan, derived
 * from the caps rather than written by whoever assembled the model.
 *
 * Kept separate from {@link buildUseCaseModel} so the wording can be tested
 * directly, and so a caller that already has a model (a refresh, a dump) can
 * regenerate them without re-running the harvest.
 */
export function capNotes(caps: UseCaseCaps): readonly string[] {
  const notes: string[] = [];
  if (caps.callablesQueried < caps.callablesFound) {
    notes.push(
      `Scanned ${caps.callablesQueried} of ${caps.callablesFound} callables; the lookup budget ` +
        `(${caps.maxCallerLookups}) stopped the scan, so callers of the rest are unknown.`,
    );
  }
  if (caps.callablesWithoutExternalCallers > 0) {
    notes.push(
      `${caps.callablesWithoutExternalCallers} scanned callable(s) had no caller outside the ` +
        'boundary and are not drawn. That is not the same as unused: an entry point invoked by a ' +
        'framework, a runtime or reflection is called from somewhere static call hierarchy cannot see.',
    );
  }
  return notes;
}
