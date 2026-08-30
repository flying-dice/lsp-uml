/**
 * The class-diagram use case: one user gesture, end to end.
 *
 * This is the driving side of the hexagon (.claude/skills/ddd-hexagonal/SKILL.md).
 * It owns the *sequence* — resolve what the user pointed at, harvest it, emit
 * PlantUML, show the preview, explain whatever the harvest could not see — and
 * nothing else. It constructs no adapters: `src/extension.ts` builds the
 * `SymbolSource` and the `PlantumlPreview` and injects them here, so this module
 * is the only thing that has to change when the sequence changes, and the
 * composition root stays the only place that knows which concrete adapter is in
 * play.
 *
 * It does touch `vscode`, deliberately: progress notifications, the active
 * editor, and `fs.stat` are UX, and UX belongs to a delivery adapter. What it
 * never touches is a *provider* command (CLAUDE.md boundary 2, enforced by
 * eslint rule 3) — those stay behind `SymbolSource`.
 *
 * ## Surfacing `meta.notes` (card 07, harvest handoff)
 *
 * A harvest reports its own blind spots in `model.meta.notes` — a truncated
 * scope, a server that never woke up, edges whose supertype was out of scope.
 * Those notes are surfaced on three levels, loudest last:
 *
 * 1. **In the diagram.** `emitClassDiagram` already renders every note into a
 *    `PARTIAL_DATA` note block (src/render/plantuml/emit.ts:438-468), so the
 *    caveats live next to the picture they qualify and survive copy/export.
 *    This command therefore never passes `completenessNote: false`.
 * 2. **In the `LSP UML` output channel.** Every run appends scope, counts and
 *    the full note text — the place to look when the diagram note is truncated
 *    or the run produced nothing to draw.
 * 3. **In the status bar** (transient) when a diagram was produced with
 *    caveats, and as a **warning notification with a `Show Details` action**
 *    when the model came back empty, because then there is no diagram to carry
 *    the explanation.
 *
 * Deliberately *not* a modal or a notification per run: a phase-1 harvest almost
 * always has something to caveat (inheritance is `partial` by construction), and
 * a dialog on every diagram would train users to dismiss it unread.
 */

import * as vscode from 'vscode';

import type { HarvestOptions, SymbolSource } from '../harvest';
import type { HarvestScope, UmlModel } from '../ir';
import type { PlantumlPreview } from '../preview';
import { emitClassDiagram } from '../render';
import type { DiagramSessionRegistry, RefreshOutcome, RefreshRequest } from './diagramSession';
import {
  PREVIEW_SESSION_ID,
  contributingUrisOfModel,
  createDiagramSession,
} from './diagramSession';
import { refreshOnSaveEnabled } from './liveUpdate';
import { signatureLookup } from './settings';
import { createPreviewTarget } from './previewTarget';

export interface ClassDiagramDeps {
  readonly symbols: SymbolSource;
  readonly preview: PlantumlPreview;
  /** The `LSP UML` output channel; owned and disposed by the composition root. */
  readonly log: vscode.OutputChannel;
  /**
   * Where the diagram session for this run is registered
   * (boards/project-backlog/08). The session re-runs {@link regenerateFor} —
   * the *same* harvest and the *same* emit, against the same target — whenever
   * a contributing file is saved.
   */
  readonly sessions: DiagramSessionRegistry;
}

/** What the last successful run handed to the preview. */
export interface GeneratedDiagram {
  /** The panel/diagram title — the basename of the file or folder. */
  readonly title: string;
  /** The exact PlantUML source passed to `preview.show`. */
  readonly source: string;
  readonly model: UmlModel;
  /**
   * The file or folder it was harvested from, as a URI string — the harvest
   * scope's own uri. Carried so "Save PlantUML Source" can propose the file
   * *next to the code* (features/export.feature, boards/project-backlog/11).
   */
  readonly sourceUri: string | undefined;
}

export interface ClassDiagramCommand {
  /**
   * The `lsp-uml.generateClassDiagram` handler.
   *
   * `resource` is what VS Code passes from a context menu (the clicked file or
   * folder). Absent — the command palette — means "the active editor".
   *
   * Never rejects: every failure mode ends in a message the user can act on.
   */
  run(resource?: vscode.Uri): Promise<void>;
  /**
   * The most recent diagram handed to the preview, or `undefined` if none has
   * been. Exposed through the extension's activation API so the end-to-end
   * suite can assert on the real PlantUML the command produced rather than
   * re-deriving it (src/test/integration/commands.test.ts).
   */
  readonly lastDiagram: GeneratedDiagram | undefined;
}

interface Target {
  readonly scope: HarvestScope;
  /** Basename of the file or folder — the diagram and panel title. */
  readonly title: string;
}

interface HarvestOutcome {
  readonly model: UmlModel;
  readonly cancelled: boolean;
}

export function createClassDiagramCommand(deps: ClassDiagramDeps): ClassDiagramCommand {
  let lastDiagram: GeneratedDiagram | undefined;

  async function run(resource?: vscode.Uri): Promise<void> {
    const target = await resolveTarget(resource);
    if (target === undefined) {
      void vscode.window.showWarningMessage(
        'LSP UML: open a file, or right-click a file or folder in the Explorer, to generate a class diagram.',
      );
      return;
    }

    let outcome: HarvestOutcome;
    try {
      outcome = await harvest(deps.symbols, target);
    } catch (error) {
      // The port contracts not to reject (src/harvest/ports.ts:20-25), so this
      // is a bug rather than a weak language server. The stack goes to the
      // channel; the user gets a sentence.
      deps.log.appendLine(`[error] ${target.title}: ${describeError(error)}`);
      void vscode.window
        .showErrorMessage(
          `LSP UML: could not build a class diagram for ${target.title}.`,
          'Show Details',
        )
        .then((choice) => {
          if (choice === 'Show Details') {
            deps.log.show(true);
          }
        });
      return;
    }

    const { model, cancelled } = outcome;
    logRun(deps.log, target, model, cancelled);

    if (cancelled) {
      vscode.window.setStatusBarMessage(`$(circle-slash) LSP UML: ${target.title} cancelled`, 5_000);
      return;
    }

    if (model.entities.length === 0) {
      // Nothing to draw. Leave any existing preview alone — replacing a good
      // diagram with an empty one loses the user's context for no gain.
      void vscode.window
        .showWarningMessage(`LSP UML: no types found in ${target.title}.`, 'Show Details')
        .then((choice) => {
          if (choice === 'Show Details') {
            deps.log.show(true);
          }
        });
      return;
    }

    const source = render(target, model);
    deps.preview.show(source, previewTitle(target));
    lastDiagram = { title: target.title, source, model, sourceUri: target.scope.uri };
    startSession(target, model);

    const notes = model.meta.notes ?? [];
    if (notes.length > 0) {
      vscode.window.setStatusBarMessage(
        `$(info) LSP UML: ${notes.length} caveat${notes.length === 1 ? '' : 's'} — see the diagram note or the LSP UML output`,
        8_000,
      );
    }
  }

  /**
   * Tie the diagram just shown to the files it came from
   * (boards/project-backlog/08). The session owns nothing the command does not
   * already do — it just knows how to do it again.
   */
  function startSession(target: Target, model: UmlModel): void {
    deps.sessions.adopt(
      createDiagramSession({
        id: PREVIEW_SESSION_ID,
        kind: 'class',
        title: previewTitle(target),
        target: createPreviewTarget(deps.preview),
        contributingUris: contributingUrisOfModel(model),
        scope: target.scope,
        refreshOnSave: refreshOnSaveEnabled,
        regenerate: (request) => regenerateFor(target, request),
        log: (line) => {
          deps.log.appendLine(line);
        },
      }),
    );
  }

  /**
   * A refresh is the same harvest and the same emit as the original run —
   * deliberately re-derived from the same `Target`, so a live diagram can never
   * drift into being a *different* diagram.
   *
   * Two differences from `run`, both about not being in the user's way:
   * there is no progress notification (a save every few seconds must not throw
   * a dialog; the status-bar item spins instead), and an empty harvest is
   * reported as `empty` rather than as a warning dialog — the session keeps the
   * last good diagram and shows the caveat in the status bar.
   */
  async function regenerateFor(target: Target, request: RefreshRequest): Promise<RefreshOutcome> {
    let model: UmlModel;
    try {
      model = await harvestModel(deps.symbols, target, { cancellation: request.cancellation });
    } catch (error) {
      deps.log.appendLine(`[error] refresh ${target.title}: ${describeError(error)}`);
      return { status: 'failed', detail: `could not re-harvest ${target.title}` };
    }

    if (request.cancellation.isCancellationRequested) {
      return { status: 'cancelled' };
    }

    logRun(deps.log, target, model, false);

    if (model.entities.length === 0) {
      return { status: 'empty', detail: `no types found in ${target.title}` };
    }

    const source = render(target, model);
    lastDiagram = { title: target.title, source, model, sourceUri: target.scope.uri };
    return {
      status: 'ok',
      payload: { kind: 'plantuml', source },
      contributingUris: contributingUrisOfModel(model),
    };
  }

  return {
    run,
    get lastDiagram() {
      return lastDiagram;
    },
  };
}

/** The panel title, before a session appends any `(stale)` / `(pinned)` suffix. */
function previewTitle(target: Target): string {
  return `UML — ${target.title}`;
}

function render(target: Target, model: UmlModel): string {
  return emitClassDiagram(model, {
    title: target.title,
    // A folder diagram is worth grouping by directory; a single file has only
    // one directory, so the package box would be pure noise.
    groupBy: target.scope.kind === 'file' ? 'none' : 'directory',
  });
}

// ---------------------------------------------------------------------------
// Target resolution
// ---------------------------------------------------------------------------

/**
 * What did the user point at?
 *
 * A context menu hands us a URI with no indication of what it is, so the type
 * comes from `fs.stat`. A URI that cannot be stat'ed (an untitled or virtual
 * document) is treated as a file: the harvest will produce an honest empty
 * model with a note rather than a dialog about statting.
 */
async function resolveTarget(resource: vscode.Uri | undefined): Promise<Target | undefined> {
  const uri = resource ?? vscode.window.activeTextEditor?.document.uri;
  if (uri === undefined) {
    return undefined;
  }

  let isDirectory = false;
  try {
    const stat = await vscode.workspace.fs.stat(uri);
    isDirectory = stat.type === vscode.FileType.Directory;
  } catch {
    isDirectory = false;
  }

  return {
    scope: { kind: isDirectory ? 'folder' : 'file', uri: uri.toString() },
    title: basename(uri),
  };
}

function basename(uri: vscode.Uri): string {
  const segments = uri.path.split('/').filter((segment) => segment.length > 0);
  return segments[segments.length - 1] ?? uri.path;
}

// ---------------------------------------------------------------------------
// The harvest, wrapped in progress + cancellation
// ---------------------------------------------------------------------------

/**
 * Run the harvest under a cancellable notification.
 *
 * `HarvestProgress.total` sharpens as work is discovered (the hierarchy pass
 * adds units once the files are read), so the percentage is recomputed each
 * event and reported as a delta — the only shape `progress.report` accepts.
 */
async function harvest(symbols: SymbolSource, target: Target): Promise<HarvestOutcome> {
  return vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: `LSP UML: harvesting ${target.title}`,
      cancellable: true,
    },
    async (progress, token) => {
      let reported = 0;
      const options: HarvestOptions = {
        // vscode.CancellationToken satisfies CancellationLike structurally,
        // which is the whole reason the port declares it that way.
        cancellation: token,
        onProgress: ({ completed, total, label }) => {
          const percent = total > 0 ? Math.min(100, Math.round((completed / total) * 100)) : 0;
          progress.report({ increment: percent - reported, message: label });
          reported = percent;
        },
      };

      const model = await harvestModel(symbols, target, options);

      return { model, cancelled: token.isCancellationRequested };
    },
  );
}

/**
 * The harvest itself, with no UX attached — shared by the user-facing run
 * (wrapped in progress above) and by a session's silent refresh, so the two can
 * never disagree about *what* is harvested.
 */
async function harvestModel(
  symbols: SymbolSource,
  target: Target,
  options: HarvestOptions,
): Promise<UmlModel> {
  // `lsp-uml.signatures` is read here, fresh, and passed *in*: src/harvest is
  // settings-free by contract (src/harvest/ports.ts, decisions/15).
  const withSettings: HarvestOptions = { ...options, signatures: signatureLookup() };
  return target.scope.kind === 'file' && target.scope.uri !== undefined
    ? symbols.harvestDocument(target.scope.uri, withSettings)
    : symbols.harvestScope(target.scope, withSettings);
}

// ---------------------------------------------------------------------------
// Reporting
// ---------------------------------------------------------------------------

function logRun(
  log: vscode.OutputChannel,
  target: Target,
  model: UmlModel,
  cancelled: boolean,
): void {
  log.appendLine(
    `[${model.meta.generatedAt}] ${target.scope.kind} ${target.title}: ` +
      `${model.entities.length} entities, ${model.relationships.length} relationships` +
      (cancelled ? ' (cancelled)' : ''),
  );
  for (const note of model.meta.notes ?? []) {
    log.appendLine(`  - ${note}`);
  }
}

function describeError(error: unknown): string {
  if (error instanceof Error) {
    return error.stack ?? `${error.name}: ${error.message}`;
  }
  return String(error);
}
