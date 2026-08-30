/**
 * The PlantUML preview panel (boards/project-backlog/06).
 *
 * ## Export surface — what `src/extension.ts` wires up
 *
 * ```ts
 * import { createPlantumlPreview } from './preview';
 *
 * const preview = createPlantumlPreview(context); // registers itself for disposal
 * preview.show(emitClassDiagram(model), 'UML — library.ts');
 * preview.update(emitClassDiagram(nextModel));    // no-op if nothing is open
 * ```
 *
 * - `createPlantumlPreview(context): PlantumlPreview` — the factory. It pushes
 *   the preview onto `context.subscriptions`, so the caller does not have to.
 * - `PlantumlPreview.show(source, title)` — create-or-reveal a single panel in
 *   `ViewColumn.Beside` and render `source`.
 * - `PlantumlPreview.update(source)` — push new source into an open panel over
 *   the message bridge, without reloading the ~5 MB engine.
 * - `PlantumlPreview.dispose()` — close the panel.
 *
 * ## Why this module is not in `src/render/`
 *
 * Lint rule 1 (eslint.config.mjs) forbids `vscode` in `src/render/**` — renderers
 * are pure IR consumers. A webview panel is a *delivery mechanism*, not a
 * renderer, so it lives in its own adapter directory and imports the emitter's
 * output as a plain string. The renderer stays testable under bare vitest.
 *
 * ## Policy (decision 07's webview rules, docs/05-research-rendering.md §B.4)
 *
 * - `retainContextWhenHidden` is **off**. State is cheap to rebuild: the webview
 *   persists `{ zoom, showSource }` through `getState`/`setState`, and the host
 *   keeps the last source and re-writes the HTML if the panel comes back
 *   visible with stale content.
 * - Strict CSP, all assets local through `asWebviewUri`, `localResourceRoots`
 *   pinned to `out/media`. No network access at any point.
 * - The webview talks to the host only through the typed protocol in
 *   `./protocol` (CLAUDE.md boundary 3), and every inbound message is validated.
 */

import * as vscode from 'vscode';

import { createNonce, createPendingRequests } from '../webviewRpc';
import { renderPreviewHtml } from './html';
import { isPreviewOutbound, renderMessage, requestExportMessage } from './protocol';
import type { PreviewExportFormat } from './protocol';
import type { PlantumlPreview, PreviewSubscription } from './types';

/**
 * The webview view type this panel registers under — the single source of that
 * string for the extension host (card 31, COUPLING 0.55). See the twin note on
 * `CANVAS_VIEW_TYPE` (src/canvas/canvasPanel.ts) for why it is exported and
 * which copy remains: `package.json`'s `activeWebviewPanelId ==
 * 'lsp-uml.plantumlPreview'` when-clauses.
 */
export const PREVIEW_VIEW_TYPE = 'lsp-uml.plantumlPreview';

const VIEW_TYPE = PREVIEW_VIEW_TYPE;

/**
 * Everything the page loads, all under `out/media` — which is why
 * `localResourceRoots` can be that one directory.
 *
 * The first two are the engine, copied verbatim out of `@plantuml/core` by
 * esbuild.mjs. The third is *our* client, bundled by webview/preview/build.mjs;
 * before card 31 it was a template literal inside ./html.ts and there was no
 * third asset.
 */
const MEDIA_ROOT = ['out', 'media'];
const PLANTUML_ASSET = [...MEDIA_ROOT, 'plantuml', 'plantuml.js'];
const VIZ_ASSET = [...MEDIA_ROOT, 'plantuml', 'viz-global.js'];
const PREVIEW_ASSET = [...MEDIA_ROOT, 'preview', 'preview.js'];

export function createPlantumlPreview(context: vscode.ExtensionContext): PlantumlPreview {
  const preview = new PlantumlPreviewPanel(context.extensionUri);
  context.subscriptions.push(preview);
  return preview;
}

class PlantumlPreviewPanel implements PlantumlPreview, vscode.Disposable {
  private panel: vscode.WebviewPanel | undefined;
  private readonly disposables: vscode.Disposable[] = [];
  private currentSource = '';
  /** The source currently baked into `webview.html`, to spot a stale reload. */
  private renderedSource: string | undefined;
  /**
   * Panel-close listeners. Held here rather than on the panel because they
   * outlive it: a diagram session subscribes once and must still hear about the
   * *next* panel this preview opens.
   */
  private readonly closeListeners = new Set<() => void>();
  /**
   * Export round trips in flight (boards/project-backlog/11). The SVG lives
   * only inside the webview — `@plantuml/core` renders there — so exporting is
   * ask-and-wait, and this is the waiting.
   */
  private readonly exports = createPendingRequests<string>();

  constructor(private readonly extensionUri: vscode.Uri) {}

  get isOpen(): boolean {
    return this.panel !== undefined;
  }

  get source(): string {
    return this.currentSource;
  }

  async exportImage(format: PreviewExportFormat, scale: number): Promise<string | undefined> {
    const panel = this.panel;
    // A hidden webview has been torn down, so there is no SVG in it to ask for
    // and no listener to answer. The command reveals the panel first, which is
    // the honest fix rather than silently exporting a stale picture.
    if (panel === undefined || !panel.visible) {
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

  show(source: string, title: string): void {
    this.currentSource = source;

    if (this.panel === undefined) {
      this.panel = this.createPanel(title);
      this.writeHtml(title);
      return;
    }

    // A hidden panel's webview has been torn down: revealing it re-evaluates
    // the stored HTML, so the new source has to go *into* that HTML. A visible
    // one gets a message instead — rewriting the HTML would reload ~5 MB of
    // engine for what is a one-line change.
    const wasVisible = this.panel.visible;
    this.panel.title = title;
    this.panel.reveal(vscode.ViewColumn.Beside, true);
    if (wasVisible) {
      this.deliver();
    } else {
      this.writeHtml(title);
    }
  }

  update(source: string): void {
    if (this.panel === undefined) {
      return;
    }
    this.currentSource = source;
    this.deliver();
  }

  setTitle(title: string): void {
    if (this.panel !== undefined) {
      this.panel.title = title;
    }
  }

  onDidDispose(listener: () => void): PreviewSubscription {
    this.closeListeners.add(listener);
    return {
      dispose: () => {
        this.closeListeners.delete(listener);
      },
    };
  }

  /**
   * Push the current source over the bridge. Hidden panels are skipped: they
   * reload from `webview.html`, and `onDidChangeViewState` rewrites it when
   * they come back, so no update is ever lost.
   */
  private deliver(): void {
    const panel = this.panel;
    if (panel === undefined || !panel.visible) {
      return;
    }
    const source = this.currentSource;
    void panel.webview.postMessage(renderMessage(source)).then((delivered) => {
      if (!delivered) {
        // The webview was not listening after all; fall back to a full write.
        this.writeHtml(panel.title);
      } else if (this.currentSource === source) {
        this.renderedSource = source;
      }
    });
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

  private createPanel(title: string): vscode.WebviewPanel {
    const panel = vscode.window.createWebviewPanel(
      VIEW_TYPE,
      title,
      { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true },
      {
        enableScripts: true,
        // Deliberately no retainContextWhenHidden: the page rebuilds its own
        // state from setState/getState, which is far cheaper than a retained
        // webview process holding the ~5 MB engine alive.
        localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, ...MEDIA_ROOT)],
      },
    );

    this.disposables.push(
      panel.onDidDispose(() => {
        this.panel = undefined;
        this.renderedSource = undefined;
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
      panel.onDidChangeViewState(() => {
        // A hidden webview is torn down; when it returns it re-evaluates the
        // stored HTML, which may predate the latest update().
        if (panel.visible && this.renderedSource !== this.currentSource) {
          this.writeHtml(panel.title);
        }
      }),
    );

    return panel;
  }

  private handleMessage(message: unknown): void {
    if (!isPreviewOutbound(message)) {
      return;
    }
    switch (message.type) {
      case 'copySource':
        void vscode.env.clipboard
          .writeText(this.currentSource)
          .then(() => vscode.window.setStatusBarMessage('PlantUML source copied', 3000));
        return;
      case 'exportResult':
        // An unknown id is a late answer to a request that already timed out;
        // `settle` says so and there is nothing else to do about it.
        this.exports.settle(message.requestId, message.data);
        return;
      case 'exportFailed':
        this.exports.fail(message.requestId);
        return;
      default:
        // 'ready' needs no reply — the source ships inside the HTML.
        // 'renderFailed' is already surfaced in the page, which falls back to
        // the source text; the host stays quiet rather than stacking
        // notifications.
        return;
    }
  }

  private writeHtml(title: string): void {
    const panel = this.panel;
    if (panel === undefined) {
      return;
    }
    const { webview } = panel;
    const assetUri = (segments: readonly string[]): string =>
      webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, ...segments)).toString();
    panel.webview.html = renderPreviewHtml({
      nonce: createNonce(),
      cspSource: webview.cspSource,
      plantumlUri: assetUri(PLANTUML_ASSET),
      vizUri: assetUri(VIZ_ASSET),
      previewUri: assetUri(PREVIEW_ASSET),
      source: this.currentSource,
      title,
    });
    this.renderedSource = this.currentSource;
  }
}
