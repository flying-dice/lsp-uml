import * as vscode from 'vscode';

import type { GeneratedDiagram, GeneratedSequenceDiagram, OpenedCanvas } from './app';
import {
  createCanvasCommand,
  createClassDiagramCommand,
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
  const canvasPanel = createCanvasPanel(context); // pushes itself onto subscriptions
  const classDiagram = createClassDiagramCommand({ symbols, preview, log });
  const sequenceDiagram = createSequenceDiagramCommand({ calls, preview, log });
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
  };
}

export function deactivate(): void {
  // Nothing to tear down beyond context.subscriptions.
}
