/**
 * The driven adapter behind {@link SymbolSource}: answers "what does this code
 * look like?" by asking whatever language server VS Code already has running.
 *
 * It is deliberately thin. Every decision about *shape* lives in the pure
 * `mapSymbols.ts`; every decision about *timing* lives in the pure `retry.ts`;
 * every provider call goes through `providerCommands.ts`. What is left here is
 * orchestration: which files, in what order, how many at once, and what to do
 * when the server says nothing.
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
 * ## What the fallback can and cannot see
 *
 * `executeImplementationProvider`, aimed at a type's name, answers with that
 * type's **subtypes** (card-01 finding). Edges therefore appear only when the
 * *supertype* is inside the harvest scope. Harvest `media.ts` and you see
 * `Book ──▷ MediaItem`; harvest `emailNotifier.ts` alone and you see
 * `EmailNotifier` with no edge at all, because nothing asked `Notifier`. This
 * is why every entity touched by this pass is marked `inheritance: 'partial'`
 * and never `'full'`.
 *
 * ## Failure policy
 *
 * Nothing here rejects because a server was unhelpful. A missing provider, a
 * timeout, an unreadable file — each becomes a smaller model plus a line in
 * `meta.notes`. The port's contract is that a weak server produces a sparse
 * diagram, not an error dialog.
 */

import * as vscode from 'vscode';

import type {
  HarvestPhase,
  HarvestScope,
  Position,
  Range,
  UmlEntity,
  UmlModel,
  UmlRelationship,
} from '../ir';
import { createModel, mergeModels } from '../ir';
import type { PlainHover } from './hoverSignature';
import { cleanHoverSignature, hoverMarkdown } from './hoverSignature';
import type { MappedDocument, PlainDocumentSymbol, PlainLocation } from './mapSymbols';
import {
  mapDocument,
  relationshipsFromImplementations,
  withCompletenessAxis,
  withMemberDetails,
} from './mapSymbols';
import type { CancellationLike, HarvestOptions, HarvestProgress, SymbolSource } from './ports';
import { PROVIDER_COMMANDS, executeProvider, executeProviderList } from './providerCommands';
import type { RetryOptions } from './retry';
import { mapWithConcurrency } from './retry';

/**
 * The cold-start ladder — roughly 7s of patience, paid at most once per source
 * instance and only when a whole scope came back empty. Card 01 measured the
 * first `documentSymbol` of a session failing and the second succeeding ~400ms
 * later; the longer tail is headroom for jdtls/Roslyn, which start far slower.
 */
const WARMUP_RETRY: RetryOptions = {
  attempts: 6,
  initialDelayMs: 300,
  maxDelayMs: 2_500,
  timeoutMs: 20_000,
};

/**
 * Once the server has answered anything at all, an empty reply almost always
 * means the file genuinely has no symbols — a re-export barrel, a config file,
 * a README. Retrying those is how card 01's first attempt spent 26 seconds on
 * one empty file. Two attempts is the compromise.
 */
const STEADY_RETRY: RetryOptions = {
  attempts: 2,
  initialDelayMs: 250,
  timeoutMs: 10_000,
};

/**
 * The signature pass runs *after* the structural pass, so the server has
 * already proven it answers. A hover that is still empty on the second ask is a
 * member the server has nothing to say about, not a cold start — so the budget
 * is short, and it is per member: one slow hover must not hold up 500 others.
 */
const SIGNATURE_RETRY: RetryOptions = {
  attempts: 2,
  initialDelayMs: 150,
  timeoutMs: 5_000,
};

const DEFAULT_CONCURRENCY = 4;
const DEFAULT_MAX_FILES = 500;
/**
 * Hover requests one harvest will spend. Roughly ten members per file at the
 * 500-file cap would be 5 000 round trips; 500 is about 2 s against a warm
 * tsserver and covers every fixture in `corpus/` many times over. Past it the
 * remaining members keep their bare names and `meta.notes` says so — the same
 * "truncate loudly" policy as `maxFiles`.
 */
const DEFAULT_MAX_SIGNATURE_LOOKUPS = 500;
const DEFAULT_INCLUDE = '**/*';
const DEFAULT_EXCLUDE =
  '**/{node_modules,.git,dist,out,build,target,bin,obj,vendor,.venv,venv,__pycache__,.next,coverage}/**';

/** Types that can have subtypes. Asking an enum for its implementors is wasted. */
const HIERARCHY_QUERYABLE: ReadonlySet<UmlEntity['kind']> = new Set([
  'class',
  'interface',
  'struct',
  'trait',
]);

function isCancelled(cancellation: CancellationLike | undefined): boolean {
  return cancellation?.isCancellationRequested === true;
}

/** Normalise the `Location | LocationLink` union the providers return. */
function toPlainLocation(result: vscode.Location | vscode.LocationLink): PlainLocation {
  if ('targetUri' in result) {
    const range = result.targetSelectionRange ?? result.targetRange;
    return { uri: result.targetUri.toString(), position: toPosition(range.start) };
  }
  return { uri: result.uri.toString(), position: toPosition(result.range.start) };
}

function toPosition(position: vscode.Position): Position {
  return { line: position.line, character: position.character };
}

export interface VscodeSymbolSourceOptions {
  /** Override the cold-start retry ladder (tests use a short one). */
  readonly warmupRetry?: RetryOptions;
  /** Override the per-file retry policy used once the server is warm. */
  readonly steadyRetry?: RetryOptions;
}

export class VscodeSymbolSource implements SymbolSource {
  private warm = false;

  constructor(private readonly options: VscodeSymbolSourceOptions = {}) {}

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

    const notes: string[] = [];
    const files = await this.enumerate(scope, options, notes);
    if (files.length === 0) {
      notes.push('No files matched the harvest scope.');
    }
    return this.harvest(files, scope, options, notes);
  }

  // -------------------------------------------------------------------------
  // File enumeration
  // -------------------------------------------------------------------------

  private async enumerate(
    scope: HarvestScope,
    options: HarvestOptions,
    notes: string[],
  ): Promise<vscode.Uri[]> {
    const include = options.include ?? DEFAULT_INCLUDE;
    const exclude = options.exclude ?? DEFAULT_EXCLUDE;
    const maxFiles = options.maxFiles ?? DEFAULT_MAX_FILES;

    const pattern =
      scope.kind === 'folder' && scope.uri !== undefined
        ? new vscode.RelativePattern(vscode.Uri.parse(scope.uri), include)
        : include;

    // Ask for one more than the cap so truncation is detectable rather than
    // silent — a diagram missing half a workspace must say so.
    const found = await vscode.workspace.findFiles(pattern, exclude, maxFiles + 1);
    if (found.length > maxFiles) {
      notes.push(
        `Harvest truncated at ${maxFiles} files; narrow the scope or raise maxFiles for a complete diagram.`,
      );
      return found.slice(0, maxFiles);
    }
    return found;
  }

  // -------------------------------------------------------------------------
  // The harvest itself
  // -------------------------------------------------------------------------

  private async harvest(
    files: readonly vscode.Uri[],
    scope: HarvestScope,
    options: HarvestOptions,
    notes: string[],
  ): Promise<UmlModel> {
    const concurrency = options.maxConcurrency ?? DEFAULT_CONCURRENCY;
    const progress = makeProgressReporter(options.onProgress, files.length);

    const readAll = (): Promise<(MappedDocument | undefined)[]> =>
      mapWithConcurrency(files, concurrency, async (uri) => {
        if (isCancelled(options.cancellation)) {
          return undefined;
        }
        const symbols = await this.readSymbols(uri, notes);
        progress.step(basename(uri));
        return symbols === undefined ? undefined : mapDocument(uri.toString(), symbols);
      });

    /*
     * Optimistic first, ladder only if it looks cold.
     *
     * Every file is read with the cheap steady-state policy. Only if the whole
     * scope came back with *nothing* is it worth suspecting a cold server, and
     * only then do we pay the backoff ladder and read again.
     *
     * The alternative — warm up first, always — makes the common case (a warm
     * server) pay for the rare one, and makes the harmless case (a genuinely
     * empty file) pay twice over: card 01 measured 26s on one re-export barrel,
     * and a warm-up-first draft of this method took 36s on the same file.
     */
    let documents = await readAll();
    const firstFile = files[0];
    if (
      firstFile !== undefined &&
      !this.warm &&
      !isCancelled(options.cancellation) &&
      documents.every((document) => document === undefined || document.entities.length === 0)
    ) {
      if (await this.warmUp(firstFile)) {
        documents = await readAll();
      } else {
        notes.push(
          'No symbols were reported for any file in scope. Either these files declare no types, ' +
            'or the language server for them never became ready.',
        );
      }
    }

    const mapped = documents.filter((document): document is MappedDocument => document !== undefined);
    const structural = mapped.flatMap((document) => [...document.entities]);
    const anchors = new Map<string, Range>();
    const memberAnchors = new Map<string, readonly Range[]>();
    for (const document of mapped) {
      for (const [id, identifier] of document.anchors) {
        anchors.set(id, identifier);
      }
      for (const [id, identifiers] of document.memberAnchors) {
        memberAnchors.set(id, identifiers);
      }
    }

    const entities = await this.enrichSignatures(
      structural,
      memberAnchors,
      options,
      concurrency,
      progress,
      notes,
    );

    if (isCancelled(options.cancellation)) {
      notes.push('Harvest cancelled before hierarchy edges were resolved.');
      return assemble(entities, [], scope, ['structure'], notes, false);
    }

    const relationships = await this.resolveHierarchy(
      entities,
      anchors,
      options,
      concurrency,
      progress,
    );

    if (entities.length > 0 && relationships.length === 0) {
      notes.push(
        'No inheritance or implementation edges were found. Either the code has no hierarchy, ' +
          'or every supertype lies outside the harvested scope — this server has no type-hierarchy ' +
          'provider, so edges are discovered by asking supertypes for their implementors.',
      );
    }

    return assemble(entities, relationships, scope, ['structure'], notes, true);
  }

  /**
   * Try to prove the server is alive by asking one file for symbols with the
   * full backoff ladder. Returns whether it answered.
   *
   * There is no "is the server ready" API (vscode#169566), so this is the only
   * evidence available. A file that is legitimately empty can never produce it
   * — hence the caller's note about not being able to tell the two apart.
   */
  private async warmUp(uri: vscode.Uri): Promise<boolean> {
    try {
      await vscode.workspace.openTextDocument(uri);
    } catch {
      return false;
    }
    const outcome = await executeProviderList<PlainDocumentSymbol>(
      PROVIDER_COMMANDS.documentSymbols,
      [uri],
      this.options.warmupRetry ?? WARMUP_RETRY,
    );
    if (!outcome.degraded) {
      this.warm = true;
    }
    return this.warm;
  }

  /**
   * One `executeDocumentSymbolProvider` call on the steady-state policy.
   *
   * Returns `undefined` only when the document could not be opened at all
   * (binary, deleted, unreadable); an empty array is a legitimate answer and is
   * mapped to zero entities without comment.
   */
  private async readSymbols(
    uri: vscode.Uri,
    notes: string[],
  ): Promise<readonly PlainDocumentSymbol[] | undefined> {
    try {
      // Fires didOpen so the server indexes the file. Documents opened this way
      // are not shown and are garbage collected once unreferenced, so we
      // harvest immediately (docs/04-research-lsp-capabilities.md §5).
      await vscode.workspace.openTextDocument(uri);
    } catch {
      notes.push(`Skipped ${basename(uri)}: the file could not be opened as text.`);
      return undefined;
    }

    const outcome = await executeProviderList<PlainDocumentSymbol>(
      PROVIDER_COMMANDS.documentSymbols,
      [uri],
      this.options.steadyRetry ?? STEADY_RETRY,
    );

    if (!outcome.degraded) {
      // The server has proven it is alive; stop paying the cold-start ladder.
      this.warm = true;
    }
    return outcome.value;
  }

  /**
   * The signature pass (decisions/15-hover-display-signatures.md).
   *
   * For every member the *structural* pass left without a `detail`, ask the
   * hover provider at the member's identifier and keep the cleaned signature as
   * display text. Three rules make this safe to run by default:
   *
   *  1. **Never overwrite.** A member that already has a detail — jdtls's
   *     `: Optional<Loan>`, gopls's field types — is skipped before a request is
   *     even queued, so those languages issue no hovers at all and their matrix
   *     rows are untouched.
   *  2. **Never structural.** The result goes only into `UmlMember.detail`,
   *     which docs/07-ir-reference.md defines as display-only. No edge, kind or
   *     completeness level is derived from it, here or anywhere downstream.
   *  3. **Bounded.** `signatures: 'off'` issues nothing;
   *     `maxSignatureLookups` caps the rest and the truncation is confessed in
   *     `meta.notes` rather than left to look like a server that had no answer.
   */
  private async enrichSignatures(
    entities: readonly UmlEntity[],
    memberAnchors: ReadonlyMap<string, readonly Range[]>,
    options: HarvestOptions,
    concurrency: number,
    progress: ProgressReporter,
    notes: string[],
  ): Promise<readonly UmlEntity[]> {
    if ((options.signatures ?? 'on') === 'off' || isCancelled(options.cancellation)) {
      return entities;
    }

    const limit = options.maxSignatureLookups ?? DEFAULT_MAX_SIGNATURE_LOOKUPS;
    const wanted: { entityId: string; index: number; uri: string; at: Range }[] = [];
    let skipped = 0;

    for (const entity of entities) {
      const identifiers = memberAnchors.get(entity.id) ?? [];
      for (const [index, member] of entity.members.entries()) {
        const at = identifiers[index];
        if (at === undefined || (member.detail !== undefined && member.detail !== '')) {
          continue;
        }
        if (wanted.length >= limit) {
          skipped += 1;
          continue;
        }
        wanted.push({ entityId: entity.id, index, uri: entity.location.uri, at });
      }
    }

    if (skipped > 0) {
      notes.push(
        `Signature lookup capped at ${limit} members; ${skipped} more carry names only. ` +
          'Narrow the scope, or turn `lsp-uml.signatures` off to skip the pass entirely.',
      );
    }
    if (wanted.length === 0) {
      return entities;
    }

    progress.retotal(progress.total + wanted.length);

    const found = await mapWithConcurrency(wanted, concurrency, async (request) => {
      if (isCancelled(options.cancellation)) {
        return undefined;
      }
      const outcome = await executeProviderList<PlainHover>(
        PROVIDER_COMMANDS.hover,
        [
          vscode.Uri.parse(request.uri),
          new vscode.Position(request.at.start.line, request.at.start.character),
        ],
        SIGNATURE_RETRY,
      );
      progress.step('signatures');
      return outcome.degraded ? undefined : hoverMarkdown(outcome.value);
    });

    // entityId → member index → hover markdown, so the rewrite below is a pure
    // lookup with no second pass over the request list.
    const byEntity = new Map<string, Map<number, string>>();
    for (const [position, request] of wanted.entries()) {
      const markdown = found[position];
      if (markdown === undefined || markdown === '') {
        continue;
      }
      const forEntity = byEntity.get(request.entityId) ?? new Map<number, string>();
      forEntity.set(request.index, markdown);
      byEntity.set(request.entityId, forEntity);
    }

    /*
     * Note what was *missed*, never what was found.
     *
     * `meta.notes` is the "Partial data — this diagram is not a complete
     * picture" footer (src/render/plantuml/emit.ts:452-457). A line on every
     * diagram saying signatures came from hovers would put a caveat banner on
     * output that has no caveat; the provenance belongs in the docs, and it is
     * in decisions/15 and docs/10. Only the cap above — a real gap — is
     * confessed.
     */
    return entities.map((entity) => {
      const hovers = byEntity.get(entity.id);
      if (hovers === undefined) {
        return entity;
      }
      return withMemberDetails(entity, (member, index) => {
        const markdown = hovers.get(index);
        return markdown === undefined
          ? undefined
          : cleanHoverSignature({ hover: markdown, name: member.name, kind: member.kind });
      });
    });
  }

  /**
   * The inheritance/implementation pass.
   *
   * For every queryable entity, ask the implementation provider at its name and
   * turn each hit that lands inside another harvested entity into an edge.
   */
  private async resolveHierarchy(
    entities: readonly UmlEntity[],
    anchors: ReadonlyMap<string, Range>,
    options: HarvestOptions,
    concurrency: number,
    progress: ProgressReporter,
  ): Promise<readonly UmlRelationship[]> {
    const queryable = entities.filter(
      (entity) => HIERARCHY_QUERYABLE.has(entity.kind) && anchors.has(entity.id),
    );
    progress.retotal(progress.total + queryable.length);

    const perEntity = await mapWithConcurrency(queryable, concurrency, async (entity) => {
      const anchor = anchors.get(entity.id);
      if (isCancelled(options.cancellation) || anchor === undefined) {
        return [];
      }

      const uri = vscode.Uri.parse(entity.location.uri);
      const outcome = await executeProviderList<vscode.Location | vscode.LocationLink>(
        PROVIDER_COMMANDS.implementation,
        [uri, new vscode.Position(anchor.start.line, anchor.start.character)],
        this.options.steadyRetry ?? STEADY_RETRY,
      );
      progress.step(entity.name);

      const hits = await this.canonicalise(outcome.value.map(toPlainLocation), entities);
      return relationshipsFromImplementations(entity, hits, entities, anchors);
    });

    return perEntity.flat();
  }

  /**
   * Second-chance resolution for hits that land outside every harvested entity.
   *
   * A provider may point at a re-export, an alias, or a declaration file rather
   * than the real declaration. `executeDefinitionProvider` at the hit redirects
   * to the definition, which may well be somewhere we have harvested. Hits that
   * already resolve are passed through untouched, so the common case costs
   * nothing. On the TypeScript corpus this never fires — implementation results
   * already point at declaration names — but it is the documented graceful step
   * for servers that behave differently.
   */
  private async canonicalise(
    hits: readonly PlainLocation[],
    entities: readonly UmlEntity[],
  ): Promise<readonly PlainLocation[]> {
    const knownUris = new Set(entities.map((entity) => entity.location.uri));
    const unresolved = hits.filter((hit) => !knownUris.has(hit.uri));
    if (unresolved.length === 0) {
      return hits;
    }

    const redirected = await Promise.all(
      unresolved.map(async (hit) => {
        const results = await executeProvider<(vscode.Location | vscode.LocationLink)[]>(
          PROVIDER_COMMANDS.definition,
          vscode.Uri.parse(hit.uri),
          new vscode.Position(hit.position.line, hit.position.character),
        );
        const first = results?.[0];
        return first === undefined ? hit : toPlainLocation(first);
      }),
    );

    return [...hits.filter((hit) => knownUris.has(hit.uri)), ...redirected];
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function basename(uri: vscode.Uri): string {
  return uri.path.split('/').pop() ?? uri.path;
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

interface ProgressReporter {
  readonly total: number;
  step(label: string): void;
  retotal(total: number): void;
}

function makeProgressReporter(
  onProgress: ((progress: HarvestProgress) => void) | undefined,
  total: number,
): ProgressReporter {
  let completed = 0;
  let currentTotal = total;
  return {
    get total() {
      return currentTotal;
    },
    // `total` is an estimate that sharpens as work is discovered; consumers
    // should treat each event's total as current, not fixed.
    retotal(next: number) {
      currentTotal = Math.max(next, completed);
    },
    step(label: string) {
      completed += 1;
      onProgress?.({ completed, total: Math.max(currentTotal, completed), label });
    },
  };
}
