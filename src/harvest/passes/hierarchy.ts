/**
 * Pass 5 — inheritance and implementation edges, plus the readiness question
 * that decides what an empty answer *means* (card 21).
 *
 * ## What the fallback can and cannot see
 *
 * `executeImplementationProvider`, aimed at a type's name, answers with that
 * type's **subtypes** (card-01 finding). Edges therefore appear only when the
 * *supertype* is inside the harvest scope. Harvest `media.ts` and you see
 * `Book ──▷ MediaItem`; harvest `emailNotifier.ts` alone and you see
 * `EmailNotifier` with no edge at all, because nothing asked `Notifier`. This is
 * why every entity touched by this pass is marked `inheritance: 'partial'` and
 * never `'full'`.
 *
 * Not every server agrees with that direction — gopls answers both ways — which
 * is why the pass ends in `dedupeReversedHierarchy` (card 24).
 *
 * ## Empty is not the same as silent
 *
 * A server that answers `[]` for every type may have no hierarchy to report, or
 * may not be up yet. `../readiness.ts` holds the policy; this module executes
 * it: when nothing at all answered, wait and sample a few types again, and only
 * re-run the whole pass if something starts talking. The budget is a few
 * seconds and it is never open-ended.
 */

import * as vscode from 'vscode';

import type { Range, UmlEntity, UmlRelationship } from '../../ir';
import type { PlainLocation } from '../mapSymbols';
import { dedupeReversedHierarchy, relationshipsFromImplementations } from '../mapSymbols';
import type { CancellationLike, HarvestOptions } from '../../ir/ports';
import { PROVIDER_COMMANDS, executeProvider, executeProviderList } from '../providerCommands';
import type { HierarchyObservation } from '../readiness';
import { HIERARCHY_REPROBE_SAMPLE, hierarchyNote, reprobeUntilAnswered } from '../readiness';
import type { RetryOptions } from '../retry';
import { mapWithConcurrency } from '../retry';
import type { ProgressReporter } from './progress';
import { STEADY_RETRY } from './structure';

/** Types that can have subtypes. Asking an enum for its implementors is wasted. */
const HIERARCHY_QUERYABLE: ReadonlySet<UmlEntity['kind']> = new Set([
  'class',
  'interface',
  'struct',
  'trait',
]);

export interface HierarchyPassOptions {
  readonly steadyRetry?: RetryOptions;
  /** Backoff before each cold re-probe round. Tests shorten it; see readiness.ts. */
  readonly reprobeDelaysMs?: readonly number[];
  /** Injectable so a test does not actually sleep. */
  readonly sleep?: (ms: number) => Promise<void>;
}

export interface HierarchyResult {
  readonly relationships: readonly UmlRelationship[];
  readonly notes: readonly string[];
  /** What the pass learnt about the server — surfaced for tests and diagnostics. */
  readonly observation: HierarchyObservation;
}

function isCancelled(cancellation: CancellationLike | undefined): boolean {
  return cancellation?.isCancellationRequested === true;
}

/** Normalise the `Location | LocationLink` union the providers return. */
function toPlainLocation(result: vscode.Location | vscode.LocationLink): PlainLocation {
  if ('targetUri' in result) {
    const range = result.targetSelectionRange ?? result.targetRange;
    return {
      uri: result.targetUri.toString(),
      position: { line: range.start.line, character: range.start.character },
    };
  }
  return {
    uri: result.uri.toString(),
    position: { line: result.range.start.line, character: result.range.start.character },
  };
}

export class HierarchyPass {
  constructor(private readonly options: HierarchyPassOptions = {}) {}

  async run(
    entities: readonly UmlEntity[],
    anchors: ReadonlyMap<string, Range>,
    declarationRanges: ReadonlyMap<string, readonly Range[]>,
    options: HarvestOptions,
    concurrency: number,
    progress: ProgressReporter,
  ): Promise<HierarchyResult> {
    const queryable = entities.filter(
      (entity) => HIERARCHY_QUERYABLE.has(entity.kind) && anchors.has(entity.id),
    );
    progress.retotal(progress.total + queryable.length);

    const sweep = (subject: readonly UmlEntity[]): Promise<Omit<HierarchyResult, 'notes'>> =>
      this.sweep(subject, entities, anchors, declarationRanges, options, concurrency, progress);

    /*
     * Card 21. When nothing answered — which on a server that is really two
     * servers (jdtls in Hybrid mode) means "the syntax half replied and the
     * indexing half has not started" — wait and sample a few types again. Only
     * if one of them talks is a second full sweep worth its requests. The loop
     * itself is `readiness.ts`, because it is policy and it has to be testable
     * without a server.
     */
    const result = await reprobeUntilAnswered(
      await sweep(queryable),
      async () => (await sweep(queryable.slice(0, HIERARCHY_REPROBE_SAMPLE))).observation.answered,
      async () => sweep(queryable),
      {
        ...(this.options.reprobeDelaysMs === undefined
          ? {}
          : { delays: this.options.reprobeDelaysMs }),
        ...(this.options.sleep === undefined ? {} : { sleep: this.options.sleep }),
        isCancelled: () => isCancelled(options.cancellation),
      },
    );

    const note = hierarchyNote(result.observation);
    return { ...result, notes: note === undefined ? [] : [note] };
  }

  /** One full round of "ask each queryable type for its implementors". */
  private async sweep(
    queryable: readonly UmlEntity[],
    entities: readonly UmlEntity[],
    anchors: ReadonlyMap<string, Range>,
    declarationRanges: ReadonlyMap<string, readonly Range[]>,
    options: HarvestOptions,
    concurrency: number,
    progress: ProgressReporter,
  ): Promise<Omit<HierarchyResult, 'notes'>> {
    const perEntity = await mapWithConcurrency(queryable, concurrency, async (entity) => {
      const anchor = anchors.get(entity.id);
      if (isCancelled(options.cancellation) || anchor === undefined) {
        return { edges: [] as readonly UmlRelationship[], answered: false };
      }

      const uri = vscode.Uri.parse(entity.location.uri);
      const outcome = await executeProviderList<vscode.Location | vscode.LocationLink>(
        PROVIDER_COMMANDS.implementation,
        [uri, new vscode.Position(anchor.start.line, anchor.start.character)],
        this.options.steadyRetry ?? STEADY_RETRY,
      );
      progress.step(entity.name);

      const hits = await this.canonicalise(outcome.value.map(toPlainLocation), entities);
      return {
        edges: relationshipsFromImplementations(entity, hits, entities, declarationRanges),
        // A *non-empty* answer is the readiness proof (readiness.ts). Note it
        // before the hits are filtered: a self-hit tsserver throws away still
        // proves the provider is registered and indexed.
        answered: outcome.value.length > 0,
      };
    });

    // gopls answers the implementation question in both directions, so mirrored
    // pairs must be reconciled across the whole sweep — the twin of an edge is
    // produced while resolving a *different* entity (card 24).
    const relationships = dedupeReversedHierarchy(
      perEntity.flatMap((each) => [...each.edges]),
      entities,
    );

    return {
      relationships,
      observation: {
        queried: queryable.length,
        answered: perEntity.some((each) => each.answered),
        edges: relationships.length,
      },
    };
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
