/**
 * The boundary pass — "who, outside this folder, calls into it?"
 * (decisions/17-derived-use-case-view.md).
 *
 * A sibling of `passes/hierarchy.ts` and `passes/signatures.ts`: it takes a list
 * of things to ask about, issues bounded provider calls, and hands back plain
 * data plus the notes explaining whatever it could not do. Every decision about
 * *shape* is in the pure `../mapUseCases.ts`; every decision about *timing* in
 * the pure `../retry.ts`; every provider call goes through
 * `../providerCommands.ts`.
 *
 * ## Two round trips per candidate, and why not one
 *
 * `vscode.executeReferenceProvider` would answer in one. It was measured
 * (`src/test/integration/references.test.ts`) and rejected: its answers include
 * imports, re-exports, type annotations and, for an interface method, the
 * `implements` declaration in another file. None of those is a *call*, and a
 * use-case diagram built on them claims `src/services` uses `Member` on the
 * strength of a type annotation. `prepareCallHierarchy` + `provideIncomingCalls`
 * costs one extra round trip and answers the question actually being asked —
 * with the calling function's own name and its call-site ranges, which is where
 * an edge's count comes from.
 *
 * ## Where it stops, and how it says so
 *
 * | Condition | What happens |
 * | --- | --- |
 * | lookup budget reached | stop; the caps say how many of how many were scanned |
 * | cancelled | stop; a note says the scan is incomplete |
 * | `prepareCallHierarchy` answers nothing | counted, so "no server support" is distinguishable from "no callers" |
 * | a caller inside the boundary | kept in the raw data, dropped by the mapping — it is not a use of the boundary |
 *
 * Nothing here throws for an unhelpful server. `executeCommand` takes no
 * cancellation token (docs/04-research-lsp-capabilities.md §5), so a run in
 * flight is abandoned rather than aborted, and the budget is checked between
 * candidates.
 */

import * as vscode from 'vscode';

import type { CancellationLike } from '../../ir/ports';
import type { CandidateCallers, PlainCaller, UseCaseCandidate } from '../mapUseCases';
import { PROVIDER_COMMANDS, executeProviderList } from '../providerCommands';
import type { RetryOptions } from '../retry';
import { mapWithConcurrency } from '../retry';
import type { ProgressReporter } from './progress';

/**
 * `prepareCallHierarchy` may hit a server that is still indexing, so it gets a
 * short ladder — the same shape `vscodeCallGraphSource.ts` uses, and for the
 * same reason: a user watching a folder wants an answer or an explanation, not
 * twenty seconds of patience.
 */
export const BOUNDARY_PREPARE_RETRY: RetryOptions = {
  attempts: 3,
  initialDelayMs: 250,
  maxDelayMs: 1_500,
  timeoutMs: 15_000,
};

/**
 * Incoming calls get **one** attempt. An empty answer is the normal, expected
 * reply for a method nothing calls — most of a folder's members, in fact — so
 * retrying it would spend the whole backoff ladder proving something true (card
 * 01's 26-second lesson). The single attempt still carries a timeout, which is
 * the part that matters.
 */
export const BOUNDARY_CALLERS_RETRY: RetryOptions = { attempts: 1, timeoutMs: 10_000 };

/** Decision 17's budget: symbols asked about, not provider round trips. */
export const DEFAULT_MAX_CALLER_LOOKUPS = 200;

export interface BoundaryPassOptions {
  readonly prepareRetry?: RetryOptions;
  readonly callersRetry?: RetryOptions;
}

export interface BoundaryResult {
  /** One entry per candidate actually asked about, in candidate order. */
  readonly results: readonly CandidateCallers[];
  /**
   * How many of those the server produced no call-hierarchy item for.
   *
   * The number that separates "your server cannot answer this" from "nothing
   * calls these": equal to `results.length` means the former, and the adapter
   * turns it into `status: 'unsupported'` rather than an empty diagram.
   */
  readonly unprepared: number;
  readonly notes: readonly string[];
}

function isCancelled(cancellation: CancellationLike | undefined): boolean {
  return cancellation?.isCancellationRequested === true;
}

export interface BoundaryRunOptions {
  readonly cancellation?: CancellationLike;
  readonly maxCallerLookups?: number;
}

export class BoundaryPass {
  constructor(private readonly options: BoundaryPassOptions = {}) {}

  /**
   * Ask each candidate who calls it, up to the budget.
   *
   * Requests are issued with bounded concurrency and applied in **input order**,
   * so the model is byte-identical run to run despite the concurrency —
   * `mapWithConcurrency` preserves order, which is the property the whole
   * reproducibility claim rests on.
   */
  async run(
    candidates: readonly UseCaseCandidate[],
    options: BoundaryRunOptions,
    concurrency: number,
    progress: ProgressReporter,
  ): Promise<BoundaryResult> {
    const budget = options.maxCallerLookups ?? DEFAULT_MAX_CALLER_LOOKUPS;
    const notes: string[] = [];

    const asked = candidates.slice(0, Math.max(0, budget));
    if (asked.length < candidates.length) {
      // The number goes in `caps` and the caveat is generated from it
      // (mapUseCases.capNotes); this note is about *why* there is a cap at all.
      notes.push(
        `Boundary scan capped at ${budget} callables. Narrow the folder for a complete picture.`,
      );
    }
    progress.retotal(progress.total + asked.length);

    let unprepared = 0;
    let cancelled = false;

    const results = await mapWithConcurrency(asked, concurrency, async (candidate) => {
      if (isCancelled(options.cancellation)) {
        cancelled = true;
        return undefined;
      }
      const callers = await this.callersOf(candidate);
      progress.step(candidate.name);
      if (callers === undefined) {
        unprepared += 1;
        return { candidate, callers: [] };
      }
      return { candidate, callers };
    });

    if (cancelled) {
      notes.push('The boundary scan was cancelled; this view is incomplete.');
    }

    return {
      results: results.filter((entry): entry is CandidateCallers => entry !== undefined),
      unprepared,
      notes,
    };
  }

  /**
   * The two provider calls for one candidate.
   *
   * Returns `undefined` — distinct from `[]` — when the server produced no
   * call-hierarchy item at all. The caller counts those, because "the server
   * cannot answer this question" and "nothing calls this method" are different
   * facts that must not be reported with the same empty diagram
   * (features/graceful-degradation.feature).
   *
   * The provider's **own** `CallHierarchyItem` is passed to
   * `provideIncomingCalls`, never a reconstructed one: VS Code resolves the
   * argument through its call-hierarchy session, and a structurally identical
   * copy type-checks and returns zero calls for everything. That trap is
   * documented at length in `../vscodeCallGraphSource.ts`; this is the same trap.
   */
  private async callersOf(
    candidate: UseCaseCandidate,
  ): Promise<readonly PlainCaller[] | undefined> {
    const uri = vscode.Uri.parse(candidate.location.uri);
    try {
      await vscode.workspace.openTextDocument(uri);
    } catch {
      return undefined;
    }

    const at = new vscode.Position(candidate.anchor.start.line, candidate.anchor.start.character);
    const prepared = await executeProviderList<vscode.CallHierarchyItem>(
      PROVIDER_COMMANDS.prepareCallHierarchy,
      [uri, at],
      this.options.prepareRetry ?? BOUNDARY_PREPARE_RETRY,
    );
    const item = prepared.value[0];
    if (item === undefined) {
      return undefined;
    }

    const incoming = await executeProviderList<vscode.CallHierarchyIncomingCall>(
      PROVIDER_COMMANDS.incomingCalls,
      [item],
      this.options.callersRetry ?? BOUNDARY_CALLERS_RETRY,
    );

    return incoming.value.map((call) => ({
      name: call.from.name,
      uri: call.from.uri.toString(),
      line: call.from.selectionRange.start.line,
      // A server that reports a caller with no ranges still reported a caller;
      // the mapping floors this at 1 rather than drawing an edge labelled zero.
      callSiteCount: call.fromRanges.length,
    }));
  }
}
