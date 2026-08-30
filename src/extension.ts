import * as vscode from 'vscode';

import {
  COMMAND_IDS,
  createActivityDiagramCommand,
  createCanvasCommand,
  createCanvasHost,
  createClassDiagramCommand,
  createDiagramSessionRegistry,
  createExportCommand,
  createLiveUpdate,
  createPreviewHost,
  createSequenceCanvasCommand,
  createSequenceDiagramCommand,
  createSequenceHarvest,
  createThreeViewCommand,
  createUseCaseDiagramCommand,
  defaultRenderer,
  pngExportScale,
} from './app';
import { createCanvasPanel } from './canvas';
import { VscodeCallGraphSource, VscodeSymbolSource, VscodeUseCaseSource } from './harvest';
import { createPlantumlPreview } from './preview';
import { createThreePanel } from './three';
import type { LspUmlTestApi } from './testApi';
import { createTestSeam } from './testApi';

/**
 * What `activate` returns, and therefore what
 * `vscode.extensions.getExtension('jonathanturnock.lsp-uml').exports` is.
 *
 * **This extension has no public API.** It contributes commands, menus and
 * settings; nothing outside it is meant to call into it, and nothing does.
 *
 * What activation returns is a *test seam*, and card 31 made that structural
 * rather than merely documented: everything lives under {@link LspUmlApi.__test}
 * so that "public surface" and "seam" cannot be confused at a call site. The
 * eight members had grown into a mix of read-only observations and behaviour —
 * one of them (`useResolveSavePath`) swaps a live collaborator at run time —
 * which is fine for a seam and would be alarming for an API.
 */
export interface LspUmlApi {
  /**
   * The extension-host test seam. Not API: no compatibility is promised, and
   * production code must never reach for it. Its shape and its reasons live in
   * `./testApi.ts`, so this file stays composition and nothing else.
   */
  readonly __test: LspUmlTestApi;
}

export type { LspUmlTestApi } from './testApi';

/**
 * Composition root — and nothing else.
 *
 * This is the only file that constructs adapters. It builds the driven side
 * (`VscodeSymbolSource` behind the `SymbolSource` port, the PlantUML preview
 * panel), hands them to the use cases in `src/app/`, and registers the commands
 * that drive them. It holds no UML logic: symbol mapping belongs in
 * src/harvest/, the model in src/ir/, diagram emission in src/render/*, and the
 * orchestration in src/app/. See .claude/skills/ddd-hexagonal/SKILL.md.
 *
 * ## What card 31 took out of here
 *
 * Three things had leaked in, all of them decisions rather than wiring:
 *
 * - **"Which diagram is in the preview?"** was answered by comparing each
 *   command's PlantUML text against `preview.source`. Identity by string
 *   equality. It is now `previewHost.onScreen`, which is *told* what the panel
 *   was handed (src/app/previewHost.ts).
 * - **Two mapper functions** translating each command's record into the export
 *   command's vocabulary, plus a closure hard-coding "the canvas shows a
 *   `UmlModel`" — which stopped being true when card 28 taught the canvas to
 *   draw call graphs. The hosts' descriptors are tagged unions that already
 *   *are* the export command's vocabulary, so all three are gone.
 * - **Two panel handlers closing over `const`s declared further down.** They
 *   worked because a webview message arrives long after activation returns, but
 *   the failure mode was a `ReferenceError` from the temporal dead zone — a
 *   crash with no obvious cause, one reordering away. They are wired by an
 *   explicit `setHandlers` call after both use cases exist (src/canvas/types.ts).
 */
export function activate(context: vscode.ExtensionContext): LspUmlApi {
  const log = vscode.window.createOutputChannel('LSP UML');
  context.subscriptions.push(log);

  const symbols = new VscodeSymbolSource();
  // A second driven port, not a second method on the first: a `CallGraph` is
  // not a `UmlModel` (decisions/08-sequence-call-model.md).
  const calls = new VscodeCallGraphSource();
  // A third driven port, for the third question (decisions/17). It walks the
  // same call hierarchy as `calls` but in the opposite direction and over a
  // folder rather than a cursor, which is a different contract, not a flag.
  const useCases = new VscodeUseCaseSource();

  // ---- Delivery adapters. Each pushes itself onto context.subscriptions. ----
  const previewPanel = createPlantumlPreview(context);
  // The second render target (decisions/04-canvas-ui-svelte-flow-shadcn.md). A
  // peer of the preview, not a replacement.
  const canvasPanel = createCanvasPanel(context);
  // The experimental 3D system view (boards/project-backlog/30,
  // decisions/16-3d-system-view.md). A fourth delivery adapter with its own
  // webview bundle and its own tiny bridge — deliberately *not* reachable
  // through `lsp-uml.defaultRenderer`, which chooses between two peers, and
  // deliberately not adopted by a diagram session: re-running the command is
  // its refresh. Both ports are shared with the commands below rather than
  // duplicated.
  const threePanel = createThreePanel(context);

  // ---- Session plumbing (boards/project-backlog/08) ----
  // The registry holds the diagram sessions, and `liveUpdate` is the only thing
  // listening to the workspace on their behalf. Both are disposables; neither
  // knows how to harvest.
  const sessions = createDiagramSessionRegistry();
  const liveUpdate = createLiveUpdate({ sessions, log });
  context.subscriptions.push(liveUpdate, sessions);

  // ---- One owner per panel (card 31) ----
  // Each host owns its panel handle, its single session slot, and the tagged
  // record of what that panel was last handed. Two use cases draw on each of
  // these panels; none of them owns one.
  const preview = createPreviewHost({ preview: previewPanel, sessions });
  const canvas = createCanvasHost({ canvas: canvasPanel, sessions });

  // ---- Use cases ----
  const classDiagram = createClassDiagramCommand({ symbols, preview, log });
  const canvasDiagram = createCanvasCommand({ symbols, canvas, log });
  // One walk, two deliveries (card 31): the shared resolve-and-harvest step is
  // constructed once so both targets answer a failed walk in the same voice.
  const sequenceHarvest = createSequenceHarvest({ calls, log });
  const sequenceDiagram = createSequenceDiagramCommand({
    calls,
    harvest: sequenceHarvest,
    preview,
    log,
  });
  const sequenceCanvas = createSequenceCanvasCommand({
    calls,
    harvest: sequenceHarvest,
    canvas,
    log,
  });
  // The third client of that same walk (boards/project-backlog/35,
  // decisions/18-call-flow-activity-view.md). Preview-only: an activity diagram
  // has no canvas layout, so `lsp-uml.defaultRenderer` does not steer it.
  const activityDiagram = createActivityDiagramCommand({
    calls,
    harvest: sequenceHarvest,
    preview,
    log,
  });
  // Folder-scoped like the class diagram, and preview-only: a use-case view has
  // no canvas layout, so `lsp-uml.defaultRenderer` does not steer it
  // (decisions/17-derived-use-case-view.md).
  const useCaseDiagram = createUseCaseDiagramCommand({ useCases, preview, log });
  const threeView = createThreeViewCommand({ symbols, calls, view: threePanel, log });

  // The panel *forwards* "Expand Related Types" rather than acting on it: the
  // `SymbolSource` port belongs to the use case, and a delivery adapter must
  // not harvest (src/canvas/types.ts). Panel and use case are therefore mutually
  // referential, and this is the only place allowed to know both.
  //
  // Bound *here*, after both use cases exist, rather than in the panel's
  // constructor call. The old arrangement passed closures over `const`s that
  // were declared thirty lines further down and relied on a webview message
  // never arriving before activation finished — true today, and a
  // `ReferenceError` from the temporal dead zone the day it is not.
  canvasPanel.setHandlers({
    onExpandEntity: (entityId) => void canvasDiagram.expand(entityId),
    onExpandCall: (callNodeId, location) => void sequenceCanvas.expandCall(callNodeId, location),
  });

  const exports = createExportCommand({
    preview: previewPanel,
    canvas: canvasPanel,
    // Identity comes from the hosts, which recorded what they were handed. Both
    // descriptors are tagged unions that already carry `kind`, `title`,
    // `sourceUri` — the export command's own vocabulary — so nothing is mapped
    // here and nothing is guessed from rendered text.
    plantuml: () => preview.onScreen,
    canvasDiagram: () => canvas.model,
    pngScale: pngExportScale,
    log,
    memento: context.workspaceState,
  });

  context.subscriptions.push(
    // The explorer and editor context menus pass the clicked resource; the
    // command palette passes nothing, and the use case falls back to the
    // active editor. Returning the promise lets callers (and tests) await the
    // whole harvest-render-show sequence.
    //
    // `lsp-uml.defaultRenderer` is honoured *here*, in the composition root,
    // rather than inside either use case: choosing which use case a gesture
    // runs is precisely what a composition root is for, and it keeps both
    // commands ignorant of the other's existence
    // (features/render-targets.feature, boards/project-backlog/23).
    vscode.commands.registerCommand(COMMAND_IDS.generateClassDiagram, (resource?: vscode.Uri) =>
      defaultRenderer() === 'canvas' ? canvasDiagram.run(resource) : classDiagram.run(resource),
    ),
    // Editor-only: a sequence diagram is about the callable under the *cursor*,
    // and the explorer has no cursor. The resource, when present, only says
    // which visible editor was clicked.
    //
    // `lsp-uml.defaultRenderer` steers this one too since card 28: the canvas
    // draws call graphs now (decisions/14-canvas-sequence-layout.md), so the
    // "sequence is PlantUML-only" limit the setting used to carry is gone.
    vscode.commands.registerCommand(COMMAND_IDS.generateSequenceDiagram, (resource?: vscode.Uri) =>
      defaultRenderer() === 'canvas' ? sequenceCanvas.run(resource) : sequenceDiagram.run(resource),
    ),
    // Editor-only for the same reason as the sequence command: the target is the
    // callable under the cursor. Unsteered by `lsp-uml.defaultRenderer` — that
    // setting picks between two peer renderers and the activity view has only
    // one (decisions/18-call-flow-activity-view.md).
    vscode.commands.registerCommand(COMMAND_IDS.generateActivityDiagram, (resource?: vscode.Uri) =>
      activityDiagram.run(resource),
    ),
    // Explorer-first: a boundary is a *place in the tree*, so the gesture this
    // is designed for is right-clicking a folder. The palette passes nothing and
    // the use case falls back to the active editor's folder
    // (boards/project-backlog/34). Unsteered by `lsp-uml.defaultRenderer` for
    // the same reason the activity view is — there is only one renderer for it.
    vscode.commands.registerCommand(COMMAND_IDS.generateUseCaseDiagram, (resource?: vscode.Uri) =>
      useCaseDiagram.run(resource),
    ),
    // Same harvest as the class diagram, delivered to the interactive canvas
    // instead of the PlantUML preview (boards/project-backlog/09). Explicit by
    // design: this one ignores `lsp-uml.defaultRenderer`, because the user has
    // just named the target.
    vscode.commands.registerCommand(COMMAND_IDS.openInCanvas, (resource?: vscode.Uri) =>
      canvasDiagram.run(resource),
    ),
    // The 3D system view (boards/project-backlog/30). Explicit like
    // `openInCanvas`: `lsp-uml.defaultRenderer` picks between the two peer
    // renderers, and an experiment is not a peer — the user has to name it.
    vscode.commands.registerCommand(COMMAND_IDS.open3dView, (resource?: vscode.Uri) =>
      threeView.run(resource),
    ),
    // Export (boards/project-backlog/11). `format` is optional — the palette
    // passes nothing and gets a quick pick; a keybinding or a test can pass
    // 'svg' | 'png' | 'puml' and skip it.
    vscode.commands.registerCommand(COMMAND_IDS.exportDiagram, (format?: unknown) =>
      exports.run(format),
    ),
    vscode.commands.registerCommand(COMMAND_IDS.savePlantumlSource, () =>
      exports.savePlantumlSource(),
    ),
    // Live update: both act on the diagram currently in the preview panel, so
    // neither takes a resource argument.
    vscode.commands.registerCommand(COMMAND_IDS.refreshDiagram, () => liveUpdate.refreshDiagram()),
    vscode.commands.registerCommand(COMMAND_IDS.togglePinDiagram, () =>
      liveUpdate.togglePinDiagram(),
    ),
  );

  return {
    __test: createTestSeam({
      preview,
      canvas,
      canvasDiagram,
      sequenceCanvas,
      threeView,
      exports,
      sessions,
    }),
  };
}

export function deactivate(): void {
  // Nothing to tear down beyond context.subscriptions.
}
