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

import { renderPreviewHtml } from './html';
import { isPreviewOutbound } from './protocol';
import type { PlantumlPreview, PreviewSubscription } from './types';

const VIEW_TYPE = 'lsp-uml.plantumlPreview';

/** Engine assets, copied out of `@plantuml/core` into `out/media` by esbuild.mjs. */
const MEDIA_ROOT = ['out', 'media'];
const PLANTUML_ASSET = [...MEDIA_ROOT, 'plantuml', 'plantuml.js'];
const VIZ_ASSET = [...MEDIA_ROOT, 'plantuml', 'viz-global.js'];

export function createPlantumlPreview(context: vscode.ExtensionContext): PlantumlPreview {
  const preview = new PlantumlPreviewPanel(context.extensionUri);
  context.subscriptions.push(preview);
  return preview;
}

class PlantumlPreviewPanel implements PlantumlPreview, vscode.Disposable {
  private panel: vscode.WebviewPanel | undefined;
  private readonly disposables: vscode.Disposable[] = [];
  private source = '';
  /** The source currently baked into `webview.html`, to spot a stale reload. */
  private renderedSource: string | undefined;
  /**
   * Panel-close listeners. Held here rather than on the panel because they
   * outlive it: a diagram session subscribes once and must still hear about the
   * *next* panel this preview opens.
   */
  private readonly closeListeners = new Set<() => void>();

  constructor(private readonly extensionUri: vscode.Uri) {}

  get isOpen(): boolean {
    return this.panel !== undefined;
  }

  show(source: string, title: string): void {
    this.source = source;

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
    this.source = source;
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
    const source = this.source;
    void panel.webview.postMessage({ type: 'render', source }).then((delivered) => {
      if (!delivered) {
        // The webview was not listening after all; fall back to a full write.
        this.writeHtml(panel.title);
      } else if (this.source === source) {
        this.renderedSource = source;
      }
    });
  }

  dispose(): void {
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
        if (panel.visible && this.renderedSource !== this.source) {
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
    if (message.type === 'copySource') {
      void vscode.env.clipboard
        .writeText(this.source)
        .then(() => vscode.window.setStatusBarMessage('PlantUML source copied', 3000));
    }
    // 'ready' needs no reply — the source ships inside the HTML.
    // 'renderFailed' is already surfaced in the page, which falls back to the
    // source text; the host stays quiet rather than stacking notifications.
  }

  private writeHtml(title: string): void {
    const panel = this.panel;
    if (panel === undefined) {
      return;
    }
    const { webview } = panel;
    panel.webview.html = renderPreviewHtml({
      nonce: createNonce(),
      cspSource: webview.cspSource,
      plantumlUri: webview
        .asWebviewUri(vscode.Uri.joinPath(this.extensionUri, ...PLANTUML_ASSET))
        .toString(),
      vizUri: webview
        .asWebviewUri(vscode.Uri.joinPath(this.extensionUri, ...VIZ_ASSET))
        .toString(),
      source: this.source,
      title,
    });
    this.renderedSource = this.source;
  }
}

/** A fresh nonce per HTML write — reusing one would defeat the point. */
function createNonce(): string {
  return globalThis.crypto.randomUUID().replace(/-/g, '');
}
