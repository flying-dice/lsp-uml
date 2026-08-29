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

export interface CanvasCommandDeps {
  readonly symbols: SymbolSource;
  readonly canvas: CanvasPanel;
  /** The `LSP UML` output channel; owned and disposed by the composition root. */
  readonly log: vscode.OutputChannel;
}

/** What the last successful run handed to the canvas. */
export interface OpenedCanvas {
  /** The panel title — the basename of the file or folder. */
  readonly title: string;
  readonly model: UmlModel;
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

    deps.canvas.show(model, `Canvas — ${target.title}`);
    lastCanvas = { title: target.title, model };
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
      harvested = await deps.symbols.harvestDocument(parsed.uri);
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

    lastCanvas = { title: opened.title, model: merged };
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

      const model =
        target.scope.kind === 'file' && target.scope.uri !== undefined
          ? await symbols.harvestDocument(target.scope.uri, options)
          : await symbols.harvestScope(target.scope, options);

      return { model, cancelled: token.isCancellationRequested };
    },
  );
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
