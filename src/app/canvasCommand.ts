/**
 * The "open in canvas" use case: the same gesture as the class-diagram command,
 * delivered to the other render target.
 *
 * This is deliberately a *sibling* of `./classDiagramCommand.ts`, not a flag on
 * it. Card 09's brief is explicit that the class-diagram command's behaviour and
 * its default target do not change: `lsp-uml.generateClassDiagram` still opens
 * the PlantUML preview, and `lsp-uml.openInCanvas` opens the canvas. The
 * `lsp-uml.defaultRenderer` setting that would collapse the two
 * (features/render-targets.feature, "Default render target is a user setting")
 * stays unimplemented on purpose — it belongs with card 10's canvas renderer,
 * once the canvas is actually a peer of the preview rather than a scaffold.
 *
 * Everything up to the delivery step is the same shape as the class-diagram
 * command: resolve what the user pointed at, harvest it under a cancellable
 * progress notification, log the run and its caveats, and only then hand the
 * model to a panel. The duplication is small, visible, and honest; folding the
 * two together behind a "target" parameter would couple the two panels'
 * lifecycles before we know that the canvas wants the same one.
 *
 * ## Caveats
 *
 * Where the class-diagram command relies on `emitClassDiagram` to render
 * `meta.notes` into the picture, the canvas carries the whole `UmlModel` across
 * the bridge and shows the caveats in its own top bar (webview/canvas). The
 * output channel gets the full text either way.
 *
 * ## On-demand expansion (card 10)
 *
 * {@link CanvasCommand.expand} is the host end of the canvas's `expandEntity`
 * message — features/canvas-interaction.feature's "Pull in related types on
 * demand". It is here rather than in `src/canvas/` for a boundary reason: the
 * `SymbolSource` port is this use case's dependency, and a webview panel is a
 * delivery adapter that must not harvest. The panel forwards the id, this
 * decides what harvesting it means, and the enlarged model goes back out
 * through the same `CanvasPanel.update` any other model would use.
 *
 * "Related types" is deliberately read as "everything in the file that type was
 * declared in". An entity id is `<uri>#<qualifiedName>` (src/ir/model.ts:189-191),
 * so the file is already in hand, and a single-document harvest resolves the
 * supertypes, implementations and members that live alongside it. Chasing
 * individual relationship endpoints one at a time would be more precise and far
 * more provider round-trips, for a diagram the user is about to widen again
 * anyway.
 */

import * as vscode from 'vscode';

import type { CanvasPanel } from '../canvas';
import type { HarvestOptions, SymbolSource } from '../harvest';
import type { HarvestScope, UmlModel } from '../ir';
import { mergeModels, parseEntityId } from '../ir';
import { createCanvasTarget } from './canvasTarget';
import type { DiagramSessionRegistry, RefreshOutcome, RefreshRequest } from './diagramSession';
import {
  CANVAS_SESSION_ID,
  contributingUrisOfModel,
  createDiagramSession,
} from './diagramSession';
import { refreshOnSaveEnabled } from './liveUpdate';
import { signatureLookup } from './settings';

export interface CanvasCommandDeps {
  readonly symbols: SymbolSource;
  readonly canvas: CanvasPanel;
  /** The `LSP UML` output channel; owned and disposed by the composition root. */
  readonly log: vscode.OutputChannel;
  /**
   * Where the canvas's diagram session is registered
   * (boards/project-backlog/23). Sessions are keyed by *target*, so a canvas
   * session and a preview session coexist and both hear every save.
   */
  readonly sessions: DiagramSessionRegistry;
}

/** What the last successful run handed to the canvas. */
export interface OpenedCanvas {
  /** The panel title — the basename of the file or folder. */
  readonly title: string;
  readonly model: UmlModel;
  /** The file or folder it was harvested from, as a URI string. */
  readonly sourceUri: string | undefined;
}

export interface CanvasCommand {
  /**
   * The `lsp-uml.openInCanvas` handler.
   *
   * `resource` is what VS Code passes from a context menu; absent — the command
   * palette — means "the active editor".
   *
   * Never rejects: every failure mode ends in a message the user can act on.
   */
  run(resource?: vscode.Uri): Promise<void>;
  /**
   * Harvest the file behind `entityId` and merge what it finds into the model
   * the canvas is showing — the handler for the webview's `expandEntity`.
   *
   * A no-op when nothing has been opened on the canvas yet, or when `entityId`
   * is not a well-formed entity id. Never rejects, for the same reason `run`
   * does not: a weak language server is a sparser answer, not a failure.
   */
  expand(entityId: string): Promise<void>;
  /**
   * The most recent model handed to the canvas, exposed through the extension's
   * activation API so the end-to-end suite can assert on what the command
   * actually produced (src/test/integration/canvas.test.ts).
   */
  readonly lastCanvas: OpenedCanvas | undefined;
}

interface Target {
  readonly scope: HarvestScope;
  readonly title: string;
}

export function createCanvasCommand(deps: CanvasCommandDeps): CanvasCommand {
  let lastCanvas: OpenedCanvas | undefined;
  /**
   * Files the user pulled in with "Expand Related Types", so a refresh
   * re-harvests them too.
   *
   * Without this, the first save after an expansion would quietly shrink the
   * diagram back to its original scope — the user's exploration undone by a
   * `Cmd+S`. Reset on every fresh `run`, because that *is* a new diagram.
   */
  let expandedUris = new Set<string>();

  async function run(resource?: vscode.Uri): Promise<void> {
    const target = await resolveTarget(resource);
    if (target === undefined) {
      void vscode.window.showWarningMessage(
        'LSP UML: open a file, or right-click a file or folder in the Explorer, to open it on the canvas.',
      );
      return;
    }

    let model: UmlModel;
    let cancelled: boolean;
    try {
      ({ model, cancelled } = await harvest(deps.symbols, target));
    } catch (error) {
      // The port contracts not to reject (src/harvest/ports.ts:20-25), so this
      // is a bug rather than a weak language server.
      deps.log.appendLine(`[error] canvas ${target.title}: ${describeError(error)}`);
      void vscode.window
        .showErrorMessage(`LSP UML: could not open ${target.title} on the canvas.`, 'Show Details')
        .then((choice) => {
          if (choice === 'Show Details') {
            deps.log.show(true);
          }
        });
      return;
    }

    logRun(deps.log, target, model, cancelled);

    if (cancelled) {
      vscode.window.setStatusBarMessage(`$(circle-slash) LSP UML: ${target.title} cancelled`, 5_000);
      return;
    }

    if (model.entities.length === 0) {
      // Nothing to draw. Leave any open canvas alone — replacing a useful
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

    expandedUris = new Set();
    deps.canvas.show(model, canvasTitle(target));
    lastCanvas = { title: target.title, model, sourceUri: target.scope.uri };
    startSession(target, model);
  }

  /**
   * Tie the canvas to the files it came from (boards/project-backlog/23).
   *
   * Everything about staleness, debouncing, pinning and the status bar is
   * already in `createDiagramSession`; this only supplies the two things it
   * cannot know — how to run this harvest again, and where to push the answer.
   * The session's id is `CANVAS_SESSION_ID`, so it lives *alongside* a preview
   * session rather than replacing it: one panel, one session.
   */
  function startSession(target: Target, model: UmlModel): void {
    deps.sessions.adopt(
      createDiagramSession({
        id: CANVAS_SESSION_ID,
        kind: 'class',
        title: canvasTitle(target),
        target: createCanvasTarget(deps.canvas),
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
   * A refresh is the same harvest as the original run, plus whatever the user
   * expanded since — re-derived from the same `Target`, so a live canvas can
   * never drift into being a *different* diagram.
   *
   * No progress notification: a save every few seconds must not throw a dialog.
   * The status-bar item spins instead (src/app/liveUpdate.ts:85-97).
   *
   * The payload is the whole `UmlModel`. The session never diffs it and the
   * host never sends positions — keeping the user's layout across the refresh
   * is entirely the canvas's job, and it does it by pinning every id that
   * survived (webview/canvas/src/state.ts, `prunePositions` + `planLayout`).
   */
  async function regenerateFor(target: Target, request: RefreshRequest): Promise<RefreshOutcome> {
    let model: UmlModel;
    try {
      model = await harvestModel(deps.symbols, target, { cancellation: request.cancellation });
      for (const uri of expandedUris) {
        if (request.cancellation.isCancellationRequested) {
          return { status: 'cancelled' };
        }
        model = mergeModels(
          model,
          await deps.symbols.harvestDocument(uri, {
            cancellation: request.cancellation,
            signatures: signatureLookup(),
          }),
        );
      }
    } catch (error) {
      deps.log.appendLine(`[error] canvas refresh ${target.title}: ${describeError(error)}`);
      return { status: 'failed', detail: `could not re-harvest ${target.title}` };
    }

    if (request.cancellation.isCancellationRequested) {
      return { status: 'cancelled' };
    }

    logRun(deps.log, target, model, false);

    if (model.entities.length === 0) {
      return { status: 'empty', detail: `no types found in ${target.title}` };
    }

    lastCanvas = { title: target.title, model, sourceUri: target.scope.uri };
    return {
      status: 'ok',
      payload: { kind: 'model', model },
      contributingUris: contributingUrisOfModel(model),
    };
  }

  async function expand(entityId: string): Promise<void> {
    const opened = lastCanvas;
    if (opened === undefined) {
      return;
    }
    const parsed = parseEntityId(entityId);
    if (parsed === undefined) {
      deps.log.appendLine(`[warn] canvas expand: not an entity id: ${entityId}`);
      return;
    }

    let harvested: UmlModel;
    try {
      harvested = await deps.symbols.harvestDocument(parsed.uri, {
        signatures: signatureLookup(),
      });
    } catch (error) {
      deps.log.appendLine(`[error] canvas expand ${parsed.qualifiedName}: ${describeError(error)}`);
      return;
    }

    // `mergeModels` is a pure fold that keeps first-seen order (src/ir/model.ts:304-329),
    // which is what lets the webview pin every node it already has: the ids and
    // the order of the existing entities are untouched, so only the newcomers
    // need placing.
    const merged = mergeModels(opened.model, harvested);
    const added = merged.entities.length - opened.model.entities.length;
    deps.log.appendLine(
      `[${merged.meta.generatedAt}] canvas expand ${parsed.qualifiedName}: ` +
        `+${added} entities, ${merged.relationships.length} relationships total`,
    );

    // Remembered so the next refresh re-harvests it: see `expandedUris`.
    expandedUris.add(parsed.uri);
    lastCanvas = { title: opened.title, model: merged, sourceUri: opened.sourceUri };
    deps.canvas.update(merged);
  }

  return {
    run,
    expand,
    get lastCanvas() {
      return lastCanvas;
    },
  };
}

// ---------------------------------------------------------------------------
// Target resolution — same rules as the class-diagram command
// ---------------------------------------------------------------------------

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

async function harvest(
  symbols: SymbolSource,
  target: Target,
): Promise<{ model: UmlModel; cancelled: boolean }> {
  return vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: `LSP UML: harvesting ${target.title}`,
      cancellable: true,
    },
    async (progress, token) => {
      let reported = 0;
      const options: HarvestOptions = {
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
 * never disagree about *what* is harvested. The mirror of
 * src/app/classDiagramCommand.ts:341-349.
 */
async function harvestModel(
  symbols: SymbolSource,
  target: Target,
  options: HarvestOptions,
): Promise<UmlModel> {
  // Read fresh and passed *in*, exactly as in classDiagramCommand: src/harvest
  // never reads a setting of its own (decisions/15).
  const withSettings: HarvestOptions = { ...options, signatures: signatureLookup() };
  return target.scope.kind === 'file' && target.scope.uri !== undefined
    ? symbols.harvestDocument(target.scope.uri, withSettings)
    : symbols.harvestScope(target.scope, withSettings);
}

/** The panel title, before a session appends any `(stale)` / `(pinned)` suffix. */
function canvasTitle(target: Target): string {
  return `Canvas — ${target.title}`;
}

function logRun(
  log: vscode.OutputChannel,
  target: Target,
  model: UmlModel,
  cancelled: boolean,
): void {
  log.appendLine(
    `[${model.meta.generatedAt}] canvas ${target.scope.kind} ${target.title}: ` +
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
