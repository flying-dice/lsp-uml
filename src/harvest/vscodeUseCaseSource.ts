/**
 * The driven adapter behind {@link UseCaseSource}: builds a
 * {@link UseCaseModel} for a folder by asking the language server who calls into
 * it (decisions/17-derived-use-case-view.md).
 *
 * Thin, like both its siblings, and composed of the same parts. It reuses
 * `passes/enumerate.ts` and `passes/structure.ts` verbatim — so a use-case
 * harvest gets the same file globbing, the same truncation notes and the same
 * cold-start ladder a class harvest gets — and adds one pass of its own,
 * `passes/boundary.ts`. Shape lives in the pure `mapUseCases.ts`; timing in the
 * pure `retry.ts`; provider access in `providerCommands.ts`.
 *
 * ## The three answers, and why they are not one
 *
 * A single "here is a model" return would force the UI to guess what an empty
 * diagram means. So:
 *
 * - **`'no-symbols'`** — the structural pass found no callable member at all.
 *   Either the folder holds no types, or the server for those files never woke
 *   up; the structural pass's own note says which, as far as that is knowable.
 * - **`'unsupported'`** — callables were found and `prepareCallHierarchy`
 *   produced nothing for *any* of them. That is a missing capability, and it
 *   must be said out loud rather than drawn as a folder with no users.
 * - **`'ok'`** — a model. Possibly with no use cases in it, which is a real and
 *   different answer: the server answered, and nothing outside calls in.
 */

import * as vscode from 'vscode';

import type { HarvestScope, UseCaseBoundary, UseCaseModel } from '../ir';
import { createUseCaseModel } from '../ir';
import type { HarvestOptions, UseCaseOptions, UseCaseOutcome, UseCaseSource } from '../ir/ports';

import type { UseCaseCandidate } from './mapUseCases';
import { buildUseCaseModel, capNotes, modulePathOf, useCaseCandidates } from './mapUseCases';
import { enumerateFiles } from './passes/enumerate';
import { BoundaryPass, DEFAULT_MAX_CALLER_LOOKUPS } from './passes/boundary';
import type { BoundaryPassOptions } from './passes/boundary';
import { makeProgressReporter } from './passes/progress';
import { StructurePass } from './passes/structure';
import type { StructurePassOptions } from './passes/structure';

const DEFAULT_CONCURRENCY = 4;

export interface VscodeUseCaseSourceOptions extends StructurePassOptions, BoundaryPassOptions {
  /**
   * Workspace folder URIs, for naming actor modules and deciding what is
   * outside the workspace entirely. Defaults to the open folders; injectable so
   * a walk can be reasoned about in tests.
   */
  readonly workspaceRoots?: readonly string[];
}

export class VscodeUseCaseSource implements UseCaseSource {
  private readonly structure: StructurePass;
  private readonly boundary: BoundaryPass;

  constructor(private readonly options: VscodeUseCaseSourceOptions = {}) {
    this.structure = new StructurePass({
      ...(options.warmupRetry === undefined ? {} : { warmupRetry: options.warmupRetry }),
      ...(options.steadyRetry === undefined ? {} : { steadyRetry: options.steadyRetry }),
    });
    this.boundary = new BoundaryPass({
      ...(options.prepareRetry === undefined ? {} : { prepareRetry: options.prepareRetry }),
      ...(options.callersRetry === undefined ? {} : { callersRetry: options.callersRetry }),
    });
  }

  async harvestUseCases(
    scope: HarvestScope,
    options: UseCaseOptions = {},
  ): Promise<UseCaseOutcome> {
    const roots = this.options.workspaceRoots ?? workspaceRoots();
    const boundary = describeBoundary(scope, roots);
    const maxCallerLookups = options.maxCallerLookups ?? DEFAULT_MAX_CALLER_LOOKUPS;
    const notes: string[] = [];

    const files = await this.filesOf(scope, options, notes);
    if (files.length === 0) {
      notes.push('No files matched the boundary.');
      return {
        status: 'no-symbols',
        model: empty(boundary, maxCallerLookups, notes),
      };
    }

    const concurrency = options.maxConcurrency ?? DEFAULT_CONCURRENCY;
    const progress = makeProgressReporter(options.onProgress, files.length);

    // The structural pass carries the cold-start ladder and the "server never
    // woke up" note, which is exactly the ambiguity a use-case view must not
    // resolve on its own (src/harvest/passes/structure.ts).
    const structural = await this.structure.run(
      files,
      { ...harvestOptionsFrom(options) },
      concurrency,
      progress,
    );
    notes.push(...structural.notes);

    const candidates: readonly UseCaseCandidate[] = useCaseCandidates(structural.documents);
    if (candidates.length === 0) {
      notes.push(
        'No callable members were found inside the boundary. Only methods and constructors of ' +
          'types the symbol provider reported can become use cases; a folder written as free ' +
          'functions has none.',
      );
      return {
        status: 'no-symbols',
        model: empty(boundary, maxCallerLookups, notes),
      };
    }

    const scanned = await this.boundary.run(
      candidates,
      {
        ...(options.cancellation === undefined ? {} : { cancellation: options.cancellation }),
        maxCallerLookups,
      },
      concurrency,
      progress,
    );
    notes.push(...scanned.notes);

    const model = buildUseCaseModel({
      boundary,
      scope,
      workspaceRoots: roots,
      results: scanned.results,
      candidatesFound: candidates.length,
      maxCallerLookups,
      notes: [],
    });

    // Cap notes are derived from the finished caps rather than accumulated as we
    // go, so the numbers in the caveat and the numbers in the model can never
    // disagree (mapUseCases.capNotes).
    const withNotes = withMetaNotes(model, [...notes, ...capNotes(model.meta.caps)]);

    // Every asked-about candidate came back unprepared: the server has no call
    // hierarchy for this language, which is not the same as nobody calling in.
    if (scanned.results.length > 0 && scanned.unprepared === scanned.results.length) {
      return {
        status: 'unsupported',
        model: withMetaNotes(withNotes, [
          ...(withNotes.meta.notes ?? []),
          'The language server returned no call hierarchy for any callable in this folder, so no ' +
            'caller could be found. This view needs an incoming-call provider.',
        ]),
      };
    }

    return { status: 'ok', model: withNotes };
  }

  private async filesOf(
    scope: HarvestScope,
    options: UseCaseOptions,
    notes: string[],
  ): Promise<readonly vscode.Uri[]> {
    if (scope.kind === 'file') {
      return scope.uri === undefined ? [] : [vscode.Uri.parse(scope.uri)];
    }
    const enumerated = await enumerateFiles(scope, harvestOptionsFrom(options));
    notes.push(...enumerated.notes);
    return enumerated.files;
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * The subset of {@link HarvestOptions} the two reused passes read. Spelled out
 * rather than spread, so that adding a field to `UseCaseOptions` cannot
 * accidentally start steering the structural pass.
 */
function harvestOptionsFrom(options: UseCaseOptions): HarvestOptions {
  return {
    ...(options.cancellation === undefined ? {} : { cancellation: options.cancellation }),
    ...(options.include === undefined ? {} : { include: options.include }),
    ...(options.exclude === undefined ? {} : { exclude: options.exclude }),
    ...(options.maxFiles === undefined ? {} : { maxFiles: options.maxFiles }),
    ...(options.maxConcurrency === undefined ? {} : { maxConcurrency: options.maxConcurrency }),
    // Never: a use-case view shows callable *names*, and a hover per member
    // would double the round trips for text no box on this diagram carries.
    signatures: 'off',
  };
}

/**
 * What to call the boundary: the scope's path relative to its workspace root —
 * `src/domain`, not `file:///Users/…/corpus/typescript/src/domain`.
 *
 * `modulePathOf` answers this for a *file*, so a folder scope is asked about a
 * notional file inside it. That is not a trick: the question "what module is
 * this path in" has one implementation and both callers should get the same
 * answer from it.
 */
function describeBoundary(scope: HarvestScope, roots: readonly string[]): UseCaseBoundary {
  if (scope.uri === undefined) {
    return { name: scope.kind === 'workspace' ? 'the workspace' : 'this scope' };
  }
  const folder = scope.uri.endsWith('/') ? scope.uri.slice(0, -1) : scope.uri;
  const name =
    scope.kind === 'file'
      ? modulePathOf(folder, roots)
      : modulePathOf(`${folder}/.`, roots);
  return { name, uri: scope.uri };
}

function workspaceRoots(): readonly string[] {
  return (vscode.workspace.workspaceFolders ?? []).map((folder) => folder.uri.toString());
}

function empty(
  boundary: UseCaseBoundary,
  maxCallerLookups: number,
  notes: readonly string[],
): UseCaseModel {
  return createUseCaseModel({
    boundary,
    meta: {
      caps: {
        maxCallerLookups,
        callablesFound: 0,
        callablesQueried: 0,
        callablesWithoutExternalCallers: 0,
      },
      ...(notes.length > 0 ? { notes: [...notes] } : {}),
    },
  });
}

/** Replace a model's notes, keeping everything else — including `generatedAt`. */
function withMetaNotes(model: UseCaseModel, notes: readonly string[]): UseCaseModel {
  return {
    ...model,
    meta: { ...model.meta, ...(notes.length > 0 ? { notes: [...notes] } : {}) },
  };
}
