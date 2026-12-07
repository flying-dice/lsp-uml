/**
 * A sequence diagram delivered to the interactive canvas
 * (boards/project-backlog/28, decisions/14-canvas-sequence-layout.md).
 *
 * The twin of `./sequenceDiagramCommand.ts`: the same walk, from the same
 * cursor, handed to the other panel. {@link createSequenceHarvest} is the
 * shared step — resolving the editor, walking, and answering every failure mode
 * in one voice — and only the last step differs. This module owns that last
 * step and the two things that come with it: the canvas's session, and the
 * user's exploration *inside* the diagram.
 *
 * ## Why it is a separate module from the preview path (card 31, SRP 0.6)
 *
 * Until card 31 both delivery paths were methods on one factory, together with
 * this file's expansion-replay logic. Three jobs, one closure — and the canvas
 * half was independently claiming the canvas panel and the `canvas` session id
 * while `./canvasCommand.ts` did the same, which is the co-ownership bug
 * ./canvasHost.ts exists to make impossible.
 *
 * With the panel and the session behind a host, the split falls out: the two
 * deliveries share a harvest and share nothing else, so they are two modules
 * that both use `./sequenceHarvest.ts`. The class canvas and this one are now
 * *peers* — both clients of one host — instead of two commands quietly
 * overwriting each other's idea of what is on screen.
 *
 * ## Expanding a truncated call
 *
 * {@link SequenceCanvasCommand.expandCall} is the host end of the canvas's
 * `expandCall` message (features/generate-sequence-diagram.feature, "Expanding
 * depth from within the diagram"). It is here, not in `src/canvas/`, for the
 * boundary reason `canvasCommand`'s `expand` records: the `CallGraphSource`
 * port is this use case's dependency and a webview panel must not harvest. The
 * panel forwards the id and the location, this re-walks from that callable, and
 * `mergeCallGraphs` (src/ir/callGraph.ts) folds the answer into the graph on
 * screen without disturbing the lifelines already there.
 */

import * as vscode from 'vscode';

import type { CallGraph, CallGraphSource, Position, SourceLocation } from '../ir';
import { contributingUrisOfGraph, mergeCallGraphs } from '../ir';
import type { CanvasHost } from './canvasHost';
import type { DiagramSession, RefreshOutcome, RefreshRequest } from './diagramSession';
import { refreshOnSaveEnabled } from './liveUpdate';
import type { SequenceHarvest } from './sequenceHarvest';
import { describeError, readOptions, sequenceTitle } from './sequenceHarvest';

export interface SequenceCanvasDeps {
  readonly calls: CallGraphSource;
  /** The shared resolve-and-walk step (./sequenceHarvest.ts). */
  readonly harvest: SequenceHarvest;
  /**
   * The canvas, its single session, and the memory of what has been expanded on
   * it (./canvasHost.ts). A peer of `./canvasCommand.ts`, not its rival.
   */
  readonly canvas: CanvasHost;
  /** The `LSP UML` output channel; owned and disposed by the composition root. */
  readonly log: vscode.OutputChannel;
}

export interface SequenceCanvasCommand {
  /**
   * What `lsp-uml.generateSequenceDiagram` runs when `lsp-uml.defaultRenderer`
   * is `canvas` (features/render-targets.feature, card 28).
   *
   * Never rejects: every failure mode ends in a message the user can act on.
   */
  run(resource?: vscode.Uri): Promise<void>;
  /**
   * Follow a call the walk stopped at and merge what it finds into the sequence
   * diagram on the canvas — the handler for the webview's `expandCall`.
   *
   * A no-op when no sequence diagram is on the canvas. Never rejects: a weak
   * language server is a sparser answer, not a failure.
   */
  expandCall(callNodeId: string, location: SourceLocation): Promise<void>;
}

export function createSequenceCanvasCommand(deps: SequenceCanvasDeps): SequenceCanvasCommand {
  const pendingUpdates = new WeakMap<DiagramSession, Promise<void>>();

  /** A refresh and an expansion both replace the graph, so apply them in order. */
  function enqueueUpdate<T>(session: DiagramSession, update: () => Promise<T>): Promise<T> {
    const result = (pendingUpdates.get(session) ?? Promise.resolve()).then(update);
    pendingUpdates.set(session, result.then(() => undefined, () => undefined));
    return result;
  }

  async function run(resource?: vscode.Uri): Promise<void> {
    const harvested = await deps.harvest.resolveAndHarvest(resource);
    if (harvested === undefined) {
      return;
    }

    const { callable, graph, uri, position } = harvested;
    const title = callable.qualifiedName;

    // `present` resets the host's expansion memory: a new root is a new
    // diagram, and replaying the previous diagram's expansions into it would
    // graft branches the user never asked for.
    deps.canvas.present(
      { kind: 'sequence', title, graph, sourceUri: uri },
      {
        kind: 'sequence',
        title: sequenceTitle(title),
        contributingUris: contributingUrisOfGraph(graph),
        // No `scope`: a call walk has no directory it owns, so only the files
        // it actually reached count as contributors.
        refreshOnSave: refreshOnSaveEnabled,
        regenerate: (request) => {
          const session = deps.canvas.session;
          return session === undefined
            ? Promise.resolve({ status: 'cancelled' })
            : enqueueUpdate(session, () => regenerateFor(uri, position, request));
        },
        log: (line) => {
          deps.log.appendLine(line);
        },
      },
    );
    deps.harvest.reportCaveats(title, graph);
  }

  /**
   * Walk from one truncated callee and merge the answer in.
   *
   * The depth is the user's current `lsp-uml.sequence.maxDepth`, measured
   * *from the callable being expanded* — so "expand" means the same amount of
   * new detail wherever it is clicked, and clicking again goes deeper still.
   */
  async function expandCall(callNodeId: string, location: SourceLocation): Promise<void> {
    const session = deps.canvas.session;
    if (session?.kind !== 'sequence') {
      return;
    }
    await enqueueUpdate(session, () => expandFor(session, callNodeId, location));
  }

  async function expandFor(
    session: DiagramSession,
    callNodeId: string,
    location: SourceLocation,
  ): Promise<void> {
    if (session.disposed) {
      return;
    }

    let outcome: Awaited<ReturnType<CallGraphSource['harvestCallGraph']>>;
    try {
      outcome = await deps.calls.harvestCallGraph(
        location.uri,
        location.range.start,
        readOptions(),
      );
    } catch (error) {
      deps.log.appendLine(`[error] sequence expand ${callNodeId}: ${describeError(error)}`);
      return;
    }

    // A fresh diagram or closed panel may have replaced this session during the walk.
    const opened = deps.canvas.callGraph;
    if (session.disposed || opened === undefined) {
      return;
    }

    if (outcome.status !== 'ok') {
      // Not a failure worth a dialog: the callable moved, or this server has no
      // call hierarchy for it. The diagram on screen is still true.
      deps.log.appendLine(`[sequence] expand ${callNodeId}: nothing to add (${outcome.status})`);
      vscode.window.setStatusBarMessage(
        '$(info) LSP UML: nothing further to expand for that call',
        5_000,
      );
      return;
    }

    const merged = mergeCallGraphs(opened.graph, outcome.graph);
    deps.log.appendLine(
      `[${merged.meta.generatedAt}] sequence expand ${outcome.callable.qualifiedName}: ` +
        `+${merged.calls.length - opened.graph.calls.length} messages, ` +
        `+${merged.participants.length - opened.graph.participants.length} participants`,
    );

    // Remembered so the next refresh replays it (CanvasHost.memory).
    deps.canvas.memory.rememberCall({ callNodeId, location });
    deps.canvas.update({ ...opened, graph: merged });
  }

  /**
   * A refresh is the same walk as the original run, plus every expansion the
   * user has performed since, replayed in order — the mirror of the class
   * canvas's `expandedUris` loop (src/app/canvasCommand.ts).
   *
   * An expansion whose callable has since moved simply contributes nothing:
   * `CallNodeId` carries a position, so an edit above it changes its identity
   * and the merge adds a subtree the diagram then shows as a separate branch.
   * That is a visible degradation rather than a silent wrong answer, and the
   * next re-run from the cursor puts it right.
   */
  async function regenerateFor(
    uri: string,
    position: Position,
    request: RefreshRequest,
  ): Promise<RefreshOutcome> {
    if (request.cancellation.isCancellationRequested) {
      return { status: 'cancelled' };
    }

    const options = { ...readOptions(), cancellation: request.cancellation };

    let outcome: Awaited<ReturnType<CallGraphSource['harvestCallGraph']>>;
    try {
      outcome = await deps.calls.harvestCallGraph(uri, position, options);
    } catch (error) {
      deps.log.appendLine(`[error] refresh sequence canvas: ${describeError(error)}`);
      return { status: 'failed', detail: 'could not re-walk the call graph' };
    }

    if (request.cancellation.isCancellationRequested) {
      return { status: 'cancelled' };
    }
    if (outcome.status === 'no-callable') {
      return { status: 'empty', detail: 'no callable at the position this diagram came from' };
    }
    if (outcome.status === 'unsupported') {
      return { status: 'failed', detail: 'the language server stopped answering call hierarchy' };
    }

    const { callable } = outcome;
    let graph: CallGraph = outcome.graph;
    for (const expansion of deps.canvas.memory.expansions) {
      if (request.cancellation.isCancellationRequested) {
        return { status: 'cancelled' };
      }
      try {
        const deeper = await deps.calls.harvestCallGraph(
          expansion.location.uri,
          expansion.location.range.start,
          options,
        );
        if (deeper.status === 'ok') {
          graph = mergeCallGraphs(graph, deeper.graph);
        }
      } catch (error) {
        deps.log.appendLine(
          `[warn] refresh sequence canvas: could not replay expansion ${expansion.callNodeId}: ${describeError(error)}`,
        );
      }
    }

    if (request.cancellation.isCancellationRequested) {
      return { status: 'cancelled' };
    }

    deps.harvest.logRun(callable, graph);
    // Recorded, not pushed: the session pushes the payload below through its
    // own target (./canvasHost.ts).
    deps.canvas.record({
      kind: 'sequence',
      title: callable.qualifiedName,
      graph,
      sourceUri: uri,
    });
    return {
      status: 'ok',
      payload: { kind: 'callgraph', graph },
      contributingUris: contributingUrisOfGraph(graph),
    };
  }

  return { run, expandCall };
}
