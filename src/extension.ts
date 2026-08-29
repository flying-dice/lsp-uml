import * as vscode from 'vscode';

import type {
  DiagramSessionSnapshot,
  GeneratedDiagram,
  GeneratedSequenceDiagram,
  OpenedCanvas,
} from './app';
import {
  createCanvasCommand,
  createClassDiagramCommand,
  createDiagramSessionRegistry,
  createLiveUpdate,
  createSequenceDiagramCommand,
} from './app';
import { createCanvasPanel } from './canvas';
import { VscodeCallGraphSource, VscodeSymbolSource } from './harvest';
import { createPlantumlPreview } from './preview';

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
  const canvasPanel = createCanvasPanel(context, {
    onExpandEntity: (entityId) => void canvas.expand(entityId),
  }); // pushes itself onto subscriptions
  // Live update (boards/project-backlog/08): the registry holds the diagram
  // sessions, and `liveUpdate` is the only thing listening to the workspace on
  // their behalf. Both are disposables; neither knows how to harvest.
  const sessions = createDiagramSessionRegistry();
  const liveUpdate = createLiveUpdate({ sessions, log });
  context.subscriptions.push(liveUpdate, sessions);

  const classDiagram = createClassDiagramCommand({ symbols, preview, log, sessions });
  const sequenceDiagram = createSequenceDiagramCommand({ calls, preview, log, sessions });
  // The canvas is not session-backed yet: card 08 is scoped to the PlantUML
  // preview, and the canvas target adapter is the parallel card's to write
  // (src/app/diagramSession.ts, "The target seam").
  const canvas = createCanvasCommand({ symbols, canvas: canvasPanel, log });

  context.subscriptions.push(
    // The explorer and editor context menus pass the clicked resource; the
    // command palette passes nothing, and the use case falls back to the
    // active editor. Returning the promise lets callers (and tests) await the
    // whole harvest-render-show sequence.
    vscode.commands.registerCommand('lsp-uml.generateClassDiagram', (resource?: vscode.Uri) =>
      classDiagram.run(resource),
    ),
    // Editor-only: a sequence diagram is about the callable under the *cursor*,
    // and the explorer has no cursor. The resource, when present, only says
    // which visible editor was clicked.
    vscode.commands.registerCommand('lsp-uml.generateSequenceDiagram', (resource?: vscode.Uri) =>
      sequenceDiagram.run(resource),
    ),
    // Same harvest as the class diagram, delivered to the interactive canvas
    // instead of the PlantUML preview (boards/project-backlog/09).
    vscode.commands.registerCommand('lsp-uml.openInCanvas', (resource?: vscode.Uri) =>
      canvas.run(resource),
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
    expandCanvasEntity: (entityId: string) => canvas.expand(entityId),
    get activeSession() {
      return sessions.active?.snapshot();
    },
  };
}

export function deactivate(): void {
  // Nothing to tear down beyond context.subscriptions.
}
