/**
 * A sequence diagram delivered to the PlantUML preview
 * (boards/project-backlog/17, features/generate-sequence-diagram.feature).
 *
 * The driving side of the hexagon, and the twin of `classDiagramCommand.ts`. It
 * owns one thing: turning a walked `CallGraph` into PlantUML and putting it in
 * the preview, with a session behind it so the diagram stays live. It
 * constructs no adapters — `src/extension.ts` builds the `CallGraphSource` and
 * the preview host and injects them.
 *
 * It touches `vscode` deliberately (notifications — UX, and UX belongs to a
 * delivery adapter) but never a *provider* command; those stay behind the port
 * (CLAUDE.md boundary 2, eslint rule 3).
 *
 * ## The target is a cursor, not a file
 *
 * A class diagram is about a file or folder; a sequence diagram is about a
 * *callable*. So the shared harvest reads `activeTextEditor.selection.active`
 * and hands that position to the port, which resolves the enclosing function
 * from the document's own symbols. Clicking anywhere inside a method body
 * works; clicking in an import or on a class name does not, and says so.
 *
 * Because the target comes from the cursor rather than from a URI, the explorer
 * context menu is *not* an entry point for this command — there is no cursor in
 * the explorer. The editor context menu and the palette are.
 *
 * ## Two render targets, one harvest (card 28, split by card 31)
 *
 * `lsp-uml.defaultRenderer` covers sequence diagrams
 * (decisions/14-canvas-sequence-layout.md), so the gesture has two delivery
 * paths. They used to be two methods on one factory; card 31 (SRP 0.6) made
 * them two modules — this one and `./sequenceCanvasCommand.ts` — over the
 * shared `./sequenceHarvest.ts`.
 *
 * The reason is the one that kept `classDiagramCommand` and `canvasCommand`
 * apart, arrived at from the other direction. The harvest really *is* identical
 * here (byte-for-byte the same walk from the same cursor), so the honest shape
 * is one shared harvest with two thin deliveries — not one factory holding both
 * deliveries plus the canvas's expansion-replay state, which is what it had
 * grown into. Everything the walk can fail at is still answered once, in one
 * voice, for both targets; that property is deliberate and it lives in
 * `./sequenceHarvest.ts`.
 */

import type * as vscode from 'vscode';

import type { CallGraphSource, Position } from '../ir';
import { contributingUrisOfGraph } from '../ir';
import { emitSequenceDiagram } from '../render';
import type { RefreshOutcome, RefreshRequest } from './diagramSession';
import { refreshOnSaveEnabled } from './liveUpdate';
import type { PreviewHost } from './previewHost';
import type { SequenceHarvest } from './sequenceHarvest';
import { describeError, readOptions, sequenceTitle } from './sequenceHarvest';

export interface SequenceDiagramDeps {
  readonly calls: CallGraphSource;
  /** The shared resolve-and-walk step (./sequenceHarvest.ts). */
  readonly harvest: SequenceHarvest;
  /**
   * The preview and its single diagram session, behind one owner
   * (./previewHost.ts).
   *
   * A sequence session's contributing files are its participants' declarations
   * and its call sites; a refresh re-walks from the *same* cursor position, so a
   * refactor that moves the callable a few lines still resolves to it (the walk
   * finds the *enclosing* callable), while one that deletes it degrades to the
   * shared harvest's `no-callable` path — reported as a failed refresh that
   * keeps the last diagram rather than blanking the panel.
   */
  readonly preview: PreviewHost;
  /** The `LSP UML` output channel; owned and disposed by the composition root. */
  readonly log: vscode.OutputChannel;
}

export interface SequenceDiagramCommand {
  /**
   * The `lsp-uml.generateSequenceDiagram` handler, for the PlantUML target.
   *
   * `resource` is what VS Code passes from the editor context menu — used only
   * to pick the right editor when several are visible. The *position* always
   * comes from that editor's cursor.
   *
   * Never rejects: every failure mode ends in a message the user can act on.
   */
  run(resource?: vscode.Uri): Promise<void>;
}

export function createSequenceDiagramCommand(deps: SequenceDiagramDeps): SequenceDiagramCommand {
  async function run(resource?: vscode.Uri): Promise<void> {
    const harvested = await deps.harvest.resolveAndHarvest(resource);
    if (harvested === undefined) {
      return;
    }

    const { callable, graph, uri, position } = harvested;
    const title = callable.qualifiedName;
    const source = emitSequenceDiagram(graph, { title });

    deps.preview.present(
      { kind: 'sequence', title, source, graph, sourceUri: uri },
      {
        kind: 'sequence',
        title: sequenceTitle(title),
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
   * Re-walk from the same cursor, with the settings as they are *now* (a user
   * who raises `maxDepth` and saves gets the deeper diagram, exactly as
   * re-running the command would). Quiet: no progress notification on a save.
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
      deps.log.appendLine(`[error] refresh sequence diagram: ${describeError(error)}`);
      return { status: 'failed', detail: 'could not re-walk the call graph' };
    }

    if (request.cancellation.isCancellationRequested) {
      return { status: 'cancelled' };
    }

    if (outcome.status === 'no-callable') {
      // The callable the diagram is about is gone (renamed, deleted, or the
      // edit moved it out from under the recorded position). Keep the last
      // diagram and say so, rather than blanking the panel.
      return { status: 'empty', detail: 'no callable at the position this diagram came from' };
    }
    if (outcome.status === 'unsupported') {
      return { status: 'failed', detail: 'the language server stopped answering call hierarchy' };
    }

    const { callable, graph } = outcome;
    deps.harvest.logRun(callable, graph);
    const source = emitSequenceDiagram(graph, { title: callable.qualifiedName });
    // Recorded, not pushed: the session pushes the payload below through its own
    // target (./previewHost.ts).
    deps.preview.record({
      kind: 'sequence',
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
