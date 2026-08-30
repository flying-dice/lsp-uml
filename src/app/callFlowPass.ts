/**
 * The 3D view's **bounded call-flow pass**: choose where to walk from, walk
 * there, and report what the bounds cost
 * (boards/project-backlog/30, decisions/16-3d-system-view.md).
 *
 * ## Why it is not inside the command (card 31, SRP 0.4)
 *
 * `src/app/threeViewCommand.ts`'s `harvestScene` was doing four things inside
 * one `withProgress` callback: building the harvest options, running the symbol
 * harvest, picking the roots, and driving the walk — with the progress
 * arithmetic for two differently-shaped passes threaded between them. Only the
 * first two are "run the user's gesture"; the last two are a *policy*, and it is
 * the policy decision 16 actually fixes. So it lives on its own, where the caps
 * and their justification are the whole file.
 *
 * ## The two bounds, and why they are where they are
 *
 * A class diagram is one `SymbolSource` call. Call flow is not: it is one
 * `prepareCallHierarchy` + `provideOutgoingCalls` round trip *per method*. On a
 * folder of forty classes with fifteen methods each, an uncapped pass is six
 * hundred round trips through a language server that is a single process —
 * which on jdtls is minutes, not seconds.
 *
 * - **{@link ROOT_CAP} roots**, taken in model order — entities as harvested,
 *   their callable members in declaration order. Deterministic, and biased
 *   towards the top of the scope the user actually pointed at.
 * - **{@link CALL_DEPTH}** — "the calls this method makes". Deeper walks would
 *   multiply the cost for edges that mostly duplicate ones another root already
 *   produced, because every callee at depth 2 is itself a method of an entity in
 *   scope and is very likely a root in its own right.
 *
 * Every cap that bites is reported in the {@link CallBudget} and written into
 * the scene's notes, so a sparse picture reads as "the walk stopped here" rather
 * than as "this system makes no calls" — the same rule
 * decisions/08-sequence-call-model.md applies to truncation.
 *
 * Nothing here reaches for a provider command: the `CallGraphSource` port does
 * that (CLAUDE.md boundary 2), and it already carries this repo's retry and
 * concurrency bounds.
 */

import type * as vscode from 'vscode';

import type { CallBudget, CallGraph, CallGraphSource, UmlModel } from '../ir';
import { callableMembers } from '../ir';

/**
 * How many callable members the pass walks. Fifty is the number decision 16
 * fixes: enough to populate a scene from the busiest types in scope, small
 * enough that the pass stays a few seconds on a warm server.
 */
export const ROOT_CAP = 50;

/** Levels of outgoing calls per root. See the header for why this is 1. */
export const CALL_DEPTH = 1;

/** Where one call walk starts. */
export interface Root {
  readonly uri: string;
  readonly line: number;
  readonly character: number;
  /** `Catalog.find` — for the log line when a walk fails. */
  readonly label: string;
}

export interface CallFlowPassDeps {
  readonly calls: CallGraphSource;
  /** The `LSP UML` output channel; owned and disposed by the composition root. */
  readonly log: vscode.OutputChannel;
}

/**
 * The harvested entities' callable members, in model order, truncated at
 * {@link ROOT_CAP}.
 *
 * *Which* members can call something is not this module's knowledge — it is a
 * fact about the IR's `MemberKind` union, and it lives beside it as
 * `callableMembers` (src/ir/memberQueries.ts). What *is* this module's
 * knowledge, and stays: the cap, and that model order is the order to apply it
 * in.
 */
export function selectRoots(model: UmlModel): { walk: Root[]; skipped: number } {
  const all: Root[] = callableMembers(model).map(({ entity, member }) => ({
    uri: member.location.uri,
    line: member.location.range.start.line,
    character: member.location.range.start.character,
    label: `${entity.name}.${member.name}`,
  }));
  return { walk: all.slice(0, ROOT_CAP), skipped: Math.max(0, all.length - ROOT_CAP) };
}

/**
 * Pick the roots and walk them, reporting progress as "n of m".
 *
 * Sequential rather than concurrent on purpose: a language server is one
 * process, the port already fans out inside a single walk
 * (`CallGraphOptions.maxConcurrency`), and stacking fifty independent walks on
 * top of that is how a harvest turns into a hung editor. `crabviz` goes fully
 * sequential for the same reason (src/ir/ports.ts).
 *
 * A root that fails contributes nothing and does not stop the pass: one method
 * the server cannot answer about must not cost the user the whole scene.
 *
 * `onProgress` is given `(done, total)` rather than a percentage: a call walk
 * knows its total up front — the roots it just selected — and "n of m" is the
 * only honest number it has. How that becomes a progress bar is the caller's
 * business, because only the caller knows what else shares the bar.
 */
export async function sampleCallFlows(
  deps: CallFlowPassDeps,
  model: UmlModel,
  token: vscode.CancellationToken,
  onProgress: (done: number, total: number) => void,
): Promise<{ graphs: CallGraph[]; budget: CallBudget }> {
  const roots = selectRoots(model);
  const graphs: CallGraph[] = [];
  let walked = 0;

  for (const root of roots.walk) {
    if (token.isCancellationRequested) {
      break;
    }
    try {
      const outcome = await deps.calls.harvestCallGraph(
        root.uri,
        { line: root.line, character: root.character },
        { maxDepth: CALL_DEPTH, includeExternal: false, cancellation: token },
      );
      if (outcome.status === 'ok') {
        graphs.push(outcome.graph);
      }
    } catch (error) {
      deps.log.appendLine(
        `[warn] 3d view: call walk from ${root.label} failed: ${describeError(error)}`,
      );
    }
    walked += 1;
    onProgress(walked, roots.walk.length);
  }

  return {
    graphs,
    budget: { rootsWalked: walked, depth: CALL_DEPTH, rootsSkipped: roots.skipped },
  };
}

/** The budget of a pass that never ran — a cancelled harvest, say. */
export function emptyCallBudget(): CallBudget {
  return { rootsWalked: 0, depth: CALL_DEPTH, rootsSkipped: 0 };
}

function describeError(error: unknown): string {
  if (error instanceof Error) {
    return error.stack ?? `${error.name}: ${error.message}`;
  }
  return String(error);
}
