/**
 * The use-case model: the IR behind derived use-case views
 * (decisions/17-derived-use-case-view.md).
 *
 * The third sibling of {@link ../ir/model UmlModel} and
 * {@link ../ir/callGraph CallGraph}, and a sibling for the same reason decision
 * 08 gave for the second one — the invariants contradict each other. A class
 * model is a set of types with deduplicated edges; a call graph is an *ordered*
 * list of messages where duplicates are meaningful; this is a **bipartite graph
 * with counted edges and a boundary**, where `x3` on a link means three call
 * sites and collapsing it would erase the only quantity the picture carries.
 *
 * Like the rest of `src/ir/`, pure TypeScript: no `vscode`, no I/O, no async, no
 * clock beyond an injected timestamp.
 *
 * ## What this structure is honestly a model of
 *
 * Not requirements. A language server knows nothing about human roles or
 * business goals, so nothing here pretends to. What it models is a measurable
 * fact about a codebase:
 *
 * > For this folder, which of its callables receive calls from outside it, and
 * > which modules make those calls.
 *
 * That is an API-surface map drawn in use-case notation, and the four
 * disclosures decision 17 fixes are carried on the data rather than left to a
 * reader to infer:
 *
 * - an {@link UseCaseActor} is a **calling module**, never a person — its name
 *   is a directory path, which is the honest thing to print;
 * - {@link UseCaseCaps.callablesWithoutExternalCallers} counts the callables
 *   that produced no link, because "not shown" must be a number rather than a
 *   silence: a framework entry point is called from somewhere static call
 *   hierarchy cannot see;
 * - {@link UseCaseCaps} says how much of the scope was actually scanned, so a
 *   capped run reports its own edge;
 * - {@link UseCaseMeta.notes} carries everything else the harvest could not do.
 *
 * ## Room for authored annotations
 *
 * Both {@link UseCase} and {@link UseCaseActor} carry `provenance` and
 * `declaredName`, and neither is written by anything today. They exist so that
 * reading `@usecase` / `@actor` doc-comment tags later is an *additive* change
 * (decision 17, "Authored annotations (future)"). Absent `provenance` means
 * `'derived'`, so every model built now is already correct under the wider
 * union.
 */

import type { SourceLocation } from './model';
import { IR_VERSION } from './model';

// ---------------------------------------------------------------------------
// Identity
// ---------------------------------------------------------------------------

/**
 * A use case's identity — `<uri>#<qualifiedName>`, the same spelling
 * {@link makeEntityId} uses, because a use case *is* a member of a harvested
 * type and the shared shape makes the two joinable by eye in a dump.
 */
export type UseCaseId = string;

/**
 * An actor's identity — `module:<path>` for a directory inside the workspace,
 * `module:external` for everything outside it.
 */
export type ActorId = string;

const SEPARATOR = '#';
const MODULE_PREFIX = 'module:';

/** The one actor every out-of-workspace caller collapses into. */
export const EXTERNAL_MODULE = 'external';

export function makeUseCaseId(uri: string, qualifiedName: string): UseCaseId {
  return `${uri}${SEPARATOR}${qualifiedName}`;
}

export function makeActorId(modulePath: string): ActorId {
  return `${MODULE_PREFIX}${modulePath}`;
}

// ---------------------------------------------------------------------------
// Provenance
// ---------------------------------------------------------------------------

/**
 * Where an element's identity came from.
 *
 * - `'derived'` — inferred from what the language server reported. The only
 *   value anything produces today; absent means this.
 * - `'declared'` — the author said so, in a doc-comment tag. Reserved for the
 *   follow-up card; see decision 17.
 */
export type UseCaseProvenance = 'derived' | 'declared';

// ---------------------------------------------------------------------------
// The pieces
// ---------------------------------------------------------------------------

/** The system boundary — which *is* the scope, never a guess about one. */
export interface UseCaseBoundary {
  /** Display name: the scope path, e.g. `src/domain`. */
  readonly name: string;
  /** The folder URI the scope was taken from, when there was one. */
  readonly uri?: string;
}

/** One callable inside the boundary that something outside it calls. */
export interface UseCase {
  readonly id: UseCaseId;
  /** `Member.addLoan` — qualified within its document, never with the path. */
  readonly name: string;
  /** Display-only signature text, when the server had any. Never parsed. */
  readonly detail?: string;
  readonly location: SourceLocation;
  /**
   * How many distinct callers outside the boundary reach it. Not the number of
   * call sites — that is per-link, on {@link UseCaseLink.callSiteCount} — and
   * not the number of actors, since one module can hold several callers.
   */
  readonly externalCallerCount: number;
  /** Absent means {@link UseCaseProvenance} `'derived'`. */
  readonly provenance?: UseCaseProvenance;
  /** The author's own wording for this use case, when they gave one. */
  readonly declaredName?: string;
}

/**
 * One caller module outside the boundary.
 *
 * The name is a **directory path**, and that is the honest disclosure built into
 * the shape: `src/services` cannot be mistaken for a person the way `Member`
 * could.
 */
export interface UseCaseActor {
  readonly id: ActorId;
  /** `src/services`, or `external` for callers outside the workspace. */
  readonly name: string;
  /** The directory URI, when the caller was inside the workspace. */
  readonly location?: SourceLocation;
  /** Absent means {@link UseCaseProvenance} `'derived'`. */
  readonly provenance?: UseCaseProvenance;
  /** The author's own wording for this actor, when they gave one. */
  readonly declaredName?: string;
}

/** An actor uses a use case, `callSiteCount` times over. */
export interface UseCaseLink {
  readonly actorId: ActorId;
  readonly useCaseId: UseCaseId;
  /**
   * Distinct call sites behind this edge, summed across the module's callers.
   * At least 1 — a link with no call site behind it is not a link.
   */
  readonly callSiteCount: number;
}

// ---------------------------------------------------------------------------
// Meta
// ---------------------------------------------------------------------------

/**
 * What the scan actually covered. Every field is a *number the caveat prints*,
 * which is the whole reason they are on the model rather than in a log line.
 */
export interface UseCaseCaps {
  /** The lookup budget this run was given. */
  readonly maxCallerLookups: number;
  /** Callable members found inside the boundary. */
  readonly callablesFound: number;
  /** How many of them were actually asked about before the budget ran out. */
  readonly callablesQueried: number;
  /**
   * Queried callables that reported no caller outside the boundary.
   *
   * Printed, not hidden: it is the size of the set the diagram is *not* showing,
   * and decision 17's second disclosure is that this set is not the same as
   * "unused" — a framework entry point lives in here.
   */
  readonly callablesWithoutExternalCallers: number;
}

export interface UseCaseMeta {
  readonly irVersion: string;
  /** ISO 8601. A snapshot of a workspace, never a persisted document. */
  readonly generatedAt: string;
  readonly caps: UseCaseCaps;
  /** Human-readable degradation notes, surfaced in the UI and in the diagram. */
  readonly notes?: readonly string[];
}

// ---------------------------------------------------------------------------
// The model
// ---------------------------------------------------------------------------

export interface UseCaseModel {
  readonly boundary: UseCaseBoundary;
  readonly useCases: readonly UseCase[];
  readonly actors: readonly UseCaseActor[];
  readonly links: readonly UseCaseLink[];
  readonly meta: UseCaseMeta;
}

// ---------------------------------------------------------------------------
// Construction
// ---------------------------------------------------------------------------

export const EMPTY_USE_CASE_CAPS: UseCaseCaps = {
  maxCallerLookups: 0,
  callablesFound: 0,
  callablesQueried: 0,
  callablesWithoutExternalCallers: 0,
};

export interface CreateUseCaseModelInput {
  readonly boundary: UseCaseBoundary;
  readonly useCases?: readonly UseCase[];
  readonly actors?: readonly UseCaseActor[];
  readonly links?: readonly UseCaseLink[];
  readonly meta?: Partial<UseCaseMeta>;
}

/**
 * Build a model, filling in `meta.irVersion`, defaulting `generatedAt` to now
 * and `caps` to all-zero. Callers that need a deterministic timestamp (tests,
 * golden files) pass one.
 *
 * Deliberately **not** a validator: it does not drop a link whose endpoints are
 * missing, because silently discarding data is how a diagram starts under-
 * reporting without saying so. {@link danglingLinks} answers that question out
 * loud instead, and the emitter comments such a link out where a reader can see
 * it.
 */
export function createUseCaseModel(input: CreateUseCaseModelInput): UseCaseModel {
  return {
    boundary: input.boundary,
    useCases: input.useCases ?? [],
    actors: input.actors ?? [],
    links: input.links ?? [],
    meta: {
      ...input.meta,
      irVersion: IR_VERSION,
      generatedAt: input.meta?.generatedAt ?? new Date().toISOString(),
      caps: input.meta?.caps ?? EMPTY_USE_CASE_CAPS,
    },
  };
}

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------

/**
 * Sort a model's use cases and actors into a stable presentation order, and its
 * links with them.
 *
 * Use cases descend by `externalCallerCount` so the busiest part of the surface
 * reads first, then ascend by name so ties are deterministic; actors ascend by
 * name, because a directory listing has no interesting magnitude. Code-unit
 * comparison, not `localeCompare`, for the reason `render/plantuml/text.ts`
 * gives: collation varies with the host's ICU data and golden output must not.
 *
 * It lives here rather than in the emitter because both render targets and any
 * future dump must agree on what "the order of a use-case model" is.
 */
export function orderedUseCaseModel(model: UseCaseModel): UseCaseModel {
  const byName = (a: string, b: string): number => (a === b ? 0 : a < b ? -1 : 1);

  const useCases = [...model.useCases].sort(
    (a, b) => b.externalCallerCount - a.externalCallerCount || byName(a.name, b.name),
  );
  const actors = [...model.actors].sort((a, b) => byName(a.name, b.name));

  const actorRank = new Map(actors.map((actor, index) => [actor.id, index]));
  const useCaseRank = new Map(useCases.map((useCase, index) => [useCase.id, index]));
  const rankOf = (rank: ReadonlyMap<string, number>, id: string): number =>
    rank.get(id) ?? Number.MAX_SAFE_INTEGER;

  const links = [...model.links].sort(
    (a, b) =>
      rankOf(actorRank, a.actorId) - rankOf(actorRank, b.actorId) ||
      rankOf(useCaseRank, a.useCaseId) - rankOf(useCaseRank, b.useCaseId) ||
      byName(a.actorId, b.actorId) ||
      byName(a.useCaseId, b.useCaseId),
  );

  return { ...model, useCases, actors, links };
}

/**
 * Links whose actor or use case is not in the model.
 *
 * A real harvest cannot produce one; a hand-built or merged model can, and a
 * renderer that silently skipped them would draw a picture with fewer edges than
 * the data has. Callers disclose instead of dropping.
 */
export function danglingLinks(model: UseCaseModel): readonly UseCaseLink[] {
  const actors = new Set(model.actors.map((actor) => actor.id));
  const useCases = new Set(model.useCases.map((useCase) => useCase.id));
  return model.links.filter(
    (link) => !actors.has(link.actorId) || !useCases.has(link.useCaseId),
  );
}

/**
 * Which files this view was built from: the use cases' own declarations.
 *
 * Deliberately *not* the actors' locations. An actor's location is a
 * **directory** — that is what an actor is here — and a directory URI in a
 * contributing set is dead weight: a live session matches saved *files* against
 * it and a directory can never match.
 *
 * The consequence is honest and worth stating: adding a call in a caller module
 * changes what this diagram should say, and a set of declaration files does not
 * notice. The command therefore also gives its session the boundary folder as a
 * `scope`, which covers every edit inside the boundary; an edit outside it is
 * caught by the next explicit refresh. Widening this to "every file that
 * contains a call site" would mean carrying caller files on the model, which is
 * a shape change this view does not otherwise need.
 */
export function contributingUrisOfUseCases(model: UseCaseModel): readonly string[] {
  const uris = new Set<string>();
  for (const useCase of model.useCases) {
    uris.add(useCase.location.uri);
  }
  return [...uris];
}
