import * as vscode from 'vscode';

import type {
  DiagramSessionSnapshot,
  GeneratedDiagram,
  GeneratedSequenceDiagram,
  OpenedCanvas,
  OpenedSequenceCanvas,
  OpenedThreeView,
  PlantumlDiagram,
  ResolveSavePath,
} from './app';
import {
  createCanvasCommand,
  createClassDiagramCommand,
  createDiagramSessionRegistry,
  createExportCommand,
  createLiveUpdate,
  createSequenceDiagramCommand,
  createThreeViewCommand,
  defaultRenderer,
  pngExportScale,
} from './app';
import { createCanvasPanel } from './canvas';
import { VscodeCallGraphSource, VscodeSymbolSource } from './harvest';
import type { SourceLocation } from './ir';
import { createPlantumlPreview } from './preview';
import { createThreePanel } from './three';

/**
 * What `activate` returns, and therefore what
 * `vscode.extensions.getExtension('jonathanturnock.lsp-uml').exports` is.
 *
 * It exists for the end-to-end suite (src/test/integration/commands.test.ts):
 * the extension host can see that a webview panel opened but not what is
 * inside it, so the command records the PlantUML it actually handed to the
 * preview and exposes it here. Read-only and deliberately tiny — this is a test
 * seam, not a public extension API.
 */
export interface LspUmlApi {
  readonly lastDiagram: GeneratedDiagram | undefined;
  /** The same seam for sequence diagrams (src/test/integration/sequenceCommand.test.ts). */
  readonly lastSequenceDiagram: GeneratedSequenceDiagram | undefined;
  /**
   * The same seam for the canvas (src/test/integration/canvas.test.ts). The
   * canvas is handed the whole `UmlModel` rather than rendered text, so this
   * exposes the model the panel is showing.
   */
  readonly lastCanvas: OpenedCanvas | undefined;
  /**
   * The same seam for a *sequence* diagram on the canvas
   * (boards/project-backlog/28, src/test/integration/canvasSequence.test.ts).
   * The canvas is handed the `CallGraph`, so this exposes the graph the panel
   * is drawing — expansions folded in.
   */
  readonly lastSequenceCanvas: OpenedSequenceCanvas | undefined;
  /**
   * The same seam for the experimental 3D system view
   * (boards/project-backlog/30, src/test/integration/threeView.test.ts). The
   * view is handed a `Scene3dModel` — finished sphere coordinates, relationship
   * lines and aggregated call-flow edges — so this exposes that, which is also
   * the only way an extension-host test can see what the webview was asked to
   * draw.
   */
  readonly lastThreeView: OpenedThreeView | undefined;
  /**
   * The live-update seam (src/test/integration/liveupdate.test.ts). Staleness,
   * pinning and the refresh count are host-side state with no UI the extension
   * host can read back — the panel title carries the indicator, but the
   * *reason* for it lives in the session.
   */
  readonly activeSession: DiagramSessionSnapshot | undefined;
  /**
   * The host end of the canvas's `expandEntity` message, exposed so
   * src/test/integration/canvasRender.test.ts can exercise it. The real caller
   * is the canvas panel's `onExpandEntity` handler below — a webview cannot be
   * driven from an extension-host test, so the use case is reached directly
   * instead of through a webview that is not there.
   */
  expandCanvasEntity(entityId: string): Promise<void>;
  /**
   * The host end of the canvas's `expandCall` message
   * (features/generate-sequence-diagram.feature, "Expanding depth from within
   * the diagram"), exposed for the same reason `expandCanvasEntity` is: the
   * real caller is the panel's `onExpandCall` handler below, and an
   * extension-host test cannot click inside a webview. The webview half — that
   * the affordance exists, that clicking it posts the message — is covered by
   * the Storybook play functions.
   */
  expandCanvasCall(callNodeId: string, location: SourceLocation): Promise<void>;
  /**
   * The export seam (boards/project-backlog/11,
   * src/test/integration/export.test.ts). `showSaveDialog` is a modal an
   * extension-host test cannot answer, so the file-choosing step is swappable;
   * everything either side of it — producing the bytes, naming the file,
   * writing it — is the same code the user's gesture runs.
   */
  useResolveSavePath(resolve: ResolveSavePath): () => void;
}

/**
 * Composition root — and nothing else.
 *
 * This is the only file that constructs adapters. It builds the driven side
 * (`VscodeSymbolSource` behind the `SymbolSource` port, the PlantUML preview
 * panel), hands them to the use case in `src/app/`, and registers the command
 * that drives it. It holds no UML logic: symbol mapping belongs in
 * src/harvest/, the model in src/ir/, diagram emission in src/render/*, and the
 * orchestration in src/app/. See .claude/skills/ddd-hexagonal/SKILL.md.
 */
export function activate(context: vscode.ExtensionContext): LspUmlApi {
  const log = vscode.window.createOutputChannel('LSP UML');
  context.subscriptions.push(log);

  const symbols = new VscodeSymbolSource();
  // A second driven port, not a second method on the first: a `CallGraph` is
  // not a `UmlModel` (decisions/08-sequence-call-model.md).
  const calls = new VscodeCallGraphSource();
  const preview = createPlantumlPreview(context); // pushes itself onto subscriptions
  // The second render target (decisions/04-canvas-ui-svelte-flow-shadcn.md). A
  // peer of the preview, not a replacement: the class-diagram command still
  // opens the PlantUML preview, and only `lsp-uml.openInCanvas` opens this one.
  //
  // The panel *forwards* "Expand Related Types" rather than acting on it: the
  // `SymbolSource` port belongs to the use case, and a delivery adapter must
  // not harvest (src/canvas/types.ts). Panel and use case are therefore
  // mutually referential, and this is the only place allowed to know both. The
  // closure runs long after `canvas` below is initialised.
  //
  // `onExpandCall` is the same arrangement for the sequence view (card 28):
  // walking call hierarchy belongs to the sequence use case, which owns the
  // `CallGraphSource` port.
  const canvasPanel = createCanvasPanel(context, {
    onExpandEntity: (entityId) => void canvas.expand(entityId),
    onExpandCall: (callNodeId, location) => void sequenceDiagram.expandCall(callNodeId, location),
  }); // pushes itself onto subscriptions
  // Live update (boards/project-backlog/08): the registry holds the diagram
  // sessions, and `liveUpdate` is the only thing listening to the workspace on
  // their behalf. Both are disposables; neither knows how to harvest.
  const sessions = createDiagramSessionRegistry();
  const liveUpdate = createLiveUpdate({ sessions, log });
  context.subscriptions.push(liveUpdate, sessions);

  const classDiagram = createClassDiagramCommand({ symbols, preview, log, sessions });
  const sequenceDiagram = createSequenceDiagramCommand({
    calls,
    preview,
    canvas: canvasPanel,
    log,
    sessions,
  });
  // Session-backed on the same terms as the preview (boards/project-backlog/23):
  // its own session id, so a canvas and a preview stay live side by side.
  const canvas = createCanvasCommand({ symbols, canvas: canvasPanel, log, sessions });
  // The experimental 3D system view (boards/project-backlog/30,
  // decisions/16-3d-system-view.md). A fourth delivery adapter with its own
  // webview bundle and its own tiny bridge — deliberately *not* reachable
  // through `lsp-uml.defaultRenderer`, which chooses between two peers, and
  // deliberately not adopted by a diagram session: re-running the command is
  // its refresh. Both ports are shared with the commands above rather than
  // duplicated.
  const threePanel = createThreePanel(context); // pushes itself onto subscriptions
  const threeView = createThreeViewCommand({ symbols, calls, view: threePanel, log });

  /**
   * Which diagram the preview is showing.
   *
   * One panel is shared by the class- and sequence-diagram commands, and
   * neither announces itself — so the *text on screen* is the discriminator.
   * Comparing against `preview.source` is exact, survives a session refresh
   * (which updates the same `lastDiagram`), and needs no extra bookkeeping in
   * either command.
   */
  const plantumlOnScreen = (): PlantumlDiagram | undefined => {
    const shown = preview.source;
    const candidates: (PlantumlDiagram | undefined)[] = [
      describeClassDiagram(classDiagram.lastDiagram),
      describeSequenceDiagram(sequenceDiagram.lastSequenceDiagram),
    ];
    return (
      candidates.find((candidate) => candidate !== undefined && candidate.source === shown) ??
      candidates.find((candidate) => candidate !== undefined)
    );
  };

  const exports = createExportCommand({
    preview,
    canvas: canvasPanel,
    plantuml: plantumlOnScreen,
    canvasDiagram: () => {
      const opened = canvas.lastCanvas;
      return opened === undefined
        ? undefined
        : { title: opened.title, model: opened.model, sourceUri: opened.sourceUri };
    },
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
    vscode.commands.registerCommand('lsp-uml.generateClassDiagram', (resource?: vscode.Uri) =>
      defaultRenderer() === 'canvas' ? canvas.run(resource) : classDiagram.run(resource),
    ),
    // Editor-only: a sequence diagram is about the callable under the *cursor*,
    // and the explorer has no cursor. The resource, when present, only says
    // which visible editor was clicked.
    //
    // `lsp-uml.defaultRenderer` steers this one too since card 28: the canvas
    // draws call graphs now (decisions/14-canvas-sequence-layout.md), so the
    // "sequence is PlantUML-only" limit the setting used to carry is gone.
    vscode.commands.registerCommand('lsp-uml.generateSequenceDiagram', (resource?: vscode.Uri) =>
      defaultRenderer() === 'canvas'
        ? sequenceDiagram.runOnCanvas(resource)
        : sequenceDiagram.run(resource),
    ),
    // Same harvest as the class diagram, delivered to the interactive canvas
    // instead of the PlantUML preview (boards/project-backlog/09). Explicit by
    // design: this one ignores `lsp-uml.defaultRenderer`, because the user has
    // just named the target.
    vscode.commands.registerCommand('lsp-uml.openInCanvas', (resource?: vscode.Uri) =>
      canvas.run(resource),
    ),
    // The 3D system view (boards/project-backlog/30). Explicit like
    // `openInCanvas`: `lsp-uml.defaultRenderer` picks between the two peer
    // renderers, and an experiment is not a peer — the user has to name it.
    vscode.commands.registerCommand('lsp-uml.open3dView', (resource?: vscode.Uri) =>
      threeView.run(resource),
    ),
    // Export (boards/project-backlog/11). `format` is optional — the palette
    // passes nothing and gets a quick pick; a keybinding or a test can pass
    // 'svg' | 'png' | 'puml' and skip it.
    vscode.commands.registerCommand('lsp-uml.exportDiagram', (format?: unknown) =>
      exports.run(format),
    ),
    vscode.commands.registerCommand('lsp-uml.savePlantumlSource', () =>
      exports.savePlantumlSource(),
    ),
    // Live update: both act on the diagram currently in the preview panel, so
    // neither takes a resource argument.
    vscode.commands.registerCommand('lsp-uml.refreshDiagram', () => liveUpdate.refreshDiagram()),
    vscode.commands.registerCommand('lsp-uml.togglePinDiagram', () =>
      liveUpdate.togglePinDiagram(),
    ),
  );

  return {
    get lastDiagram() {
      return classDiagram.lastDiagram;
    },
    get lastSequenceDiagram() {
      return sequenceDiagram.lastSequenceDiagram;
    },
    get lastCanvas() {
      return canvas.lastCanvas;
    },
    get lastSequenceCanvas() {
      return sequenceDiagram.lastSequenceCanvas;
    },
    get lastThreeView() {
      return threeView.lastThreeView;
    },
    expandCanvasEntity: (entityId: string) => canvas.expand(entityId),
    expandCanvasCall: (callNodeId: string, location: SourceLocation) =>
      sequenceDiagram.expandCall(callNodeId, location),
    useResolveSavePath: (resolve: ResolveSavePath) => exports.useResolveSavePath(resolve),
    get activeSession() {
      return sessions.active?.snapshot();
    },
  };
}

/** `GeneratedDiagram` → the export use case's vocabulary. */
function describeClassDiagram(diagram: GeneratedDiagram | undefined): PlantumlDiagram | undefined {
  return diagram === undefined
    ? undefined
    : {
        kind: 'class',
        title: diagram.title,
        source: diagram.source,
        sourceUri: diagram.sourceUri,
      };
}

function describeSequenceDiagram(
  diagram: GeneratedSequenceDiagram | undefined,
): PlantumlDiagram | undefined {
  return diagram === undefined
    ? undefined
    : {
        kind: 'sequence',
        title: diagram.title,
        source: diagram.source,
        sourceUri: diagram.sourceUri,
      };
}

export function deactivate(): void {
  // Nothing to tear down beyond context.subscriptions.
}
