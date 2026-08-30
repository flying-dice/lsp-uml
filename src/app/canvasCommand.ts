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

import type { HarvestOptions, SymbolSource, UmlModel } from '../ir';
import { contributingUrisOfModel, mergeModels, parseEntityId } from '../ir';
import type { CanvasHost } from './canvasHost';
import type { RefreshOutcome, RefreshRequest } from './diagramSession';
import type { HarvestTarget } from './harvestTarget';
import { resolveHarvestTarget } from './harvestTarget';
import { refreshOnSaveEnabled } from './liveUpdate';
import { signatureLookup } from './settings';

export interface CanvasCommandDeps {
  readonly symbols: SymbolSource;
  /**
   * The canvas, its single session and the memory of what has been expanded on
   * it — behind one owner (./canvasHost.ts).
   *
   * This use case is a *client* of the canvas, not its owner: the sequence
   * command draws on the same panel, and before card 31 both of them kept a
   * private "what the canvas is showing" that the other silently invalidated.
   * Everything this command needs to know about the canvas it now asks the host,
   * which cannot answer with a diagram that has been painted over.
   */
  readonly canvas: CanvasHost;
  /** The `LSP UML` output channel; owned and disposed by the composition root. */
  readonly log: vscode.OutputChannel;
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
}

export function createCanvasCommand(deps: CanvasCommandDeps): CanvasCommand {
  async function run(resource?: vscode.Uri): Promise<void> {
    const target = await resolveHarvestTarget(resource);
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
      // The port contracts not to reject (src/ir/ports.ts:32-36), so this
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

    present(target, model);
  }

  /**
   * Hand the model to the canvas and tie it to the files it came from
   * (boards/project-backlog/23).
   *
   * Everything about staleness, debouncing, pinning and the status bar is
   * already in `createDiagramSession`; this supplies only the one thing it
   * cannot know — how to run this harvest again. The panel, the session id, the
   * target adapter and the reset of the expansion memory are all the host's
   * (./canvasHost.ts): a fresh `present` *is* a new diagram, so the files the
   * user expanded into the previous one go with it.
   */
  function present(target: HarvestTarget, model: UmlModel): void {
    deps.canvas.present(
      { kind: 'class', title: target.title, model, sourceUri: target.scope.uri },
      {
        kind: 'class',
        title: canvasTitle(target),
        contributingUris: contributingUrisOfModel(model),
        scope: target.scope,
        refreshOnSave: refreshOnSaveEnabled,
        regenerate: (request) => regenerateFor(target, request),
        log: (line) => {
          deps.log.appendLine(line);
        },
      },
    );
  }

  /**
   * A refresh is the same harvest as the original run, plus whatever the user
   * expanded since — re-derived from the same `HarvestTarget`, so a live canvas can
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
  async function regenerateFor(target: HarvestTarget, request: RefreshRequest): Promise<RefreshOutcome> {
    let model: UmlModel;
    try {
      model = await harvestModel(deps.symbols, target, { cancellation: request.cancellation });
      for (const uri of deps.canvas.memory.expandedUris) {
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

    // Recorded, not pushed: the session pushes the payload below through its own
    // target (./canvasHost.ts).
    deps.canvas.record({ kind: 'class', title: target.title, model, sourceUri: target.scope.uri });
    return {
      status: 'ok',
      payload: { kind: 'model', model },
      contributingUris: contributingUrisOfModel(model),
    };
  }

  async function expand(entityId: string): Promise<void> {
    // `model` is `undefined` unless a *class* diagram is the thing on screen —
    // which is the point of the host owning the slot. Merging harvested types
    // into a sequence diagram the user is looking at would be nonsense, and
    // before card 31 it was reachable.
    const opened = deps.canvas.model;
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

    // Remembered so the next refresh re-harvests it (CanvasHost.memory).
    deps.canvas.memory.rememberUri(parsed.uri);
    deps.canvas.update({ ...opened, model: merged });
  }

  return { run, expand };
}


// ---------------------------------------------------------------------------
// The harvest, wrapped in progress + cancellation
// ---------------------------------------------------------------------------

async function harvest(
  symbols: SymbolSource,
  target: HarvestTarget,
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
  target: HarvestTarget,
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
function canvasTitle(target: HarvestTarget): string {
  return `Canvas — ${target.title}`;
}

function logRun(
  log: vscode.OutputChannel,
  target: HarvestTarget,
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
