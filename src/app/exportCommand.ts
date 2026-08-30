/**
 * The export use case: take the diagram out of the editor
 * (boards/project-backlog/11, features/export.feature).
 *
 * ## Where the picture actually is
 *
 * Neither renderer's image lives in the extension host, and for different
 * reasons. The PlantUML SVG is produced by `@plantuml/core` **inside the
 * preview webview** — the host has only the `.puml` text (decisions/05). The
 * canvas is svelte-flow HTML **inside the canvas webview**, and the node
 * positions the user dragged were never sent to the host at all. So exporting
 * an image is a *round trip*: this module asks the panel, the panel asks its
 * webview, and the answer comes back as text (SVG markup, or base64 PNG).
 *
 * That is why the two panel ports grew `exportImage(format, scale)`, and why
 * both bridges grew a `requestExport` / `exportResult` pair
 * (src/preview/protocol.ts, src/canvasBridge/protocol.ts — canvas protocol v3).
 *
 * ## The `.puml` half is the exception
 *
 * PlantUML *source* the host does have: it is what it handed the preview. So
 * "Save PlantUML Source" needs no webview and works even when the preview is
 * closed — which also makes it the one export path an extension-host test can
 * assert end to end without a webview in the loop
 * (src/test/integration/export.test.ts).
 *
 * ## The save seam
 *
 * `showSaveDialog` cannot be driven from a test — there is no API to answer a
 * modal — so the file-choosing step is injected as {@link ResolveSavePath}
 * rather than called inline. The default implementation *is* `showSaveDialog`;
 * the integration suite swaps in a stub that records the artifact (bytes
 * included) and answers with a temp path, and then asserts on the file this
 * command really wrote. Everything either side of the seam — which view is
 * active, how the bytes are produced, the default name and directory, the
 * write itself — is the same code in both cases.
 *
 * ## Overwrite confirmation
 *
 * features/export.feature asks that regenerating "can overwrite it only after
 * confirmation". `showSaveDialog` already does exactly that, natively and in
 * the platform's own idiom, for every format — so this module deliberately
 * adds no confirmation of its own. What it *does* do is aim the dialog: a
 * `.puml` export defaults to the folder the diagram was generated from, next
 * to the source file, which is what the scenario is really about. Where the
 * user takes it from there is the dialog's business.
 */

import * as vscode from 'vscode';

import type { CanvasPanel } from '../canvas';
import type { UmlModel } from '../ir';
import type { PlantumlPreview } from '../preview';
import { emitClassDiagram } from '../render';
import { basenameOfPath, exportBaseName, sourceFolderOf } from './exportNaming';

// ---------------------------------------------------------------------------
// Vocabulary
// ---------------------------------------------------------------------------

/** What a webview can rasterise. */
export type ImageFormat = 'svg' | 'png';
/** Everything the command can write. `puml` never touches a webview. */
export type ExportFormat = ImageFormat | 'puml';

export const EXPORT_FORMATS: readonly ExportFormat[] = ['svg', 'png', 'puml'];

export function isExportFormat(value: unknown): value is ExportFormat {
  return typeof value === 'string' && (EXPORT_FORMATS as readonly string[]).includes(value);
}

/** Which view an export came from — for the log line and the dialog's label. */
export type ExportRenderer = 'plantuml' | 'canvas';

/** The bytes, and everything needed to propose a filename for them. */
export interface ExportArtifact {
  readonly format: ExportFormat;
  readonly renderer: ExportRenderer;
  readonly bytes: Uint8Array;
  /** Proposed file name, extension included — e.g. `order-service.puml`. */
  readonly fileName: string;
  /** Where the dialog should open, as a URI string; `undefined` for "wherever". */
  readonly directory: string | undefined;
  /** The diagram's own title, for messages. */
  readonly title: string;
}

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

/** A PlantUML diagram the host still has the source of. */
export interface PlantumlDiagram {
  readonly kind: 'class' | 'sequence';
  readonly title: string;
  readonly source: string;
  /** The file or folder it was generated from, as a URI string. */
  readonly sourceUri: string | undefined;
}

/** A canvas diagram, which the host has as a model rather than as text. */
export interface CanvasDiagram {
  readonly title: string;
  readonly model: UmlModel;
  readonly sourceUri: string | undefined;
}

/** The narrow slice of `workspaceState` this needs. */
export interface ExportMemento {
  get<T>(key: string, defaultValue: T): T;
  update(key: string, value: unknown): Thenable<void>;
}

export interface ExportDeps {
  readonly preview: PlantumlPreview;
  readonly canvas: CanvasPanel;
  /** What the preview is showing, as far as the host knows. */
  readonly plantuml: () => PlantumlDiagram | undefined;
  /** What the canvas is showing. */
  readonly canvasDiagram: () => CanvasDiagram | undefined;
  /** `lsp-uml.export.pngScale`, read fresh so a settings change needs no reload. */
  readonly pngScale: () => number;
  /** The `LSP UML` output channel; owned and disposed by the composition root. */
  readonly log: vscode.OutputChannel;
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
   *
   * This is a test seam and is exposed on `LspUmlApi` as one: a modal dialog
   * cannot be answered from an extension-host test, and an export that never
   * writes a file proves nothing.
   */
  useResolveSavePath(resolve: ResolveSavePath): () => void;
}

/** Where the last export went, so the next dialog opens in the same place. */
export const LAST_DIRECTORY_KEY = 'lsp-uml.export.lastDirectory';

// ---------------------------------------------------------------------------

export function createExportCommand(deps: ExportDeps): ExportCommand {
  let resolveSavePath: ResolveSavePath = showSaveDialog;

  async function run(format?: unknown): Promise<void> {
    const chosen = isExportFormat(format) ? format : await pickFormat();
    if (chosen === undefined) {
      return;
    }

    const artifact = await produce(chosen);
    if (artifact === undefined) {
      return;
    }

    const defaultUri = defaultUriFor(artifact);
    let target: vscode.Uri | undefined;
    try {
      target = await resolveSavePath({ artifact, defaultUri, filters: filtersFor(chosen) });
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

  /**
   * Turn "the user asked for X" into bytes, or into a message saying why not.
   *
   * The active tab decides which renderer is asked, so the same command exports
   * whichever diagram the user is actually looking at
   * (features/export.feature's canvas scenario is the same gesture as its
   * preview ones).
   */
  async function produce(format: ExportFormat): Promise<ExportArtifact | undefined> {
    const renderer = activeRenderer(deps);
    if (renderer === undefined) {
      void vscode.window.showWarningMessage(
        'LSP UML: no diagram is open — generate one first, then export it.',
      );
      return undefined;
    }

    if (format === 'puml') {
      return producePlantumlSource(renderer);
    }

    const scale = format === 'png' ? deps.pngScale() : 1;
    const data =
      renderer === 'canvas'
        ? await deps.canvas.exportImage(format, scale)
        : await deps.preview.exportImage(format, scale);

    if (data === undefined || data.length === 0) {
      deps.log.appendLine(
        `[export] ${renderer} ${format}: the view returned no image (closed, hidden, or still rendering)`,
      );
      void vscode.window.showWarningMessage(
        'LSP UML: the diagram view did not return an image. Bring the diagram tab into view, ' +
          'let it finish rendering, and try again.',
      );
      return undefined;
    }

    const diagram = renderer === 'canvas' ? deps.canvasDiagram() : deps.plantuml();
    const title = diagram?.title ?? 'diagram';
    return {
      format,
      renderer,
      // SVG is text; PNG arrives base64 because host↔webview messaging is JSON.
      bytes:
        format === 'svg'
          ? new TextEncoder().encode(data)
          : new Uint8Array(Buffer.from(data, 'base64')),
      fileName: `${exportBaseName(diagram, title)}.${format}`,
      // Images go wherever the user last put one — they are shared artefacts
      // (docs, wikis, PRs), not things that belong beside the code. `.puml` is
      // the opposite; see `producePlantumlSource`.
      directory: lastDirectory(),
      title,
    };
  }

  function producePlantumlSource(renderer: ExportRenderer): ExportArtifact | undefined {
    // The canvas holds a model rather than text, so its `.puml` is emitted on
    // demand from the *same* model it is drawing — which is what keeps
    // features/export.feature's "the export reflects exactly the entities and
    // edges currently rendered" true across renderers.
    const diagram =
      renderer === 'canvas'
        ? canvasAsPlantuml(deps.canvasDiagram())
        : deps.plantuml() ?? previewSourceOnly(deps.preview.source);

    if (diagram === undefined || diagram.source.trim() === '') {
      void vscode.window.showWarningMessage(
        'LSP UML: there is no PlantUML source to save — generate a diagram first.',
      );
      return undefined;
    }

    return {
      format: 'puml',
      renderer,
      bytes: new TextEncoder().encode(diagram.source),
      fileName: `${exportBaseName(diagram, diagram.title)}.puml`,
      // Deliberately the diagram's own folder rather than the remembered one:
      // the scenario is "a file is proposed *next to* the source".
      directory: sourceFolderOf(diagram.sourceUri) ?? lastDirectory(),
      title: diagram.title,
    };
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
// Which view is the user looking at?
// ---------------------------------------------------------------------------

const PREVIEW_VIEW_TYPE = 'lsp-uml.plantumlPreview';
const CANVAS_VIEW_TYPE = 'lsp-uml.canvas';

/**
 * The active tab wins; otherwise whichever view is open, preferring the
 * preview because it is the default render target.
 *
 * `TabInputWebview.viewType` is prefixed by the host (`mainThreadWebview-…`),
 * which is why this matches on a suffix rather than on equality — the same
 * reason src/test/integration/canvasRender.test.ts:46 does.
 */
export function activeRenderer(deps: {
  readonly preview: { readonly isOpen: boolean };
  readonly canvas: { readonly isOpen: boolean };
}): ExportRenderer | undefined {
  const active = vscode.window.tabGroups.activeTabGroup.activeTab;
  if (active?.input instanceof vscode.TabInputWebview) {
    if (active.input.viewType.includes(CANVAS_VIEW_TYPE)) {
      return 'canvas';
    }
    if (active.input.viewType.includes(PREVIEW_VIEW_TYPE)) {
      return 'plantuml';
    }
  }
  if (deps.preview.isOpen) {
    return 'plantuml';
  }
  return deps.canvas.isOpen ? 'canvas' : undefined;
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
// PlantUML source, whichever view is showing it
// ---------------------------------------------------------------------------

function canvasAsPlantuml(diagram: CanvasDiagram | undefined): PlantumlDiagram | undefined {
  if (diagram === undefined) {
    return undefined;
  }
  return {
    kind: 'class',
    title: diagram.title,
    // `completenessNote` is left at its default, so the caveats the harvest
    // reported are rendered into the saved file too — features/export.feature's
    // "the degradation notice is included".
    source: emitClassDiagram(diagram.model, { title: diagram.title }),
    sourceUri: diagram.sourceUri,
  };
}

/**
 * The fallback for a preview whose source the host cannot attribute to either
 * command — an older diagram after a reload, say. The text is still exactly
 * what is on screen, which is all `.puml` needs.
 */
function previewSourceOnly(source: string): PlantumlDiagram | undefined {
  return source.trim() === ''
    ? undefined
    : { kind: 'class', title: 'diagram', source, sourceUri: undefined };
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
