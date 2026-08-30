/**
 * An activity diagram delivered to the PlantUML preview
 * (boards/project-backlog/35, decisions/18-call-flow-activity-view.md).
 *
 * The driving side of the hexagon, and the third client of one walk. It owns one
 * thing: turning a walked `CallGraph` into activity-beta PlantUML and putting it
 * in the preview, with a session behind it so the diagram stays live. It
 * constructs no adapters — `src/extension.ts` builds the `CallGraphSource` and
 * the preview host and injects them.
 *
 * ## Why this is a near-twin of `./sequenceDiagramCommand.ts` and not a branch in it
 *
 * The two commands share a gesture (cursor inside a callable), a port, a
 * settings pair and every failure sentence — all of which live in the shared
 * `./sequenceHarvest.ts` and are called, not copied. What is left after that is
 * *which emitter runs and what the panel is called*, twice, in two files of
 * fifty lines. Folding them into one factory with an `if (kind === 'activity')`
 * would put a branch in the middle of the delivery path for no shared code,
 * which is the arrangement card 31 (SRP 0.6) spent a sprint undoing when it split
 * `sequenceDiagramCommand` and `sequenceCanvasCommand` apart.
 *
 * ## What this command does *not* do
 *
 * It does not read a setting of its own. `lsp-uml.sequence.maxDepth` and
 * `lsp-uml.sequence.includeExternal` govern the walk, and the walk is the same
 * one — decision 18 declines to add `lsp-uml.activity.maxDepth` for a behaviour
 * that is already configurable, byte for byte, under another name.
 *
 * It also does not reach the canvas. The PlantUML preview is the only target for
 * this view (decision 18); `lsp-uml.defaultRenderer` steers the class and
 * sequence gestures between two peers, and there is no activity peer to steer to.
 */

import type * as vscode from 'vscode';

import type { CallGraphSource, Position } from '../ir';
import { contributingUrisOfGraph } from '../ir';
import { emitActivityDiagram } from '../render';
import type { RefreshOutcome, RefreshRequest } from './diagramSession';
import { refreshOnSaveEnabled } from './liveUpdate';
import type { PreviewHost } from './previewHost';
import type { SequenceHarvest } from './sequenceHarvest';
import { describeError, readOptions } from './sequenceHarvest';

export interface ActivityDiagramDeps {
  readonly calls: CallGraphSource;
  /** The shared resolve-and-walk step (./sequenceHarvest.ts). */
  readonly harvest: SequenceHarvest;
  /**
   * The preview and its single diagram session, behind one owner
   * (./previewHost.ts).
   *
   * The session's contributing files and its refresh behaviour are the sequence
   * view's exactly: a re-walk from the *same* cursor position, so an edit that
   * moves the callable a few lines still resolves to it, and one that deletes it
   * degrades to a failed refresh that keeps the last diagram rather than blanking
   * the panel.
   */
  readonly preview: PreviewHost;
  /** The `LSP UML` output channel; owned and disposed by the composition root. */
  readonly log: vscode.OutputChannel;
}

export interface ActivityDiagramCommand {
  /**
   * The `lsp-uml.generateActivityDiagram` handler.
   *
   * `resource` is what VS Code passes from the editor context menu — used only
   * to pick the right editor when several are visible. The *position* always
   * comes from that editor's cursor.
   *
   * Never rejects: every failure mode ends in a message the user can act on.
   */
  run(resource?: vscode.Uri): Promise<void>;
}

/** The panel title, before a session appends any `(stale)` / `(pinned)` suffix. */
export function activityTitle(title: string): string {
  return `Activity — ${title}`;
}

export function createActivityDiagramCommand(deps: ActivityDiagramDeps): ActivityDiagramCommand {
  async function run(resource?: vscode.Uri): Promise<void> {
    const harvested = await deps.harvest.resolveAndHarvest(resource, 'activity');
    if (harvested === undefined) {
      return;
    }

    const { callable, graph, uri, position } = harvested;
    const title = callable.qualifiedName;
    const source = emitActivityDiagram(graph, { title });

    deps.preview.present(
      { kind: 'activity', title, source, graph, sourceUri: uri },
      {
        kind: 'activity',
        title: activityTitle(title),
        contributingUris: contributingUrisOfGraph(graph),
        // No `scope`: a call walk has no directory it owns, so only the files it
        // actually reached count as contributors.
        refreshOnSave: refreshOnSaveEnabled,
        regenerate: (request) => regenerateFor(uri, position, request),
        log: (line) => {
          deps.log.appendLine(line);
        },
      },
    );
    deps.harvest.reportCaveats(title, graph);
  }

  /**
   * Re-walk from the same cursor, with the settings as they are *now*. Quiet: no
   * progress notification on a save.
   */
  async function regenerateFor(
    uri: string,
    position: Position,
    request: RefreshRequest,
  ): Promise<RefreshOutcome> {
    let outcome: Awaited<ReturnType<CallGraphSource['harvestCallGraph']>>;
    try {
      outcome = await deps.calls.harvestCallGraph(uri, position, {
        ...readOptions(),
        cancellation: request.cancellation,
      });
    } catch (error) {
      deps.log.appendLine(`[error] refresh activity diagram: ${describeError(error)}`);
      return { status: 'failed', detail: 'could not re-walk the call graph' };
    }

    if (request.cancellation.isCancellationRequested) {
      return { status: 'cancelled' };
    }

    if (outcome.status === 'no-callable') {
      // The callable the diagram is about is gone (renamed, deleted, or the edit
      // moved it out from under the recorded position). Keep the last diagram and
      // say so, rather than blanking the panel.
      return { status: 'empty', detail: 'no callable at the position this diagram came from' };
    }
    if (outcome.status === 'unsupported') {
      return { status: 'failed', detail: 'the language server stopped answering call hierarchy' };
    }

    const { callable, graph } = outcome;
    deps.harvest.logRun(callable, graph, 'activity');
    const source = emitActivityDiagram(graph, { title: callable.qualifiedName });
    // Recorded, not pushed: the session pushes the payload below through its own
    // target (./previewHost.ts).
    deps.preview.record({
      kind: 'activity',
      title: callable.qualifiedName,
      source,
      graph,
      sourceUri: uri,
    });
    return {
      status: 'ok',
      payload: { kind: 'plantuml', source },
      contributingUris: contributingUrisOfGraph(graph),
    };
  }

  return { run };
}
