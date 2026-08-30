/**
 * Answering the host's `requestExport` (boards/project-backlog/11,
 * features/export.feature).
 *
 * ## Why this is not in App.svelte
 *
 * It was — a 30-line `handleExport` in among the message wiring — and it is the
 * only real *decision-making* the component had. Three of those decisions
 * cannot be made anywhere else and none of them is about rendering a Svelte
 * tree: whether there is anything to export at all, whether the view showing is
 * one this exporter can serialise, and what the exact refusal says when it is
 * not. A refusal message is part of the export contract — the host writes it
 * into a notification the user reads — so it belongs somewhere with a test,
 * not inside a component the unit suite cannot mount.
 *
 * ## Shape
 *
 * {@link exportSubject} is the pure decision: given the state and the live node
 * positions, what should be drawn, or why nothing can be. {@link
 * createExportController} is the small impure shell around it — it reads the
 * theme out of the document, renders, rasterises, and posts exactly one
 * `exportResult` or `exportFailed` per request, which is the protocol's
 * standing contract (src/canvasBridge/protocol.ts).
 *
 * The picture is rebuilt from the graph and the live positions rather than
 * captured from the DOM — see the header of ./exportSvg.ts for why a
 * `foreignObject` capture of svelte-flow's HTML nodes is not a portable SVG.
 * PNG rasterises that same SVG, so the two formats can never disagree.
 */

import type { CanvasExportFormat, CanvasThemeKind } from '../../../src/canvasBridge/protocol';

import { rasterizeSvg } from './exportRaster';
import { renderGraphSvg, resolvePalette } from './exportSvg';
import type { CanvasGraph } from './graphModel';
import type { XY } from './nodeGeometry';
import { positionGraph } from './layoutPlan';
import type { CanvasState } from './state';
import { isSequence } from './state';

/**
 * `exportSvg.ts` serialises a `CanvasGraph`, and a sequence layout is not one
 * (decisions/14, "Consequences"). Saying so beats writing a blank file; the
 * PlantUML path still exports sequence diagrams.
 */
export const SEQUENCE_UNSUPPORTED_MESSAGE =
  'exporting a sequence diagram from the canvas is not supported yet — use the PlantUML renderer for that';

export const NO_DIAGRAM_MESSAGE = 'there is no diagram on the canvas yet';

/** What can be drawn right now — or the sentence explaining why nothing can. */
export type ExportSubject =
  | { readonly kind: 'graph'; readonly graph: CanvasGraph; readonly theme: CanvasThemeKind }
  | { readonly kind: 'refused'; readonly message: string };

/**
 * The pure half. `positions` is where the nodes *actually* are — svelte-flow
 * mutates `node.position` in place while the user drags, so an export that read
 * `state.graph` would hand back the layout as elk left it, not the one on
 * screen.
 */
export function exportSubject(
  state: CanvasState,
  positions: Readonly<Record<string, XY>>,
): ExportSubject {
  if (isSequence(state)) {
    return { kind: 'refused', message: SEQUENCE_UNSUPPORTED_MESSAGE };
  }
  if (state.model === undefined) {
    return { kind: 'refused', message: NO_DIAGRAM_MESSAGE };
  }
  return { kind: 'graph', graph: positionGraph(state.graph, positions), theme: state.theme };
}

/** The bridge methods this needs — narrowed so a test can pass two spies. */
export interface ExportSink {
  exportResult(requestId: string, format: CanvasExportFormat, data: string): void;
  exportFailed(requestId: string, message: string): void;
}

export interface ExportControllerOptions {
  readonly sink: ExportSink;
  /** What to draw, evaluated per request — the state moves between them. */
  readonly subject: () => ExportSubject;
  /** The exported picture's title. `document.title` in the app. */
  readonly title: () => string;
  /** Resolve a `--vscode-*` custom property; the export has no theme variables. */
  readonly readThemeToken: (token: string) => string | undefined;
  /** Injectable so a test never needs a `<canvas>`. */
  readonly rasterize?: (svg: string, scale: number, background: string) => Promise<string>;
}

export interface ExportController {
  /** Answer one request. Always posts exactly one message; never throws. */
  handle(requestId: string, format: CanvasExportFormat, scale: number): Promise<void>;
}

export function createExportController(options: ExportControllerOptions): ExportController {
  const rasterize = options.rasterize ?? rasterizeSvg;

  return {
    async handle(requestId, format, scale): Promise<void> {
      const subject = options.subject();
      if (subject.kind === 'refused') {
        options.sink.exportFailed(requestId, subject.message);
        return;
      }
      try {
        const palette = resolvePalette(subject.theme, options.readThemeToken);
        const svg = renderGraphSvg(subject.graph, { title: options.title(), palette });
        if (format === 'svg') {
          options.sink.exportResult(requestId, 'svg', svg);
          return;
        }
        options.sink.exportResult(
          requestId,
          'png',
          await rasterize(svg, scale, palette.background),
        );
      } catch (error) {
        options.sink.exportFailed(
          requestId,
          error instanceof Error ? error.message : String(error),
        );
      }
    },
  };
}
