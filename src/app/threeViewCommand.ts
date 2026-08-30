/**
 * The "3D system view" use case — one user gesture, end to end
 * (boards/project-backlog/30, decisions/16-3d-system-view.md).
 *
 * A sibling of `./canvasCommand.ts`, not a flag on it. The first half is
 * deliberately the same shape — resolve what the user pointed at, harvest it
 * under a cancellable progress notification, log the run and its caveats — and
 * then it does the one thing no other command does: a **bounded second pass**
 * over the call-hierarchy provider, so the scene has flow edges to draw.
 *
 * ## The second pass, and why it is capped where it is
 *
 * A class diagram is one `SymbolSource` call. Call flow is not: it is one
 * `prepareCallHierarchy` + `provideOutgoingCalls` round trip *per method*. On a
 * folder of forty classes with fifteen methods each, an uncapped pass is six
 * hundred round trips through a language server that is a single process — which
 * on jdtls is minutes, not seconds.
 *
 * So decision 16 fixes two bounds and this module enforces them:
 *
 * - **{@link ROOT_CAP} roots**, taken in model order — entities as harvested,
 *   their method and constructor members in declaration order. Deterministic,
 *   and biased towards the top of the scope the user actually pointed at.
 * - **depth 1** — "the calls this method makes". Deeper walks would multiply the
 *   cost for edges that mostly duplicate ones another root already produced,
 *   because every callee at depth 2 is itself a method of an entity in scope and
 *   is very likely a root in its own right.
 *
 * Every cap that bites is written into the scene's notes and shown in the
 * view's legend, so a sparse picture reads as "the walk stopped here" rather
 * than as "this system makes no calls" — the same rule
 * `decisions/08-sequence-call-model.md` applies to truncation.
 *
 * Nothing here reaches for a provider command: the `CallGraphSource` port does
 * that (CLAUDE.md boundary 2), and it already carries this repo's retry and
 * concurrency bounds.
 *
 * ## No session
 *
 * Unlike the canvas and the preview, a 3D view is not adopted by a
 * `DiagramSession`: saving a contributing file does not re-harvest it, and
 * neither **Refresh Diagram** nor **Pin** applies. Re-running the command is the
 * refresh. Deferred rather than rejected — see decision 16, "No sessions, no
 * live update".
 */

import * as vscode from 'vscode';

import type {
  CallBudget,
  CallGraph,
  CallGraphSource,
  HarvestOptions,
  Scene3dModel,
  SymbolSource,
  UmlModel,
} from '../ir';
import { buildScene3dModel } from '../ir';
import { CALL_DEPTH, ROOT_CAP, emptyCallBudget, sampleCallFlows } from './callFlowPass';
import type { ThreePanel } from '../three';
import type { HarvestTarget } from './harvestTarget';
import { resolveHarvestTarget } from './harvestTarget';
import { signatureLookup } from './settings';

/**
 * The bounds of the call pass live with the pass itself
 * (./callFlowPass.ts). Re-exported because they are part of what card 30's
 * end-to-end suite asserts against and because decision 16 names them.
 */
export { CALL_DEPTH, ROOT_CAP };

export interface ThreeViewCommandDeps {
  readonly symbols: SymbolSource;
  /**
   * The same port the sequence-diagram use case owns. Shared rather than
   * duplicated: "walk outgoing calls from this position" is exactly one
   * capability, whoever is asking (decisions/08).
   */
  readonly calls: CallGraphSource;
  readonly view: ThreePanel;
  /** The `LSP UML` output channel; owned and disposed by the composition root. */
  readonly log: vscode.OutputChannel;
}

/** What the last successful run handed to the 3D view. */
export interface OpenedThreeView {
  /** The panel title — the basename of the file or folder. */
  readonly title: string;
  readonly scene: Scene3dModel;
  /** The file or folder it was harvested from, as a URI string. */
  readonly sourceUri: string | undefined;
}

export interface ThreeViewCommand {
  /**
   * The `lsp-uml.open3dView` handler.
   *
   * `resource` is what VS Code passes from a context menu; absent — the command
   * palette — means "the active editor".
   *
   * Never rejects: every failure mode ends in a message the user can act on.
   */
  run(resource?: vscode.Uri): Promise<void>;
  /**
   * The most recent scene handed to the view, exposed through the extension's
   * activation API so the end-to-end suite can assert on what the command
   * actually produced (src/test/integration/threeView.test.ts).
   */
  readonly lastThreeView: OpenedThreeView | undefined;
}


export function createThreeViewCommand(deps: ThreeViewCommandDeps): ThreeViewCommand {
  let lastThreeView: OpenedThreeView | undefined;

  async function run(resource?: vscode.Uri): Promise<void> {
    const target = await resolveHarvestTarget(resource);
    if (target === undefined) {
      void vscode.window.showWarningMessage(
        'LSP UML: open a file, or right-click a file or folder in the Explorer, to open it in the 3D view.',
      );
      return;
    }

    let harvested: { model: UmlModel; graphs: CallGraph[]; budget: CallBudget; cancelled: boolean };
    try {
      harvested = await harvestScene(deps, target);
    } catch (error) {
      // Both ports contract not to reject (src/ir/ports.ts), so this is a
      // bug rather than a weak language server.
      deps.log.appendLine(`[error] 3d view ${target.title}: ${describeError(error)}`);
      void vscode.window
        .showErrorMessage(`LSP UML: could not open ${target.title} in the 3D view.`, 'Show Details')
        .then((choice) => {
          if (choice === 'Show Details') {
            deps.log.show(true);
          }
        });
      return;
    }

    if (harvested.cancelled) {
      vscode.window.setStatusBarMessage(`$(circle-slash) LSP UML: ${target.title} cancelled`, 5_000);
      return;
    }

    if (harvested.model.entities.length === 0) {
      // Nothing to draw. Leave any open view alone — replacing a useful scene
      // with an empty one loses the user's context for no gain.
      void vscode.window
        .showWarningMessage(`LSP UML: no types found in ${target.title}.`, 'Show Details')
        .then((choice) => {
          if (choice === 'Show Details') {
            deps.log.show(true);
          }
        });
      return;
    }

    const scene = buildScene3dModel(harvested.model, {
      callGraphs: harvested.graphs,
      callBudget: harvested.budget,
    });

    logRun(deps.log, target, scene);
    deps.view.show(scene, threeTitle(target));
    lastThreeView = { title: target.title, scene, sourceUri: target.scope.uri };
  }

  return {
    run,
    get lastThreeView() {
      return lastThreeView;
    },
  };
}


// ---------------------------------------------------------------------------
// The two passes, under one progress notification
// ---------------------------------------------------------------------------

/**
 * Structure first, then call flow — under one cancellable notification, because
 * from the user's side this is one gesture that takes a while.
 *
 * The two halves are reported differently on purpose. The symbol harvest knows
 * its total once files are enumerated and reports a percentage; the call pass
 * knows its total up front (the roots it selected) and reports "n of m", which
 * is the only honest number a call walk has (src/app/sequenceHarvest.ts makes
 * the same distinction). Splitting the bar between them is *this* function's
 * job — it is the only place that knows both passes share one notification —
 * which is exactly why `sampleCallFlows` reports counts rather than percentages.
 */
async function harvestScene(
  deps: ThreeViewCommandDeps,
  target: HarvestTarget,
): Promise<{ model: UmlModel; graphs: CallGraph[]; budget: CallBudget; cancelled: boolean }> {
  return vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: `LSP UML: building a 3D view of ${target.title}`,
      cancellable: true,
    },
    async (progress, token) => {
      let reported = 0;
      const options: HarvestOptions = {
        cancellation: token,
        // Read fresh and passed *in*: src/harvest never reads a setting of its
        // own (decisions/15).
        signatures: signatureLookup(),
        onProgress: ({ completed, total, label }) => {
          // Half the bar is the symbol harvest; the call pass owns the rest.
          const percent = total > 0 ? Math.min(50, Math.round((completed / total) * 50)) : 0;
          progress.report({ increment: percent - reported, message: label });
          reported = percent;
        },
      };

      const model =
        target.scope.kind === 'file' && target.scope.uri !== undefined
          ? await deps.symbols.harvestDocument(target.scope.uri, options)
          : await deps.symbols.harvestScope(target.scope, options);

      if (token.isCancellationRequested) {
        return { model, graphs: [], budget: emptyCallBudget(), cancelled: true };
      }

      const { graphs, budget } = await sampleCallFlows(deps, model, token, (done, total) => {
        const percent = 50 + Math.round((done / Math.max(1, total)) * 50);
        progress.report({
          increment: percent - reported,
          message: `outgoing calls ${done}/${total}`,
        });
        reported = percent;
      });

      return { model, graphs, budget, cancelled: token.isCancellationRequested };
    },
  );
}

/** The panel title. No `(stale)` / `(pinned)` suffix: the view has no session. */
function threeTitle(target: HarvestTarget): string {
  return `3D — ${target.title}`;
}

function logRun(log: vscode.OutputChannel, target: HarvestTarget, scene: Scene3dModel): void {
  const { callBudget } = scene.meta;
  log.appendLine(
    `[${scene.meta.generatedAt}] 3d view ${target.scope.kind} ${target.title}: ` +
      `${scene.spheres.length} spheres, ${scene.links.length} relationship lines, ` +
      `${scene.flows.length} call-flow edges from ${callBudget.rootsWalked} root(s) ` +
      `at depth ${callBudget.depth}` +
      (callBudget.rootsSkipped > 0 ? ` (${callBudget.rootsSkipped} roots not walked)` : ''),
  );
  for (const note of scene.meta.notes) {
    log.appendLine(`  - ${note}`);
  }
}

function describeError(error: unknown): string {
  if (error instanceof Error) {
    return error.stack ?? `${error.name}: ${error.message}`;
  }
  return String(error);
}
