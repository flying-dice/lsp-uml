/**
 * The 3D system view panel (boards/project-backlog/30,
 * decisions/16-3d-system-view.md).
 *
 * ## Export surface — what `src/extension.ts` wires up
 *
 * ```ts
 * import { createThreePanel } from './three';
 *
 * const view = createThreePanel(context); // registers itself for disposal
 * view.show(scene, '3D — src/domain');
 * view.update(nextScene);                 // no-op if nothing is open
 * ```
 *
 * It follows `src/canvas/canvasPanel.ts` deliberately and closely: same factory
 * shape, same `ViewColumn.Beside`, same "no `retainContextWhenHidden`" policy,
 * same "the HTML is a constant shell and the payload only ever arrives over the
 * bridge" lifecycle, so first open, reveal-after-hide and reload all take the
 * one delivery path that starts with the webview's `ready`.
 *
 * What it deliberately does **not** copy:
 *
 * - **No export round trip.** There is no `requestExport` twin here; a WebGL
 *   framebuffer is not a vector picture and "export the 3D view" is not a
 *   feature this card claims.
 * - **No session trio** (`setTitle`/`isOpen`-for-a-session). The 3D view is not
 *   session-backed — re-running the command is the refresh (decision 16).
 * - **No harvest forwarding.** Nothing in the view asks the host to harvest
 *   more, so `ThreePanelHandlers` does not exist and the boundary question the
 *   canvas's `onExpandEntity` answers never arises.
 *
 * ## Bridge
 *
 * Both directions go through `src/threeBridge/protocol.ts` and nothing else
 * (CLAUDE.md boundary 3). `src/canvasBridge/` is untouched by this card and
 * stays at version 4 — see the "Why this is not in src/canvasBridge" note in
 * the three bridge's own header.
 */

import * as vscode from 'vscode';

import type { ThreeThemeKind } from '../threeBridge';
import { isThreeOutbound, sceneMessage, threeThemeMessage } from '../threeBridge';
import type { Scene3dModel, SourceLocation } from '../ir';
import { renderThreeHtml } from './html';
import type { ThreePanel, ThreeSubscription } from './types';

const VIEW_TYPE = 'lsp-uml.threeView';

/** The 3D app, built into `out/media/three/` by webview/three/build.mjs. */
const MEDIA_ROOT = ['out', 'media', 'three'];
const SCRIPT_ASSET = [...MEDIA_ROOT, 'three-view.js'];

export function createThreePanel(context: vscode.ExtensionContext): ThreePanel {
  const panel = new ThreeWebviewPanel(context.extensionUri);
  context.subscriptions.push(panel);
  return panel;
}

class ThreeWebviewPanel implements ThreePanel, vscode.Disposable {
  private panel: vscode.WebviewPanel | undefined;
  private readonly disposables: vscode.Disposable[] = [];
  private scene: Scene3dModel | undefined;
  /**
   * Monotonic, never reset. The webview drops any `scene` whose revision is not
   * newer than the one it is showing, which is what makes out-of-order delivery
   * (a `ready` reply racing an `update`) harmless.
   */
  private revision = 0;
  private readonly closeListeners = new Set<() => void>();

  constructor(private readonly extensionUri: vscode.Uri) {}

  get isOpen(): boolean {
    return this.panel !== undefined;
  }

  onDidDispose(listener: () => void): ThreeSubscription {
    this.closeListeners.add(listener);
    return {
      dispose: () => {
        this.closeListeners.delete(listener);
      },
    };
  }

  show(scene: Scene3dModel, title: string): void {
    this.scene = scene;
    this.revision += 1;

    if (this.panel === undefined) {
      this.panel = this.createPanel(title);
      this.writeHtml(title);
      // Nothing is sent here: the app announces `ready` once WebGL is up, and
      // that is what triggers the first delivery.
      return;
    }

    this.panel.title = title;
    this.panel.reveal(vscode.ViewColumn.Beside, true);
    this.deliverScene();
  }

  update(scene: Scene3dModel): void {
    if (this.panel === undefined) {
      return;
    }
    this.scene = scene;
    this.revision += 1;
    this.deliverScene();
  }

  dispose(): void {
    this.panel?.dispose();
    this.panel = undefined;
    for (const disposable of this.disposables.splice(0)) {
      disposable.dispose();
    }
    this.closeListeners.clear();
  }

  /**
   * Push whatever the view is showing over the bridge. A hidden webview has
   * been torn down, so it is skipped — it will ask again with `ready` when it
   * returns.
   */
  private deliverScene(): void {
    const panel = this.panel;
    const scene = this.scene;
    if (panel === undefined || !panel.visible || scene === undefined) {
      return;
    }
    void panel.webview.postMessage(sceneMessage(scene, this.revision));
  }

  private deliverTheme(): void {
    const panel = this.panel;
    if (panel === undefined || !panel.visible) {
      return;
    }
    void panel.webview.postMessage(threeThemeMessage(themeKindOf(vscode.window.activeColorTheme.kind)));
  }

  private createPanel(title: string): vscode.WebviewPanel {
    const panel = vscode.window.createWebviewPanel(
      VIEW_TYPE,
      title,
      { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true },
      {
        enableScripts: true,
        // Deliberately no retainContextWhenHidden, as on the canvas: the page
        // rebuilds from `ready` plus its own getState/setState, which is far
        // cheaper than keeping a WebGL context alive per hidden tab.
        localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, ...MEDIA_ROOT)],
      },
    );

    this.disposables.push(
      panel.onDidDispose(() => {
        this.panel = undefined;
        // A copy: a listener that unsubscribes itself would otherwise mutate
        // the set mid-iteration.
        for (const listener of [...this.closeListeners]) {
          listener();
        }
      }),
      panel.webview.onDidReceiveMessage((message: unknown) => {
        this.handleMessage(message);
      }),
      // A WebGL scene paints from JavaScript values, not from CSS variables, so
      // unlike the canvas the theme message is doing real work here rather than
      // covering a handful of decisions CSS cannot make.
      vscode.window.onDidChangeActiveColorTheme(() => {
        this.deliverTheme();
      }),
    );

    return panel;
  }

  private handleMessage(message: unknown): void {
    if (!isThreeOutbound(message)) {
      return;
    }
    switch (message.type) {
      case 'ready':
        this.deliverTheme();
        this.deliverScene();
        return;
      case 'revealLocation':
        void revealLocation(message.location);
        return;
      case 'stateChanged':
        // Persisted webview-side through setState; the host keeps no copy, so a
        // closed-and-reopened panel starts from the default camera rather than
        // from wherever the last one happened to be.
        return;
    }
  }

  private writeHtml(title: string): void {
    const panel = this.panel;
    if (panel === undefined) {
      return;
    }
    const { webview } = panel;
    webview.html = renderThreeHtml({
      nonce: createNonce(),
      cspSource: webview.cspSource,
      scriptUri: webview
        .asWebviewUri(vscode.Uri.joinPath(this.extensionUri, ...SCRIPT_ASSET))
        .toString(),
      title,
    });
  }
}

/**
 * Open the declaration behind a sphere. The same policy as the canvas's:
 * `preserveFocus: false` because the user asked to go there, and
 * `ViewColumn.One` so the editor replaces an editor rather than the view that
 * was clicked.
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
    // A ghost sphere can point at a file that has since moved or been deleted.
    void vscode.window.setStatusBarMessage('LSP UML: could not open that location', 3_000);
  }
}

/** `vscode.ColorThemeKind` → the protocol's theme vocabulary. */
function themeKindOf(kind: vscode.ColorThemeKind): ThreeThemeKind {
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
