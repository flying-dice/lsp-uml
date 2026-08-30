/**
 * The first half of every sequence diagram: resolve the cursor, walk from it,
 * and answer each failure mode **once, in one voice**.
 *
 * ## Why this is its own module (card 31, SRP 0.6)
 *
 * A sequence diagram has two delivery paths — PlantUML into the preview
 * (`./sequenceDiagramCommand.ts`) and a `CallGraph` onto the canvas
 * (`./sequenceCanvasCommand.ts`) — and until card 31 both lived in one factory
 * together with the canvas's expansion-replay logic. That factory was doing
 * three jobs at once and the canvas half of it was co-owning the canvas panel
 * with `./canvasCommand.ts` (see ./canvasHost.ts for what that cost).
 *
 * Splitting the delivery in two makes the shared half explicit rather than
 * incidental, and the shared half is exactly this: the walk, and the four
 * sentences it can end in.
 *
 * ## The one-voice property is deliberate — preserve it
 *
 * `CallGraphOutcome` (src/ir/ports.ts) distinguishes three outcomes because the
 * UI owes the user three different sentences, and a fourth — a thrown port — is
 * a bug rather than a weak server:
 *
 * - **no editor / no cursor** — a warning naming what to do instead.
 * - **no callable** — an information message. Nothing is broken; the user
 *   pointed at the wrong thing.
 * - **unsupported** — the callable was found but the language server returned no
 *   call-hierarchy item. features/graceful-degradation.feature insists this is
 *   *said*, because an empty diagram would read as "this method calls nothing",
 *   which is a different claim.
 * - **thrown** — the stack goes to the output channel; the user gets a sentence
 *   and a `Show Details` action.
 *
 * All four are answered here and nowhere else, so the two render targets cannot
 * drift into telling the user different things about the same walk. A caller
 * that gets `undefined` back has nothing left to do: the user has already been
 * told what happened.
 */

import * as vscode from 'vscode';

import type { CallGraph, CallGraphOptions, CallGraphSource, Position, ResolvedCallable } from '../ir';
import { basenameOfUri } from './harvestTarget';

/** Settings namespace, read fresh on every run so a change needs no reload. */
const CONFIG_SECTION = 'lsp-uml.sequence';

/**
 * Interim default (boards/project-backlog/17 journal): deep enough to show a
 * real collaboration — on the corpus, `checkout → find → get` — and shallow
 * enough that the diagram fits on a screen. **The product-owner question about
 * what this should be is still open**; three is a placeholder backed by the
 * corpus, not a decision.
 */
export const DEFAULT_MAX_DEPTH = 3;

export interface SequenceHarvestDeps {
  readonly calls: CallGraphSource;
  /** The `LSP UML` output channel; owned and disposed by the composition root. */
  readonly log: vscode.OutputChannel;
}

/** What a successful walk produced, plus where it was aimed. */
export interface Harvested {
  readonly callable: ResolvedCallable;
  readonly graph: CallGraph;
  readonly uri: string;
  readonly position: Position;
}

export interface SequenceHarvest {
  /**
   * Resolve the cursor, walk from it, and answer every failure mode.
   *
   * `undefined` means "the user has already been told what happened".
   */
  resolveAndHarvest(resource: vscode.Uri | undefined): Promise<Harvested | undefined>;
  /**
   * The one-line summary a fresh diagram earns in the status bar. Shared so the
   * two targets cannot drift into telling the user different things about the
   * same walk.
   */
  reportCaveats(title: string, graph: CallGraph): void;
  /** Append the run's counts and caveats to the output channel. */
  logRun(callable: ResolvedCallable, graph: CallGraph): void;
}

export function createSequenceHarvest(deps: SequenceHarvestDeps): SequenceHarvest {
  function logRun(callable: ResolvedCallable, graph: CallGraph): void {
    deps.log.appendLine(
      `[${graph.meta.generatedAt}] sequence ${callable.qualifiedName}: ` +
        `${graph.participants.length} participants, ${graph.calls.length} messages, ` +
        `maxDepth ${graph.meta.maxDepth}, includeExternal ${graph.meta.includeExternal}` +
        (graph.meta.truncated ? ' (truncated at depth)' : ''),
    );
    for (const note of graph.meta.notes ?? []) {
      deps.log.appendLine(`  - ${note}`);
    }
  }

  async function resolveAndHarvest(
    resource: vscode.Uri | undefined,
  ): Promise<Harvested | undefined> {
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
      outcome = await walkUnderProgress(deps.calls, uri, position, readOptions());
    } catch (error) {
      // The port contracts not to reject (src/ir/ports.ts), so this is a bug
      // rather than a weak language server. The stack goes to the channel; the
      // user gets a sentence.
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
        `[sequence] no callable at ${basenameOfUri(editor.document.uri)}:${position.line + 1}`,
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
    logRun(callable, graph);
    return { callable, graph, uri, position };
  }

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

  return { resolveAndHarvest, reportCaveats, logRun };
}

/** The panel title, before a session appends any `(stale)` / `(pinned)` suffix. */
export function sequenceTitle(title: string): string {
  return `Sequence — ${title}`;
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
export function readOptions(): Pick<CallGraphOptions, 'maxDepth' | 'includeExternal'> {
  const config = vscode.workspace.getConfiguration(CONFIG_SECTION);
  return {
    maxDepth: config.get<number>('maxDepth', DEFAULT_MAX_DEPTH),
    includeExternal: config.get<boolean>('includeExternal', false),
  };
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
// The walk, wrapped in progress + cancellation
// ---------------------------------------------------------------------------

/**
 * Run the walk under a cancellable notification.
 *
 * A call walk cannot know its total up front — each level is discovered by
 * asking — so progress is reported as a message rather than as a percentage
 * that would have to lie.
 */
async function walkUnderProgress(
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

export function describeError(error: unknown): string {
  if (error instanceof Error) {
    return error.stack ?? `${error.name}: ${error.message}`;
  }
  return String(error);
}
