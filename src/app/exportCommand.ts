/**
 * The export use case: take the diagram out of the editor
 * (boards/project-backlog/11, features/export.feature).
 *
 * Three steps, and after card 31 (SRP 0.45) three modules:
 *
 * 1. **Which format?** — here. A quick pick, unless the caller named one.
 * 2. **What are the bytes?** — `./exportArtifacts.ts`. Which view is active,
 *    the webview round trip that gets a picture out of it, and the one format
 *    (`.puml`) the host can produce without asking anyone.
 * 3. **Where do they go?** — `./exportSave.ts`. The proposed name and
 *    directory, the (injectable) save dialog, the write, and the memory of
 *    where the last one went.
 *
 * They used to be one factory. The two halves it fused change for different
 * reasons — a new render target versus a change in how files are proposed — and
 * need different collaborators (the panels versus a memento and the
 * filesystem). What is left here is the sequence, which is the only thing a use
 * case should be.
 */

import * as vscode from 'vscode';

import type { ArtifactSourceDeps, ExportFormat } from './exportArtifacts';
import { createArtifactSource, isExportFormat } from './exportArtifacts';
import type { ExportMemento, ResolveSavePath } from './exportSave';
import { createSavePipeline } from './exportSave';

export interface ExportDeps extends ArtifactSourceDeps {
  /** `context.workspaceState` — remembers the last directory the user chose. */
  readonly memento: ExportMemento;
}

export interface ExportCommand {
  /**
   * The `lsp-uml.exportDiagram` handler. `format` is what a caller (or a test)
   * passes as the command's first argument; absent means "ask".
   */
  run(format?: unknown): Promise<void>;
  /** The `lsp-uml.savePlantumlSource` handler — `run('puml')` by another name. */
  savePlantumlSource(): Promise<void>;
  /**
   * Swap the save-dialog step. Returns a function that puts the real one back.
   * See {@link SavePipeline.useResolveSavePath}.
   */
  useResolveSavePath(resolve: ResolveSavePath): () => void;
}

export function createExportCommand(deps: ExportDeps): ExportCommand {
  const artifacts = createArtifactSource(deps);
  const saves = createSavePipeline({ memento: deps.memento, log: deps.log });

  async function run(format?: unknown): Promise<void> {
    const chosen = isExportFormat(format) ? format : await pickFormat();
    if (chosen === undefined) {
      return;
    }

    const artifact = await artifacts.produce(chosen);
    if (artifact === undefined) {
      // `produce` has already told the user why: no diagram open, a view that
      // returned no image, or nothing to save.
      return;
    }

    await saves.save(artifact);
  }

  async function pickFormat(): Promise<ExportFormat | undefined> {
    const items: (vscode.QuickPickItem & { format: ExportFormat })[] = [
      {
        format: 'svg',
        label: '$(file-media) SVG',
        detail: 'Vector image of the diagram exactly as it is rendered',
      },
      {
        format: 'png',
        label: '$(device-camera) PNG',
        detail: `Raster image at ${deps.pngScale()}× (lsp-uml.export.pngScale)`,
      },
      {
        format: 'puml',
        label: '$(file-code) PlantUML source (.puml)',
        detail: 'The diagram as portable text',
      },
    ];
    const picked = await vscode.window.showQuickPick(items, {
      title: 'Export Diagram',
      placeHolder: 'Choose a format',
    });
    return picked?.format;
  }

  return {
    run,
    savePlantumlSource: () => run('puml'),
    useResolveSavePath: (resolve: ResolveSavePath) => saves.useResolveSavePath(resolve),
  };
}
