import * as vscode from 'vscode';

import type { GeneratedDiagram } from './app';
import { createClassDiagramCommand } from './app';
import { VscodeSymbolSource } from './harvest';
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
  const preview = createPlantumlPreview(context); // pushes itself onto subscriptions
  const classDiagram = createClassDiagramCommand({ symbols, preview, log });

  context.subscriptions.push(
    // The explorer and editor context menus pass the clicked resource; the
    // command palette passes nothing, and the use case falls back to the
    // active editor. Returning the promise lets callers (and tests) await the
    // whole harvest-render-show sequence.
    vscode.commands.registerCommand('lsp-uml.generateClassDiagram', (resource?: vscode.Uri) =>
      classDiagram.run(resource),
    ),
  );

  return {
    get lastDiagram() {
      return classDiagram.lastDiagram;
    },
  };
}

export function deactivate(): void {
  // Nothing to tear down beyond context.subscriptions.
}
