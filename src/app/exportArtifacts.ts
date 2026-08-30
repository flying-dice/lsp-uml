/**
 * Producing the bytes: what an export *is*, before anyone asks where to put it
 * (boards/project-backlog/11, features/export.feature).
 *
 * ## The split (card 31, SRP 0.45)
 *
 * `./exportCommand.ts` used to do two unrelated jobs in one factory: work out
 * which view is active and get bytes out of it, *and* run the save pipeline —
 * propose a name, remember the last directory, answer the dialog, write the
 * file. They change for different reasons (a new render target versus a change
 * in how files are proposed) and they need different collaborators (the panels
 * versus a memento and the filesystem), so they are two modules now. This is the
 * first half; `./exportSave.ts` is the second.
 *
 * The seam between them is {@link ExportArtifact}: bytes, plus everything
 * needed to *propose* a filename for them. Note what it deliberately does not
 * carry — the remembered directory. An artifact says where it *wants* to live
 * (`directory`), and `undefined` means "wherever the user last put one", which
 * is the save pipeline's memory to consult, not this module's.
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
 */

import * as vscode from 'vscode';

import { CANVAS_VIEW_TYPE } from '../canvas';
import type { UmlModel } from '../ir';
import { PREVIEW_VIEW_TYPE } from '../preview';
import type { PlantumlPreview } from '../preview';
import { emitClassDiagram } from '../render';
import { exportBaseName, sourceFolderOf } from './exportNaming';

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
  /**
   * Where this artifact wants to be proposed, as a URI string. `undefined`
   * means "wherever" — the save pipeline falls back to the directory the user
   * last exported to (./exportSave.ts).
   */
  readonly directory: string | undefined;
  /** The diagram's own title, for messages. */
  readonly title: string;
}

/** A PlantUML diagram the host still has the source of. */
export interface PlantumlDiagram {
  readonly kind: 'class' | 'sequence' | 'activity' | 'usecase';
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

/** The narrow slice of a panel this module needs in order to ask "are you open?". */
interface OpenablePanel {
  readonly isOpen: boolean;
}

export interface ArtifactSourceDeps {
  readonly preview: PlantumlPreview;
  readonly canvas: {
    readonly isOpen: boolean;
    exportImage(format: ImageFormat, scale: number): Promise<string | undefined>;
  };
  /** What the preview is showing, as far as the host knows (src/app/previewHost.ts). */
  readonly plantuml: () => PlantumlDiagram | undefined;
  /** What the canvas is showing (src/app/canvasHost.ts). */
  readonly canvasDiagram: () => CanvasDiagram | undefined;
  /** `lsp-uml.export.pngScale`, read fresh so a settings change needs no reload. */
  readonly pngScale: () => number;
  /** The `LSP UML` output channel; owned and disposed by the composition root. */
  readonly log: vscode.OutputChannel;
}

export interface ArtifactSource {
  /**
   * Turn "the user asked for X" into bytes, or into a message saying why not.
   *
   * The active tab decides which renderer is asked, so the same command exports
   * whichever diagram the user is actually looking at
   * (features/export.feature's canvas scenario is the same gesture as its
   * preview ones).
   */
  produce(format: ExportFormat): Promise<ExportArtifact | undefined>;
}

export function createArtifactSource(deps: ArtifactSourceDeps): ArtifactSource {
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
      directory: undefined,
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
      // the scenario is "a file is proposed *next to* the source". Falling back
      // to the remembered directory is the save pipeline's job, and `undefined`
      // is how this asks for it.
      directory: sourceFolderOf(diagram.sourceUri),
      title: diagram.title,
    };
  }

  return { produce };
}

// ---------------------------------------------------------------------------
// Which view is the user looking at?
// ---------------------------------------------------------------------------

/**
 * The active tab wins; otherwise whichever view is open, preferring the
 * preview because it is the default render target.
 *
 * `TabInputWebview.viewType` is prefixed by the host (`mainThreadWebview-…`),
 * which is why this matches on a suffix rather than on equality — the same
 * reason src/test/integration/canvasRender.test.ts:46 does.
 *
 * The two ids come from the panels that register them
 * (src/canvas/canvasPanel.ts, src/preview/plantumlPreview.ts). Card 31 found
 * private copies of both literals here: a rename in either panel would have
 * left this matching nothing, and the "active tab" rule would have silently
 * degraded to "whichever view is open" — a wrong answer that looks like a
 * working one. `package.json`'s `activeWebviewPanelId` when-clauses are the
 * third copy and cannot be folded in; the constants' doc-comments say so.
 */
export function activeRenderer(deps: {
  readonly preview: OpenablePanel;
  readonly canvas: OpenablePanel;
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
