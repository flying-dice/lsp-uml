/**
 * The save pipeline: where a finished artifact goes and how it gets there
 * (boards/project-backlog/11, features/export.feature).
 *
 * The other half of card 31's export split (SRP 0.45). `./exportArtifacts.ts`
 * produces bytes; this proposes a name and a directory, asks the user, writes
 * the file, and remembers where it went. It never asks a webview for anything
 * and never learns what a renderer is — its whole world is an
 * {@link ExportArtifact}, a memento and the filesystem.
 *
 * ## The save seam
 *
 * `showSaveDialog` cannot be driven from a test — there is no API to answer a
 * modal — so the file-choosing step is injected as {@link ResolveSavePath}
 * rather than called inline. The default implementation *is* `showSaveDialog`;
 * the integration suite swaps in a stub that records the request (bytes
 * included) and answers with a temp path, and then asserts on the file this
 * really wrote. Everything either side of the seam — how the bytes were
 * produced, the default name and directory, the write itself — is the same code
 * in both cases.
 *
 * ## Overwrite confirmation
 *
 * features/export.feature asks that regenerating "can overwrite it only after
 * confirmation". `showSaveDialog` already does exactly that, natively and in
 * the platform's own idiom, for every format — so this module deliberately adds
 * no confirmation of its own. What it *does* do is aim the dialog: an artifact
 * that named a directory gets it, and one that did not (`directory:
 * undefined`) opens wherever the user last exported to. A `.puml` names the
 * folder the diagram came from, which is what the scenario is really about;
 * where the user takes it from there is the dialog's business.
 */

import * as vscode from 'vscode';

import type { ExportArtifact, ExportFormat } from './exportArtifacts';
import { basenameOfPath } from './exportNaming';

export interface SaveRequest {
  readonly artifact: ExportArtifact;
  /** `directory` + `fileName`, ready for `showSaveDialog`'s `defaultUri`. */
  readonly defaultUri: vscode.Uri;
  readonly filters: Record<string, readonly string[]>;
}

/**
 * Choose where to write. `undefined` means the user cancelled — an ordinary
 * outcome, not an error. The default implementation is `showSaveDialog`.
 */
export type ResolveSavePath = (request: SaveRequest) => Promise<vscode.Uri | undefined>;

/** The narrow slice of `workspaceState` this needs. */
export interface ExportMemento {
  get<T>(key: string, defaultValue: T): T;
  update(key: string, value: unknown): Thenable<void>;
}

/** Where the last export went, so the next dialog opens in the same place. */
export const LAST_DIRECTORY_KEY = 'lsp-uml.export.lastDirectory';

export interface SavePipelineDeps {
  /** `context.workspaceState` — remembers the last directory the user chose. */
  readonly memento: ExportMemento;
  /** The `LSP UML` output channel; owned and disposed by the composition root. */
  readonly log: vscode.OutputChannel;
}

export interface SavePipeline {
  /**
   * Propose, ask, write, remember. Never rejects: every failure ends in a log
   * line and, where the user needs to know, a message.
   */
  save(artifact: ExportArtifact): Promise<void>;
  /**
   * Swap the save-dialog step. Returns a function that puts the real one back.
   *
   * This is a test seam and is exposed on `LspUmlApi.__test` as one: a modal
   * dialog cannot be answered from an extension-host test, and an export that
   * never writes a file proves nothing.
   */
  useResolveSavePath(resolve: ResolveSavePath): () => void;
}

export function createSavePipeline(deps: SavePipelineDeps): SavePipeline {
  let resolveSavePath: ResolveSavePath = showSaveDialog;

  async function save(artifact: ExportArtifact): Promise<void> {
    const defaultUri = defaultUriFor(artifact);
    let target: vscode.Uri | undefined;
    try {
      target = await resolveSavePath({ artifact, defaultUri, filters: filtersFor(artifact.format) });
    } catch (error) {
      deps.log.appendLine(`[error] export: could not choose a location — ${describeError(error)}`);
      return;
    }
    if (target === undefined) {
      return; // Cancelled. Not a failure, and not worth a notification.
    }

    try {
      await vscode.workspace.fs.writeFile(target, artifact.bytes);
    } catch (error) {
      deps.log.appendLine(`[error] export ${target.toString()}: ${describeError(error)}`);
      void vscode.window
        .showErrorMessage(`LSP UML: could not write ${target.fsPath}.`, 'Show Details')
        .then((choice) => {
          if (choice === 'Show Details') {
            deps.log.show(true);
          }
        });
      return;
    }

    await rememberDirectory(target);
    deps.log.appendLine(
      `[export] ${artifact.renderer} ${artifact.format} ${artifact.title} → ` +
        `${target.toString()} (${artifact.bytes.length} bytes)`,
    );
    vscode.window.setStatusBarMessage(
      `$(check) LSP UML: exported ${basenameOfPath(target.path)}`,
      5_000,
    );
  }

  function defaultUriFor(artifact: ExportArtifact): vscode.Uri {
    const directory = artifact.directory ?? lastDirectory();
    if (directory === undefined) {
      return vscode.Uri.file(artifact.fileName);
    }
    try {
      return vscode.Uri.joinPath(vscode.Uri.parse(directory, true), artifact.fileName);
    } catch {
      return vscode.Uri.file(artifact.fileName);
    }
  }

  function lastDirectory(): string | undefined {
    const remembered = deps.memento.get<string>(LAST_DIRECTORY_KEY, '');
    if (remembered !== '') {
      return remembered;
    }
    return vscode.workspace.workspaceFolders?.[0]?.uri.toString();
  }

  async function rememberDirectory(target: vscode.Uri): Promise<void> {
    const folder = target.with({ path: target.path.slice(0, target.path.lastIndexOf('/')) });
    try {
      await deps.memento.update(LAST_DIRECTORY_KEY, folder.toString());
    } catch {
      // A workspaceState that will not persist is not worth a dialog; the next
      // export simply opens at the workspace root instead.
    }
  }

  return {
    save,
    useResolveSavePath(resolve: ResolveSavePath): () => void {
      const previous = resolveSavePath;
      resolveSavePath = resolve;
      return () => {
        resolveSavePath = previous;
      };
    },
  };
}

// ---------------------------------------------------------------------------
// Naming — the rules themselves live in ./exportNaming.ts, `vscode`-free
// ---------------------------------------------------------------------------

function filtersFor(format: ExportFormat): Record<string, readonly string[]> {
  switch (format) {
    case 'svg':
      return { 'SVG image': ['svg'] };
    case 'png':
      return { 'PNG image': ['png'] };
    default:
      return { PlantUML: ['puml', 'plantuml', 'iuml'] };
  }
}

// ---------------------------------------------------------------------------
// The real save dialog
// ---------------------------------------------------------------------------

/**
 * VS Code's own dialog, which already asks before overwriting an existing file
 * — the confirmation features/export.feature requires, in the platform's idiom
 * rather than in a second dialog of ours.
 */
async function showSaveDialog(request: SaveRequest): Promise<vscode.Uri | undefined> {
  return vscode.window.showSaveDialog({
    defaultUri: request.defaultUri,
    filters: request.filters as Record<string, string[]>,
    title: 'Export Diagram',
    saveLabel: 'Export',
  });
}

function describeError(error: unknown): string {
  if (error instanceof Error) {
    return error.stack ?? `${error.name}: ${error.message}`;
  }
  return String(error);
}
