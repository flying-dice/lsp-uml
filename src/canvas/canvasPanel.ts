/**
 * The interactive canvas panel (boards/project-backlog/09).
 *
 * ## Export surface — what `src/extension.ts` wires up
 *
 * ```ts
 * import { createCanvasPanel } from './canvas';
 *
 * const canvas = createCanvasPanel(context); // registers itself for disposal
 * canvas.show(model, 'Canvas — library.ts');
 * canvas.update(nextModel);                  // no-op if nothing is open
 *
 * canvas.showCallGraph(graph, 'Sequence — LendingService.checkout');
 * canvas.updateCallGraph(deeperGraph);
 * ```
 *
 * One panel, two IR structures (decisions/14-canvas-sequence-layout.md): the
 * webview routes on the message it is handed, and everything about the panel's
 * lifecycle is the same either way.
 *
 * It is the sibling of `src/preview/plantumlPreview.ts` and deliberately mirrors
 * it: same factory shape, same `show`/`update`/`dispose` verbs, same
 * `ViewColumn.Beside`, same "no `retainContextWhenHidden`" policy. The two are
 * interchangeable delivery adapters for one model
 * (features/render-targets.feature).
 *
 * ## Why this module is not in `src/render/`
 *
 * Lint rule 1 (eslint.config.mjs) forbids `vscode` in `src/render/**`. A webview
 * panel is a delivery mechanism, not a renderer — see the same note on
 * src/preview/plantumlPreview.ts:22-27.
 *
 * ## Lifecycle, and why there is no "rewrite the HTML" dance
 *
 * The preview bakes its PlantUML source into `webview.html`, so it has to
 * rewrite that HTML when a hidden panel comes back with stale content
 * (src/preview/plantumlPreview.ts:77-89). The canvas does not: the HTML is a
 * constant shell, and the model only ever arrives over the bridge. A webview
 * that was torn down while hidden re-evaluates the shell on reveal, the app
 * boots and posts `ready`, and this panel answers `ready` by sending the current
 * theme and the current model. One code path covers first open, reveal after
 * hide, and reload — which is also why `retainContextWhenHidden` stays off.
 *
 * ## Bridge
 *
 * Both directions go through `src/canvasBridge/protocol.ts` and nothing else
 * (CLAUDE.md boundary 3). Every inbound message is validated by
 * `isCanvasOutbound` before it is acted on — `revealLocation` opens a document,
 * so it is a real trust boundary.
 */

import * as vscode from 'vscode';

import type { CanvasExportFormat, CanvasThemeKind } from '../canvasBridge';
import {
  callGraphMessage,
  isCanvasOutbound,
  modelMessage,
  requestExportMessage,
  themeMessage,
} from '../canvasBridge';
import type { CallGraph, SourceLocation, UmlModel } from '../ir';
import { createPendingRequests } from '../webviewRpc';
import { renderCanvasHtml } from './html';
import type { CanvasPanel, CanvasPanelHandlers, CanvasSubscription } from './types';

const VIEW_TYPE = 'lsp-uml.canvas';

/** The Svelte app, built into `out/media/canvas/` by webview/canvas/build.mjs. */
const MEDIA_ROOT = ['out', 'media', 'canvas'];
const SCRIPT_ASSET = [...MEDIA_ROOT, 'canvas.js'];
const STYLE_ASSET = [...MEDIA_ROOT, 'canvas.css'];

/**
 * What the panel is currently showing. One panel, two IR structures
 * (decisions/14-canvas-sequence-layout.md): the delivery path is identical —
 * same revision counter, same "skip a hidden webview, it will ask again on
 * `ready`" rule — so the only thing that varies is which message is posted.
 */
type CanvasPayload =
  | { readonly kind: 'model'; readonly model: UmlModel }
  | { readonly kind: 'callgraph'; readonly graph: CallGraph };

export function createCanvasPanel(
  context: vscode.ExtensionContext,
  handlers: CanvasPanelHandlers = {},
): CanvasPanel {
  const canvas = new CanvasWebviewPanel(context.extensionUri, handlers);
  context.subscriptions.push(canvas);
  return canvas;
}

class CanvasWebviewPanel implements CanvasPanel, vscode.Disposable {
  private panel: vscode.WebviewPanel | undefined;
  private readonly disposables: vscode.Disposable[] = [];
  private payload: CanvasPayload | undefined;
  /**
   * Monotonic, never reset. The webview drops any `model` message whose
   * revision is not newer than the one it is showing, which is what makes
   * out-of-order delivery (a `ready` reply racing an `update`) harmless.
   */
  private revision = 0;
  /**
   * Panel-close listeners. Held here rather than on the panel because they
   * outlive it: a diagram session subscribes once and must still hear about the
   * *next* panel this canvas opens (same reasoning as
   * src/preview/plantumlPreview.ts:68-73).
   */
  private readonly closeListeners = new Set<() => void>();
  /** Export round trips in flight — see {@link CanvasPanel.exportImage}. */
  private readonly exports = createPendingRequests<string>();

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly handlers: CanvasPanelHandlers,
  ) {}

  get isOpen(): boolean {
    return this.panel !== undefined;
  }

  setTitle(title: string): void {
    if (this.panel !== undefined) {
      this.panel.title = title;
    }
  }

  onDidDispose(listener: () => void): CanvasSubscription {
    this.closeListeners.add(listener);
    return {
      dispose: () => {
        this.closeListeners.delete(listener);
      },
    };
  }

  async exportImage(format: CanvasExportFormat, scale: number): Promise<string | undefined> {
    const panel = this.panel;
    // A hidden webview has been torn down: there is no laid-out graph in it to
    // serialise, and nothing listening to answer.
    if (panel === undefined || !panel.visible || this.payload === undefined) {
      return undefined;
    }
    const { requestId, answer } = this.exports.open();
    const delivered = await panel.webview.postMessage(
      requestExportMessage(requestId, format, scale),
    );
    if (!delivered) {
      this.exports.abandon(requestId);
      return undefined;
    }
    return answer;
  }

  show(model: UmlModel, title: string): void {
    this.showPayload({ kind: 'model', model }, title);
  }

  update(model: UmlModel): void {
    this.updatePayload({ kind: 'model', model });
  }

  showCallGraph(graph: CallGraph, title: string): void {
    this.showPayload({ kind: 'callgraph', graph }, title);
  }

  updateCallGraph(graph: CallGraph): void {
    this.updatePayload({ kind: 'callgraph', graph });
  }

  private showPayload(payload: CanvasPayload, title: string): void {
    this.setPayload(payload);

    if (this.panel === undefined) {
      this.panel = this.createPanel(title);
      this.writeHtml(title);
      // Nothing is sent here: the app announces `ready` once it has booted,
      // and that is what triggers the first delivery.
      return;
    }

    this.panel.title = title;
    this.panel.reveal(vscode.ViewColumn.Beside, true);
    this.deliverPayload();
  }

  private updatePayload(payload: CanvasPayload): void {
    if (this.panel === undefined) {
      return;
    }
    this.setPayload(payload);
    this.deliverPayload();
  }

  dispose(): void {
    this.exports.abandonAll();
    // Disposing the panel fires `onDidDispose`, which is what notifies the
    // close listeners; they are cleared afterwards because this instance is
    // gone for good.
    this.panel?.dispose();
    this.panel = undefined;
    for (const disposable of this.disposables.splice(0)) {
      disposable.dispose();
    }
    this.closeListeners.clear();
  }

  private setPayload(payload: CanvasPayload): void {
    this.payload = payload;
    this.revision += 1;
  }

  /**
   * Push whatever the canvas is showing over the bridge. A hidden webview has
   * been torn down, so it is skipped — it will ask again with `ready` when it
   * returns.
   *
   * The revision counter is shared by both payload kinds on purpose: it is
   * "how many times has this panel been given something to draw", and the
   * webview drops anything not strictly newer. Two counters could let a stale
   * class model overwrite a fresh sequence diagram.
   */
  private deliverPayload(): void {
    const panel = this.panel;
    const payload = this.payload;
    if (panel === undefined || !panel.visible || payload === undefined) {
      return;
    }
    void panel.webview.postMessage(
      payload.kind === 'model'
        ? modelMessage(payload.model, this.revision)
        : callGraphMessage(payload.graph, this.revision),
    );
  }

  private deliverTheme(): void {
    const panel = this.panel;
    if (panel === undefined || !panel.visible) {
      return;
    }
    void panel.webview.postMessage(themeMessage(themeKindOf(vscode.window.activeColorTheme.kind)));
  }

  private createPanel(title: string): vscode.WebviewPanel {
    const panel = vscode.window.createWebviewPanel(
      VIEW_TYPE,
      title,
      { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true },
      {
        enableScripts: true,
        // Deliberately no retainContextWhenHidden (decision 07's webview rules,
        // docs/05-research-rendering.md §B.4): the page rebuilds from `ready`
        // plus its own getState/setState, which is far cheaper than keeping a
        // webview process alive per open canvas.
        localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, ...MEDIA_ROOT)],
      },
    );

    this.disposables.push(
      panel.onDidDispose(() => {
        this.panel = undefined;
        // Nobody is left to answer an export; resolve the waiters now rather
        // than making the command sit out its 30-second timeout.
        this.exports.abandonAll();
        // A copy: a listener that unsubscribes itself (a diagram session does)
        // would otherwise mutate the set mid-iteration.
        for (const listener of [...this.closeListeners]) {
          listener();
        }
      }),
      panel.webview.onDidReceiveMessage((message: unknown) => {
        this.handleMessage(message);
      }),
      // The webview reads --vscode-* variables for colours, so most of the
      // theme follows automatically; the message exists so the canvas can make
      // the few decisions CSS cannot (edge marker colours, minimap palette).
      vscode.window.onDidChangeActiveColorTheme(() => {
        this.deliverTheme();
      }),
    );

    return panel;
  }

  private handleMessage(message: unknown): void {
    if (!isCanvasOutbound(message)) {
      return;
    }
    switch (message.type) {
      case 'ready':
        // The single delivery path — see the lifecycle note in the header.
        this.deliverTheme();
        this.deliverPayload();
        return;
      case 'revealLocation':
        void revealLocation(message.location);
        return;
      case 'stateChanged':
        // Persisted webview-side through setState; the host keeps no copy, so
        // that a closed-and-reopened panel starts from a clean viewport rather
        // than from wherever the last one happened to be.
        return;
      case 'expandEntity':
        // Deliberately delegated rather than handled: harvesting is the use
        // case's job and the port is the use case's dependency (src/canvas/types.ts).
        // The answer arrives back here as an ordinary `update`.
        this.handlers.onExpandEntity?.(message.entityId);
        return;
      case 'expandCall':
        // Same boundary as `expandEntity`: walking call hierarchy is the
        // sequence use case's job and the `CallGraphSource` port is its
        // dependency. The deeper graph comes back as `updateCallGraph`.
        this.handlers.onExpandCall?.(message.callNodeId, message.location);
        return;
      case 'exportResult':
        // An unknown id is a late answer to a request that already timed out;
        // `settle` says so and there is nothing else to do about it.
        this.exports.settle(message.requestId, message.data);
        return;
      case 'exportFailed':
        this.exports.fail(message.requestId);
        return;
    }
  }

  private writeHtml(title: string): void {
    const panel = this.panel;
    if (panel === undefined) {
      return;
    }
    const { webview } = panel;
    webview.html = renderCanvasHtml({
      nonce: createNonce(),
      cspSource: webview.cspSource,
      scriptUri: webview
        .asWebviewUri(vscode.Uri.joinPath(this.extensionUri, ...SCRIPT_ASSET))
        .toString(),
      styleUri: webview
        .asWebviewUri(vscode.Uri.joinPath(this.extensionUri, ...STYLE_ASSET))
        .toString(),
      title,
    });
  }
}

/**
 * Open the document behind a canvas node and put the cursor on it.
 *
 * `preserveFocus: false` — the user asked to go to the source, so focus follows
 * them there. `ViewColumn.One` keeps the editor where editors live rather than
 * replacing the canvas that was clicked.
 */
async function revealLocation(location: SourceLocation): Promise<void> {
  let uri: vscode.Uri;
  try {
    uri = vscode.Uri.parse(location.uri, true);
  } catch {
    return;
  }

  const { start, end } = location.range;
  const range = new vscode.Range(start.line, start.character, end.line, end.character);

  try {
    const document = await vscode.workspace.openTextDocument(uri);
    await vscode.window.showTextDocument(document, {
      viewColumn: vscode.ViewColumn.One,
      preserveFocus: false,
      selection: range,
    });
  } catch {
    // A stale model can point at a file that has since moved or been deleted.
    // A notification per miss would be noise; the canvas simply does nothing.
    void vscode.window.setStatusBarMessage('LSP UML: could not open that location', 3_000);
  }
}

/** `vscode.ColorThemeKind` → the protocol's theme vocabulary. */
function themeKindOf(kind: vscode.ColorThemeKind): CanvasThemeKind {
  switch (kind) {
    case vscode.ColorThemeKind.Light:
      return 'light';
    case vscode.ColorThemeKind.HighContrast:
      return 'high-contrast';
    case vscode.ColorThemeKind.HighContrastLight:
      return 'high-contrast-light';
    default:
      return 'dark';
  }
}

/** A fresh nonce per HTML write — reusing one would defeat the point. */
function createNonce(): string {
  return globalThis.crypto.randomUUID().replace(/-/g, '');
}
