/**
 * The driven adapter behind {@link SymbolSource}: answers "what does this code
 * look like?" by asking whatever language server VS Code already has running.
 *
 * It is deliberately thin — and since the card-31 split it is *only* thin. Each
 * of the five passes a harvest runs is its own collaborator, and what is left in
 * this file is composition: run them in order, thread the notes together,
 * assemble the model.
 *
 * | Pass | Module | Pure part |
 * | --- | --- | --- |
 * | 1. enumerate files | `passes/enumerate.ts` | — |
 * | 2-3. warm-up + structure | `passes/structure.ts` | `mapSymbols.ts` |
 * | 4. display signatures | `passes/signatures.ts` | `signaturePlan.ts` |
 * | 5. hierarchy + readiness | `passes/hierarchy.ts` | `readiness.ts`, `mapSymbols.ts` |
 *
 * Every decision about *shape* lives in the pure `mapSymbols.ts`; every decision
 * about *timing* in the pure `retry.ts`; every decision about *readiness* in the
 * pure `readiness.ts`; every provider call goes through `providerCommands.ts`.
 *
 * ## Phase 1 only, and why the type-hierarchy path is missing
 *
 * Decision 07 phase 1 offers two routes to inheritance edges: type hierarchy
 * where the server has it, `executeImplementationProvider` where it does not.
 * Only the fallback is implemented, because v0.1.0 is TypeScript-first and
 * tsserver has no type-hierarchy provider (verified in
 * `src/test/integration/lspProbe.test.ts`, not merely assumed). Writing the
 * type-hierarchy branch now would mean shipping a path no test in this repo can
 * execute; it belongs with card 12, where servers that support it get a fixture.
 *
 * ## Failure policy
 *
 * Nothing here rejects because a server was unhelpful. A missing provider, a
 * timeout, an unreadable file — each becomes a smaller model plus a line in
 * `meta.notes`. The port's contract is that a weak server produces a sparse
 * diagram, not an error dialog.
 */

import * as vscode from 'vscode';

import type { HarvestPhase, HarvestScope, Range, UmlEntity, UmlModel, UmlRelationship } from '../ir';
import { createModel, mergeModels } from '../ir';
import type { MappedDocument } from './mapSymbols';
import { withCompletenessAxis } from './mapSymbols';
import { enumerateFiles } from './passes/enumerate';
import { HierarchyPass } from './passes/hierarchy';
import { makeProgressReporter } from './passes/progress';
import { enrichSignatures } from './passes/signatures';
import { StructurePass } from './passes/structure';
import type { CancellationLike, HarvestOptions, SymbolSource } from './ports';
import type { RetryOptions } from './retry';

const DEFAULT_CONCURRENCY = 4;

function isCancelled(cancellation: CancellationLike | undefined): boolean {
  return cancellation?.isCancellationRequested === true;
}

export interface VscodeSymbolSourceOptions {
  /** Override the cold-start retry ladder (tests use a short one). */
  readonly warmupRetry?: RetryOptions;
  /** Override the per-file retry policy used once the server is warm. */
  readonly steadyRetry?: RetryOptions;
  /**
   * Override the backoff before each cold hierarchy re-probe (card 21). Tests
   * that know the server has nothing to say pass `[]` to skip the wait.
   */
  readonly hierarchyReprobeDelaysMs?: readonly number[];
}

export class VscodeSymbolSource implements SymbolSource {
  private readonly structure: StructurePass;
  private readonly hierarchy: HierarchyPass;

  constructor(options: VscodeSymbolSourceOptions = {}) {
    this.structure = new StructurePass({
      ...(options.warmupRetry === undefined ? {} : { warmupRetry: options.warmupRetry }),
      ...(options.steadyRetry === undefined ? {} : { steadyRetry: options.steadyRetry }),
    });
    this.hierarchy = new HierarchyPass({
      ...(options.steadyRetry === undefined ? {} : { steadyRetry: options.steadyRetry }),
      ...(options.hierarchyReprobeDelaysMs === undefined
        ? {}
        : { reprobeDelaysMs: options.hierarchyReprobeDelaysMs }),
    });
  }

  async harvestDocument(uri: string, options: HarvestOptions = {}): Promise<UmlModel> {
    return this.harvest([vscode.Uri.parse(uri)], { kind: 'file', uri }, options, []);
  }

  async harvestScope(scope: HarvestScope, options: HarvestOptions = {}): Promise<UmlModel> {
    if (scope.kind === 'file') {
      if (scope.uri === undefined) {
        return emptyModel(scope, ['A file-scoped harvest was requested without a file URI.']);
      }
      return this.harvestDocument(scope.uri, options);
    }

    const enumerated = await enumerateFiles(scope, options);
    const notes = [...enumerated.notes];
    if (enumerated.files.length === 0) {
      notes.push('No files matched the harvest scope.');
    }
    return this.harvest(enumerated.files, scope, options, notes);
  }

  private async harvest(
    files: readonly vscode.Uri[],
    scope: HarvestScope,
    options: HarvestOptions,
    notes: string[],
  ): Promise<UmlModel> {
    const concurrency = options.maxConcurrency ?? DEFAULT_CONCURRENCY;
    const progress = makeProgressReporter(options.onProgress, files.length);

    const structural = await this.structure.run(files, options, concurrency, progress);
    notes.push(...structural.notes);

    const { entities: mappedEntities, anchors, declarationRanges, memberAnchors } =
      foldDocuments(structural.documents);

    const signatures = await enrichSignatures(
      mappedEntities,
      memberAnchors,
      options,
      concurrency,
      progress,
    );
    notes.push(...signatures.notes);

    if (isCancelled(options.cancellation)) {
      notes.push('Harvest cancelled before hierarchy edges were resolved.');
      return assemble(signatures.entities, [], scope, ['structure'], notes, false);
    }

    const hierarchy = await this.hierarchy.run(
      signatures.entities,
      anchors,
      declarationRanges,
      options,
      concurrency,
      progress,
    );
    notes.push(...hierarchy.notes);

    return assemble(
      signatures.entities,
      hierarchy.relationships,
      scope,
      ['structure'],
      notes,
      true,
    );
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

interface FoldedDocuments {
  readonly entities: readonly UmlEntity[];
  readonly anchors: ReadonlyMap<string, Range>;
  readonly declarationRanges: ReadonlyMap<string, readonly Range[]>;
  readonly memberAnchors: ReadonlyMap<string, readonly Range[]>;
}

/**
 * Flatten per-document mappings into the three scope-wide lookups the later
 * passes need. Ids are unique per `uri#qualifiedName`, so a plain overwrite is
 * a merge.
 */
function foldDocuments(documents: readonly MappedDocument[]): FoldedDocuments {
  const anchors = new Map<string, Range>();
  const declarationRanges = new Map<string, readonly Range[]>();
  const memberAnchors = new Map<string, readonly Range[]>();

  for (const document of documents) {
    for (const [id, identifier] of document.anchors) {
      anchors.set(id, identifier);
    }
    for (const [id, identifiers] of document.declarationRanges) {
      declarationRanges.set(id, identifiers);
    }
    for (const [id, identifiers] of document.memberAnchors) {
      memberAnchors.set(id, identifiers);
    }
  }

  return {
    entities: documents.flatMap((document) => [...document.entities]),
    anchors,
    declarationRanges,
    memberAnchors,
  };
}

function emptyModel(scope: HarvestScope, notes: readonly string[]): UmlModel {
  return createModel({ meta: { scope, phases: ['structure'], notes } });
}

function assemble(
  entities: readonly UmlEntity[],
  relationships: readonly UmlRelationship[],
  scope: HarvestScope,
  phases: readonly HarvestPhase[],
  notes: readonly string[],
  hierarchyAttempted: boolean,
): UmlModel {
  // mergeModels dedupes entities that two passes reported (and, once phases 2
  // and 3 exist, folds their contributions in) — cheaper to route through it
  // than to re-implement deduplication here.
  const model = mergeModels(
    createModel({ entities, relationships, meta: { scope, phases, notes } }),
  );

  // 'partial', never 'full': the fallback path finds every subtype whose
  // supertype was in scope and silently misses every supertype that was not.
  return hierarchyAttempted ? withCompletenessAxis(model, 'inheritance', 'partial') : model;
}
