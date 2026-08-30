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
 *
 * ## Two render targets, one harvest (card 28)
 *
 * `lsp-uml.defaultRenderer` now covers sequence diagrams
 * (decisions/14-canvas-sequence-layout.md), so this use case has two delivery
 * paths: {@link SequenceDiagramCommand.run} emits PlantUML into the preview and
 * {@link SequenceDiagramCommand.runOnCanvas} hands the `CallGraph` itself to
 * the interactive canvas.
 *
 * They are two methods on one command rather than two commands, which is the
 * opposite of the choice `classDiagramCommand`/`canvasCommand` made — and the
 * difference is real. Those two harvest *differently* (a file scope versus a
 * file-or-folder scope, plus an entity-expansion path the preview has no
 * analogue for). Here the harvest is byte-for-byte the same walk from the same
 * cursor; only the last step differs. {@link resolveAndHarvest} is that shared
 * step, and everything it can fail at — no editor, no callable, no call
 * hierarchy, a thrown port — is answered once, in one voice, for both targets.
 *
 * ## Expanding a truncated call (features/generate-sequence-diagram.feature)
 *
 * {@link SequenceDiagramCommand.expandCall} is the host end of the canvas's
 * `expandCall` message. It is here, not in `src/canvas/`, for the boundary
 * reason `canvasCommand`'s `expand` records: the `CallGraphSource` port is this
 * use case's dependency and a webview panel must not harvest. The panel
 * forwards the id and the location, this re-walks from that callable, and
 * `mergeCallGraphs` (src/ir/callGraph.ts) folds the answer into the graph on
 * screen without disturbing the lifelines already there.
 */

import * as vscode from 'vscode';

import type { CanvasPanel } from '../canvas';
import type { CallGraphOptions, CallGraphSource, ResolvedCallable } from '../harvest';
import type { CallGraph, Position, SourceLocation } from '../ir';
import { mergeCallGraphs } from '../ir';
import type { PlantumlPreview } from '../preview';
import { emitSequenceDiagram } from '../render';
import { createCanvasTarget } from './canvasTarget';
import type { DiagramSessionRegistry, RefreshOutcome, RefreshRequest } from './diagramSession';
import {
  CANVAS_SESSION_ID,
  PREVIEW_SESSION_ID,
  contributingUrisOfGraph,
  createDiagramSession,
} from './diagramSession';
import { refreshOnSaveEnabled } from './liveUpdate';
import { createPreviewTarget } from './previewTarget';

export interface SequenceDiagramDeps {
  readonly calls: CallGraphSource;
  readonly preview: PlantumlPreview;
  /**
   * The second render target (card 28). Injected rather than constructed here
   * for the same reason the preview is: this file owns a use case, and the
   * composition root owns the adapters.
   */
  readonly canvas: CanvasPanel;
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

/** What the last successful canvas run handed to the panel (card 28). */
export interface OpenedSequenceCanvas {
  /** `LendingService.checkout` — the diagram and panel title. */
  readonly title: string;
  /** The graph the canvas is drawing, expansions folded in. */
  readonly graph: CallGraph;
  /** The document the walk started in, as a URI string. */
  readonly sourceUri: string | undefined;
}

/** One "expand this truncated call" the user has performed, so a refresh can replay it. */
interface Expansion {
  readonly callNodeId: string;
  readonly location: SourceLocation;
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
   * The same gesture, delivered to the interactive canvas — what
   * `lsp-uml.generateSequenceDiagram` runs when `lsp-uml.defaultRenderer` is
   * `canvas` (features/render-targets.feature, card 28).
   *
   * Never rejects, for the same reasons {@link SequenceDiagramCommand.run}
   * does not.
   */
  runOnCanvas(resource?: vscode.Uri): Promise<void>;
  /**
   * Follow a call the walk stopped at and merge what it finds into the sequence
   * diagram on the canvas — the handler for the webview's `expandCall`
   * (features/generate-sequence-diagram.feature, "Expanding depth from within
   * the diagram").
   *
   * A no-op when no sequence diagram is on the canvas. Never rejects: a weak
   * language server is a sparser answer, not a failure.
   */
  expandCall(callNodeId: string, location: SourceLocation): Promise<void>;
  /**
   * The most recent diagram handed to the preview. Exposed through the
   * extension's activation API so the end-to-end suite can assert on the real
   * PlantUML rather than re-deriving it
   * (src/test/integration/sequenceCommand.test.ts).
   */
  readonly lastSequenceDiagram: GeneratedSequenceDiagram | undefined;
  /**
   * The same seam for the canvas path (src/test/integration/canvasSequence.test.ts).
   * The canvas is handed the `CallGraph` itself rather than rendered text, so
   * this exposes the graph the panel is showing.
   */
  readonly lastSequenceCanvas: OpenedSequenceCanvas | undefined;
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
  let lastSequenceCanvas: OpenedSequenceCanvas | undefined;
  /**
   * Truncated calls the user has followed from inside the diagram, in the order
   * they followed them, so a refresh rebuilds the picture they were looking at.
   *
   * The exact analogue of the class canvas's `expandedUris`
   * (src/app/canvasCommand.ts): without it the first save after an expansion
   * would quietly collapse the diagram back to its original depth. Reset on
   * every fresh `runOnCanvas`, because that *is* a new diagram.
   */
  let expansions: Expansion[] = [];

  /** What a successful walk produced, plus where it was aimed. */
  interface Harvested {
    readonly callable: ResolvedCallable;
    readonly graph: CallGraph;
    readonly uri: string;
    readonly position: Position;
  }

  /**
   * Resolve the cursor, walk from it, and answer every failure mode in the one
   * voice both render targets should speak with.
   *
   * `undefined` means "the user has already been told what happened" — the
   * caller has nothing left to do.
   */
  async function resolveAndHarvest(resource: vscode.Uri | undefined): Promise<Harvested | undefined> {
    const editor = resolveEditor(resource);
    if (editor === undefined) {
      void vscode.window.showWarningMessage(
        'LSP UML: open a file and put the cursor inside a function or method to generate a sequence diagram.',
      );
      return undefined;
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
      return undefined;
    }

    if (outcome.status === 'no-callable') {
      deps.log.appendLine(
        `[sequence] no callable at ${basename(editor.document.uri)}:${position.line + 1}`,
      );
      void vscode.window.showInformationMessage(
        'LSP UML: a sequence diagram needs a function or method — put the cursor inside one and try again.',
      );
      return undefined;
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
      return undefined;
    }

    const { callable, graph } = outcome;
    logRun(deps.log, callable, graph);
    return { callable, graph, uri, position };
  }

  /**
   * The one-line summary a fresh diagram earns in the status bar. Shared, so
   * the two targets cannot drift into telling the user different things about
   * the same walk.
   */
  function reportCaveats(title: string, graph: CallGraph): void {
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

  async function run(resource?: vscode.Uri): Promise<void> {
    const harvested = await resolveAndHarvest(resource);
    if (harvested === undefined) {
      return;
    }

    const { callable, graph, uri, position } = harvested;
    const title = callable.qualifiedName;

    const source = emitSequenceDiagram(graph, { title });
    deps.preview.show(source, sequenceTitle(title));
    lastSequenceDiagram = { title, source, graph, sourceUri: uri };
    startSession(title, uri, position, graph);
    reportCaveats(title, graph);
  }

  /**
   * The canvas path (card 28). Same walk, handed to the other panel — and the
   * only place `expansions` is reset, because a new root is a new diagram.
   */
  async function runOnCanvas(resource?: vscode.Uri): Promise<void> {
    const harvested = await resolveAndHarvest(resource);
    if (harvested === undefined) {
      return;
    }

    const { callable, graph, uri, position } = harvested;
    const title = callable.qualifiedName;

    expansions = [];
    deps.canvas.showCallGraph(graph, sequenceTitle(title));
    lastSequenceCanvas = { title, graph, sourceUri: uri };
    startCanvasSession(title, uri, position, graph);
    reportCaveats(title, graph);
  }

  /**
   * Walk from one truncated callee and merge the answer in.
   *
   * The depth is the user's current `lsp-uml.sequence.maxDepth`, measured
   * *from the callable being expanded* — so "expand" means the same amount of
   * new detail wherever it is clicked, and clicking again goes deeper still.
   */
  async function expandCall(callNodeId: string, location: SourceLocation): Promise<void> {
    const opened = lastSequenceCanvas;
    if (opened === undefined) {
      return;
    }

    let outcome: Awaited<ReturnType<CallGraphSource['harvestCallGraph']>>;
    try {
      outcome = await deps.calls.harvestCallGraph(location.uri, location.range.start, readOptions());
    } catch (error) {
      deps.log.appendLine(`[error] sequence expand ${callNodeId}: ${describeError(error)}`);
      return;
    }

    if (outcome.status !== 'ok') {
      // Not a failure worth a dialog: the callable moved, or this server has no
      // call hierarchy for it. The diagram on screen is still true.
      deps.log.appendLine(
        `[sequence] expand ${callNodeId}: nothing to add (${outcome.status})`,
      );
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

    // Remembered so the next refresh replays it: see `expansions`.
    expansions = [...expansions, { callNodeId, location }];
    lastSequenceCanvas = { ...opened, graph: merged };
    deps.canvas.updateCallGraph(merged);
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
   * The canvas's own session (card 28), keyed by {@link CANVAS_SESSION_ID} so a
   * sequence canvas and a PlantUML preview can be live at the same time —
   * exactly as a class canvas and a preview already can
   * (src/app/canvasCommand.ts). Adopting it disposes whichever *canvas* session
   * was there before, which is right: one panel, one session.
   */
  function startCanvasSession(
    title: string,
    uri: string,
    position: Position,
    graph: CallGraph,
  ): void {
    deps.sessions.adopt(
      createDiagramSession({
        id: CANVAS_SESSION_ID,
        kind: 'sequence',
        title: sequenceTitle(title),
        target: createCanvasTarget(deps.canvas),
        contributingUris: contributingUrisOfGraph(graph),
        refreshOnSave: refreshOnSaveEnabled,
        regenerate: (request) => regenerateCanvasFor(uri, position, request),
        log: (line) => {
          deps.log.appendLine(line);
        },
      }),
    );
  }

  /**
   * A canvas refresh is the same walk as the original run, plus every
   * expansion the user has performed since, replayed in order — the mirror of
   * the class canvas's `expandedUris` loop (src/app/canvasCommand.ts).
   *
   * An expansion whose callable has since moved simply contributes nothing:
   * `CallNodeId` carries a position, so an edit above it changes its identity
   * and the merge adds a subtree the diagram then shows as a separate branch.
   * That is a visible degradation rather than a silent wrong answer, and the
   * next re-run from the cursor puts it right.
   */
  async function regenerateCanvasFor(
    uri: string,
    position: Position,
    request: RefreshRequest,
  ): Promise<RefreshOutcome> {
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
    let graph = outcome.graph;
    for (const expansion of expansions) {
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

    logRun(deps.log, callable, graph);
    lastSequenceCanvas = { title: callable.qualifiedName, graph, sourceUri: uri };
    return {
      status: 'ok',
      payload: { kind: 'callgraph', graph },
      contributingUris: contributingUrisOfGraph(graph),
    };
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
    runOnCanvas,
    expandCall,
    get lastSequenceDiagram() {
      return lastSequenceDiagram;
    },
    get lastSequenceCanvas() {
      return lastSequenceCanvas;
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
