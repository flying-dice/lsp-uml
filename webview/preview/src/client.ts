/**
 * The preview client: everything the page *does*, with the DOM handed to it.
 *
 * ## Why this file exists
 *
 * All of this used to be `const SCRIPT = \`…\`` in src/preview/html.ts — a
 * 240-line untyped JavaScript template literal that hand-wrote every protocol
 * message as an object literal, so `src/preview/protocol.ts` typed the host
 * side of a bridge and nothing else. It could not import the guards, could not
 * be type-checked, and could not be tested except by grepping the generated
 * HTML for substrings.
 *
 * It is a real TypeScript bundle now (webview/preview/build.mjs → out/media/
 * preview/preview.js), built the same way webview/canvas and webview/three are,
 * and it imports the actual protocol.
 *
 * ## Shape
 *
 * {@link createPreviewClient} takes its DOM and its host handle as arguments —
 * it never reaches for `document` or `window` itself. ./main.ts does that
 * lookup and nothing else. The pure decisions live in their own modules
 * (./viewState.ts, ./routing.ts, ./exportQueue.ts, ./svgExport.ts,
 * ./theme.ts), each with its own tests.
 *
 * Behaviour is deliberately identical to the inline controller it replaces,
 * down to the wording of the two failure messages, which the preview unit tests
 * pin.
 */

import {
  copySourceMessage,
  exportFailedMessage,
  exportResultMessage,
  renderFailedMessage,
} from '../../../src/preview/protocol';
import type { PreviewExportFormat } from '../../../src/preview/protocol';

import type { RenderToString } from './engine';
import { toEngineLines } from './engine';
import { ExportQueue, decideExport } from './exportQueue';
import type { PendingExport } from './exportQueue';
import { routeInbound } from './routing';
import {
  base64FromDataUrl,
  measureSvg,
  rasterCanvasSize,
  serializeSvg,
  svgDataUri,
} from './svgExport';
import { isDarkTheme } from './theme';
import type { PreviewViewState } from './viewState';
import {
  resetZoom,
  restoreViewState,
  sourceToggleLabel,
  toggleSource,
  withSourceVisible,
  zoomIn,
  zoomLabel,
  zoomOut,
} from './viewState';
import type { PreviewVsCodeApi } from './vscodeApi';

/** The elements the client drives. Looked up once, by ./main.ts. */
export interface PreviewElements {
  readonly body: HTMLElement;
  readonly diagram: HTMLElement;
  readonly sourcePane: HTMLElement;
  readonly status: HTMLElement;
  readonly zoomLabel: HTMLElement;
  readonly toggleButton: HTMLElement;
  readonly zoomIn: HTMLElement;
  readonly zoomOut: HTMLElement;
  readonly zoomReset: HTMLElement;
  readonly copyButton: HTMLElement;
}

export interface PreviewClientOptions {
  readonly elements: PreviewElements;
  readonly api: PreviewVsCodeApi;
  /** The PlantUML text to show before (and instead of) any host message. */
  readonly source: string;
}

/** The wording is asserted by src/preview/html.test.ts — keep the two in step. */
export const ENGINE_LOAD_FAILURE_PREFIX = 'The PlantUML engine could not be loaded: ';
export const ENGINE_LOAD_FAILURE_SUFFIX = '. Showing the source instead.';
export const RENDER_FAILURE_PREFIX = 'PlantUML could not render this diagram: ';
export const NO_PICTURE_MESSAGE = 'the PlantUML engine could not render this diagram';
export const RASTERISE_FAILURE_MESSAGE = 'the rendered SVG could not be rasterised';
export const LOADING_MESSAGE = 'Loading the PlantUML engine…';
export const RENDERING_MESSAGE = 'Rendering…';

export interface PreviewClient {
  /** Attach the button, message and theme listeners, and paint the initial state. */
  start(): void;
  /** Hand the client its engine, then render. Called once the module resolves. */
  useEngine(renderToString: RenderToString): void;
  /** Give up on the engine: show `message`, fall back to the source pane, tell the host. */
  failEngine(message: string): void;
  /** Route one inbound `MessageEvent.data`. Exposed for ./main.ts's listener. */
  receive(raw: unknown): void;
}

export function createPreviewClient(options: PreviewClientOptions): PreviewClient {
  const { elements, api } = options;

  let view: PreviewViewState = restoreViewState(api.getState());
  let source = options.source;
  let renderToString: RenderToString | undefined;
  let engineFailed = false;
  const queued = new ExportQueue();

  // -- view state ----------------------------------------------------------

  function saveView(): void {
    api.setState({ zoom: view.zoom, showSource: view.showSource });
  }

  function applyZoom(): void {
    elements.diagram.style.transform = `scale(${view.zoom})`;
    elements.zoomLabel.textContent = zoomLabel(view);
  }

  function applySourceVisibility(): void {
    elements.sourcePane.hidden = !view.showSource;
    elements.toggleButton.textContent = sourceToggleLabel(view);
  }

  function setView(next: PreviewViewState): void {
    const zoomChanged = next.zoom !== view.zoom;
    const sourceChanged = next.showSource !== view.showSource;
    view = next;
    if (zoomChanged) {
      applyZoom();
    }
    if (sourceChanged) {
      applySourceVisibility();
    }
    saveView();
  }

  function setStatus(text: string, isError = false): void {
    elements.status.textContent = text;
    elements.status.classList.toggle('error', isError);
  }

  // -- rendering -----------------------------------------------------------

  function isDark(): boolean {
    return isDarkTheme(elements.body.classList);
  }

  function render(): void {
    elements.sourcePane.textContent = source;
    if (renderToString === undefined) {
      return;
    }
    setStatus(RENDERING_MESSAGE);
    renderToString(
      toEngineLines(source),
      (svg) => {
        elements.diagram.innerHTML = svg;
        setStatus('');
        engineFailed = false;
        flushQueuedExports();
      },
      (error) => {
        // A *syntax* problem never reaches here: PlantUML renders its own
        // explanatory error diagram instead, which is the better message and is
        // deliberately left alone.
        fail(RENDER_FAILURE_PREFIX + String(error));
      },
      { dark: isDark() },
    );
  }

  function fail(message: string): void {
    setStatus(message, true);
    elements.diagram.innerHTML = '';
    // The source text stays available even when the picture does not —
    // decision 03's guarantee.
    view = withSourceVisible(view, true);
    applySourceVisibility();
    saveView();
    engineFailed = true;
    api.postMessage(renderFailedMessage(message));
    flushQueuedExports();
  }

  // -- export --------------------------------------------------------------

  function failExport(requestId: string, message: unknown): void {
    api.postMessage(exportFailedMessage(requestId, String(message)));
  }

  function flushQueuedExports(): void {
    for (const request of queued.drain()) {
      handleExport(request);
    }
  }

  function handleExport(request: PendingExport): void {
    const svg = elements.diagram.querySelector('svg');
    if (svg === null) {
      if (decideExport(false, engineFailed) === 'fail') {
        failExport(request.requestId, NO_PICTURE_MESSAGE);
      } else {
        queued.push(request);
      }
      return;
    }

    let text: string;
    try {
      // The engine's own element, cloned — not a re-render. That is what makes
      // "the export is exactly what is on screen" true.
      text = serializeSvg(svg.cloneNode(true) as SVGSVGElement, (node) =>
        new XMLSerializer().serializeToString(node),
      );
    } catch (error) {
      failExport(request.requestId, error);
      return;
    }

    if (request.format === 'svg') {
      deliverExport(request.requestId, 'svg', text);
      return;
    }

    rasterize(text, svg, request.scale).then(
      (data) => {
        deliverExport(request.requestId, 'png', data);
      },
      (error: unknown) => {
        failExport(request.requestId, error);
      },
    );
  }

  function deliverExport(requestId: string, format: PreviewExportFormat, data: string): void {
    api.postMessage(exportResultMessage(requestId, format, data));
  }

  function rasterize(text: string, svg: SVGSVGElement, scale: number): Promise<string> {
    return new Promise((resolve, reject) => {
      const pixels = rasterCanvasSize(measureSvg(svg, view.zoom), scale);
      const image = new Image();
      image.onload = () => {
        try {
          const canvas = document.createElement('canvas');
          canvas.width = pixels.width;
          canvas.height = pixels.height;
          const context = canvas.getContext('2d');
          if (context === null) {
            reject(new Error(RASTERISE_FAILURE_MESSAGE));
            return;
          }
          // PlantUML's SVG has no background of its own, and a transparent PNG
          // pasted into a light document is unreadable in a dark theme (and
          // vice versa). Paint the editor background the user is looking at.
          context.fillStyle = getComputedStyle(elements.body).backgroundColor || '#ffffff';
          context.fillRect(0, 0, canvas.width, canvas.height);
          context.drawImage(image, 0, 0, canvas.width, canvas.height);
          resolve(base64FromDataUrl(canvas.toDataURL('image/png')));
        } catch (error) {
          reject(error instanceof Error ? error : new Error(String(error)));
        }
      };
      image.onerror = () => {
        reject(new Error(RASTERISE_FAILURE_MESSAGE));
      };
      image.src = svgDataUri(text);
    });
  }

  // -- inbound -------------------------------------------------------------

  function receive(raw: unknown): void {
    const command = routeInbound(raw);
    switch (command.kind) {
      case 'render':
        source = command.source;
        render();
        return;
      case 'export':
        handleExport(command);
        return;
      default:
        return;
    }
  }

  // -- wiring --------------------------------------------------------------

  function start(): void {
    elements.zoomIn.addEventListener('click', () => {
      setView(zoomIn(view));
    });
    elements.zoomOut.addEventListener('click', () => {
      setView(zoomOut(view));
    });
    elements.zoomReset.addEventListener('click', () => {
      setView(resetZoom(view));
    });
    elements.toggleButton.addEventListener('click', () => {
      setView(toggleSource(view));
    });
    elements.copyButton.addEventListener('click', () => {
      // The host owns the clipboard; it also owns the authoritative source.
      api.postMessage(copySourceMessage());
    });

    // The host swaps body classes when the colour theme changes; re-render so
    // the diagram's own palette follows it rather than only the chrome.
    let wasDark = isDark();
    new MutationObserver(() => {
      if (isDark() !== wasDark) {
        wasDark = isDark();
        render();
      }
    }).observe(elements.body, { attributes: true, attributeFilter: ['class'] });

    applyZoom();
    applySourceVisibility();
    elements.sourcePane.textContent = source;
  }

  function useEngine(engine: RenderToString): void {
    renderToString = engine;
    render();
  }

  function failEngine(message: string): void {
    fail(message);
  }

  return { start, useEngine, failEngine, receive };
}
