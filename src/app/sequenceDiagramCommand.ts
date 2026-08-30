/**
 * The sequence-diagram use case: one user gesture, end to end
 * (boards/project-backlog/17, features/generate-sequence-diagram.feature).
 *
 * The driving side of the hexagon, and the twin of `classDiagramCommand.ts`. It
 * owns the *sequence* — work out which callable the cursor is in, walk its
 * outgoing calls, emit PlantUML, show the preview, say what the walk could not
 * see — and nothing else. It constructs no adapters: `src/extension.ts` builds
 * the `CallGraphSource` and the `PlantumlPreview` and injects them.
 *
 * It touches `vscode` deliberately (the active editor, progress, settings,
 * notifications — all UX, all delivery-adapter concerns) but never a *provider*
 * command; those stay behind the port (CLAUDE.md boundary 2, eslint rule 3).
 *
 * ## The target is a cursor, not a file
 *
 * A class diagram is about a file or folder; a sequence diagram is about a
 * *callable*. So this command reads `activeTextEditor.selection.active` and
 * hands that position to the port, which resolves the enclosing function from
 * the document's own symbols. Clicking anywhere inside a method body works;
 * clicking in an import or on a class name does not, and says so.
 *
 * Because the target comes from the cursor rather than from a URI, the explorer
 * context menu is *not* an entry point for this command — there is no cursor in
 * the explorer. The editor context menu and the palette are.
 *
 * ## Three outcomes, three different sentences
 *
 * `CallGraphOutcome` (src/harvest/ports.ts) distinguishes them so this command
 * can too:
 *
 * - **no callable** — an information message naming what to do instead. Nothing
 *   is broken; the user pointed at the wrong thing.
 * - **unsupported** — the callable was found but the language server returned no
 *   call-hierarchy item. This is features/graceful-degradation.feature's case:
 *   it must be *said*, because an empty diagram would read as "this method calls
 *   nothing", which is a different claim.
 * - **ok** — a diagram, even when it has no messages (a leaf function really
 *   does call nothing, and showing that is useful).
 */

import * as vscode from 'vscode';

import type { CallGraphOptions, CallGraphSource, ResolvedCallable } from '../harvest';
import type { CallGraph, Position } from '../ir';
import type { PlantumlPreview } from '../preview';
import { emitSequenceDiagram } from '../render';
import type { DiagramSessionRegistry, RefreshOutcome, RefreshRequest } from './diagramSession';
import {
  PREVIEW_SESSION_ID,
  contributingUrisOfGraph,
  createDiagramSession,
} from './diagramSession';
import { refreshOnSaveEnabled } from './liveUpdate';
import { createPreviewTarget } from './previewTarget';

export interface SequenceDiagramDeps {
  readonly calls: CallGraphSource;
  readonly preview: PlantumlPreview;
  /** The `LSP UML` output channel; owned and disposed by the composition root. */
  readonly log: vscode.OutputChannel;
  /**
   * Where this run's diagram session is registered (boards/project-backlog/08).
   * A sequence session's contributing files are its participants' declarations
   * and its call sites; a refresh re-walks from the *same* cursor position, so a
   * refactor that moves the callable a few lines still resolves to it (the walk
   * finds the *enclosing* callable), while one that deletes it degrades to the
   * command's own `no-callable` path — reported as a failed refresh that keeps
   * the last diagram rather than blanking the panel.
   */
  readonly sessions: DiagramSessionRegistry;
}

/** What the last successful run handed to the preview. */
export interface GeneratedSequenceDiagram {
  /** `LendingService.checkout` — the diagram and panel title. */
  readonly title: string;
  /** The exact PlantUML source passed to `preview.show`. */
  readonly source: string;
  readonly graph: CallGraph;
  /**
   * The document the walk started in, as a URI string. Carried for the same
   * reason the class diagram carries one — see
   * src/app/classDiagramCommand.ts's `GeneratedDiagram`.
   */
  readonly sourceUri: string | undefined;
}

export interface SequenceDiagramCommand {
  /**
   * The `lsp-uml.generateSequenceDiagram` handler.
   *
   * `resource` is what VS Code passes from the editor context menu — used only
   * to pick the right editor when several are visible. The *position* always
   * comes from that editor's cursor.
   *
   * Never rejects: every failure mode ends in a message the user can act on.
   */
  run(resource?: vscode.Uri): Promise<void>;
  /**
   * The most recent diagram handed to the preview. Exposed through the
   * extension's activation API so the end-to-end suite can assert on the real
   * PlantUML rather than re-deriving it
   * (src/test/integration/sequenceCommand.test.ts).
   */
  readonly lastSequenceDiagram: GeneratedSequenceDiagram | undefined;
}

/** Settings namespace, read fresh on every run so a change needs no reload. */
const CONFIG_SECTION = 'lsp-uml.sequence';

/**
 * Interim default (boards/project-backlog/17 journal): deep enough to show a
 * real collaboration — on the corpus, `checkout → find → get` — and shallow
 * enough that the diagram fits on a screen. **The product-owner question about
 * what this should be is still open**; three is a placeholder backed by the
 * corpus, not a decision.
 */
const DEFAULT_MAX_DEPTH = 3;

export function createSequenceDiagramCommand(
  deps: SequenceDiagramDeps,
): SequenceDiagramCommand {
  let lastSequenceDiagram: GeneratedSequenceDiagram | undefined;

  async function run(resource?: vscode.Uri): Promise<void> {
    const editor = resolveEditor(resource);
    if (editor === undefined) {
      void vscode.window.showWarningMessage(
        'LSP UML: open a file and put the cursor inside a function or method to generate a sequence diagram.',
      );
      return;
    }

    const uri = editor.document.uri.toString();
    const position: Position = {
      line: editor.selection.active.line,
      character: editor.selection.active.character,
    };

    let outcome: Awaited<ReturnType<CallGraphSource['harvestCallGraph']>>;
    try {
      outcome = await harvest(deps.calls, uri, position, readOptions());
    } catch (error) {
      // The port contracts not to reject (src/harvest/ports.ts), so this is a
      // bug rather than a weak language server. The stack goes to the channel;
      // the user gets a sentence.
      deps.log.appendLine(`[error] sequence diagram: ${describeError(error)}`);
      void vscode.window
        .showErrorMessage('LSP UML: could not build a sequence diagram.', 'Show Details')
        .then((choice) => {
          if (choice === 'Show Details') {
            deps.log.show(true);
          }
        });
      return;
    }

    if (outcome.status === 'no-callable') {
      deps.log.appendLine(
        `[sequence] no callable at ${basename(editor.document.uri)}:${position.line + 1}`,
      );
      void vscode.window.showInformationMessage(
        'LSP UML: a sequence diagram needs a function or method — put the cursor inside one and try again.',
      );
      return;
    }

    if (outcome.status === 'unsupported') {
      // features/graceful-degradation.feature: name the capability and the
      // symbol, so the user knows it is the server and not their cursor.
      deps.log.appendLine(
        `[sequence] ${outcome.callable.qualifiedName}: the language server returned no call-hierarchy item`,
      );
      void vscode.window
        .showWarningMessage(
          `LSP UML: the active language server does not provide call hierarchy for ${outcome.callable.qualifiedName}, so no sequence diagram can be built.`,
          'Show Details',
        )
        .then((choice) => {
          if (choice === 'Show Details') {
            deps.log.show(true);
          }
        });
      return;
    }

    const { callable, graph } = outcome;
    const title = callable.qualifiedName;
    logRun(deps.log, callable, graph);

    const source = emitSequenceDiagram(graph, { title });
    deps.preview.show(source, sequenceTitle(title));
    lastSequenceDiagram = { title, source, graph, sourceUri: uri };
    startSession(title, uri, position, graph);

    if (graph.calls.length === 0) {
      // A real answer, and a useful one — but it deserves a word, because an
      // empty diagram and a broken one look alike at a glance.
      vscode.window.setStatusBarMessage(
        `$(info) LSP UML: ${title} makes no calls the language server can see`,
        6_000,
      );
      return;
    }

    const caveats = (graph.meta.notes ?? []).length + (graph.meta.truncated ? 1 : 0);
    if (caveats > 0) {
      vscode.window.setStatusBarMessage(
        `$(info) LSP UML: ${title} — ${caveats} caveat${caveats === 1 ? '' : 's'}; see the diagram note or the LSP UML output`,
        8_000,
      );
    }
  }

  function startSession(
    title: string,
    uri: string,
    position: Position,
    graph: CallGraph,
  ): void {
    deps.sessions.adopt(
      createDiagramSession({
        id: PREVIEW_SESSION_ID,
        kind: 'sequence',
        title: sequenceTitle(title),
        target: createPreviewTarget(deps.preview),
        contributingUris: contributingUrisOfGraph(graph),
        // No `scope`: a call walk has no directory it owns, so only the files it
        // actually reached count as contributors.
        refreshOnSave: refreshOnSaveEnabled,
        regenerate: (request) => regenerateFor(uri, position, request),
        log: (line) => {
          deps.log.appendLine(line);
        },
      }),
    );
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
    logRun(deps.log, callable, graph);
    const source = emitSequenceDiagram(graph, { title: callable.qualifiedName });
    lastSequenceDiagram = { title: callable.qualifiedName, source, graph, sourceUri: uri };
    return {
      status: 'ok',
      payload: { kind: 'plantuml', source },
      contributingUris: contributingUrisOfGraph(graph),
    };
  }

  return {
    run,
    get lastSequenceDiagram() {
      return lastSequenceDiagram;
    },
  };
}

/** The panel title, before a session appends any `(stale)` / `(pinned)` suffix. */
function sequenceTitle(title: string): string {
  return `Sequence — ${title}`;
}

// ---------------------------------------------------------------------------
// Target resolution
// ---------------------------------------------------------------------------

/**
 * Which editor is the user pointing at?
 *
 * The active editor, normally. When the context menu passes a resource we
 * prefer the visible editor showing it — with two editors side by side, the one
 * that was right-clicked is the one that matters, and it is not always the
 * active one.
 */
function resolveEditor(resource: vscode.Uri | undefined): vscode.TextEditor | undefined {
  const active = vscode.window.activeTextEditor;
  if (resource === undefined) {
    return active;
  }
  if (active?.document.uri.toString() === resource.toString()) {
    return active;
  }
  return vscode.window.visibleTextEditors.find(
    (editor) => editor.document.uri.toString() === resource.toString(),
  );
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

/**
 * Read `lsp-uml.sequence.*` fresh on every run.
 *
 * Deliberately not cached: a user who raises `maxDepth` and re-runs the command
 * expects a deeper diagram, not a reload prompt. The port clamps `maxDepth`
 * itself, so a hand-edited settings file cannot ask for depth 900.
 */
function readOptions(): Pick<CallGraphOptions, 'maxDepth' | 'includeExternal'> {
  const config = vscode.workspace.getConfiguration(CONFIG_SECTION);
  return {
    maxDepth: config.get<number>('maxDepth', DEFAULT_MAX_DEPTH),
    includeExternal: config.get<boolean>('includeExternal', false),
  };
}

// ---------------------------------------------------------------------------
// The walk, wrapped in progress + cancellation
// ---------------------------------------------------------------------------

/**
 * Run the walk under a cancellable notification.
 *
 * A call walk cannot know its total up front — each level is discovered by
 * asking — so progress is reported as a message rather than as a percentage
 * that would have to lie.
 */
async function harvest(
  calls: CallGraphSource,
  uri: string,
  position: Position,
  options: Pick<CallGraphOptions, 'maxDepth' | 'includeExternal'>,
): Promise<Awaited<ReturnType<CallGraphSource['harvestCallGraph']>>> {
  return vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: 'LSP UML: following outgoing calls',
      cancellable: true,
    },
    async (progress, token) =>
      calls.harvestCallGraph(uri, position, {
        ...options,
        // vscode.CancellationToken satisfies CancellationLike structurally.
        cancellation: token,
        onProgress: ({ label }) => {
          progress.report({ message: label });
        },
      }),
  );
}

// ---------------------------------------------------------------------------
// Reporting
// ---------------------------------------------------------------------------

function logRun(
  log: vscode.OutputChannel,
  callable: ResolvedCallable,
  graph: CallGraph,
): void {
  log.appendLine(
    `[${graph.meta.generatedAt}] sequence ${callable.qualifiedName}: ` +
      `${graph.participants.length} participants, ${graph.calls.length} messages, ` +
      `maxDepth ${graph.meta.maxDepth}, includeExternal ${graph.meta.includeExternal}` +
      (graph.meta.truncated ? ' (truncated at depth)' : ''),
  );
  for (const note of graph.meta.notes ?? []) {
    log.appendLine(`  - ${note}`);
  }
}

function basename(uri: vscode.Uri): string {
  const segments = uri.path.split('/').filter((segment) => segment.length > 0);
  return segments[segments.length - 1] ?? uri.path;
}

function describeError(error: unknown): string {
  if (error instanceof Error) {
    return error.stack ?? `${error.name}: ${error.message}`;
  }
  return String(error);
}
