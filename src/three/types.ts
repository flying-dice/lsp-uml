/**
 * Shapes shared by the 3D view's host panel and its (vscode-free) HTML builder.
 */

import type { Scene3dModel } from '../ir';

export interface ThreeHtmlParams {
  /** Per-load CSP nonce; must differ every time the HTML is written. */
  readonly nonce: string;
  /** `webview.cspSource` — the origin the webview serves local assets from. */
  readonly cspSource: string;
  /** `asWebviewUri` of `out/media/three/three-view.js`. */
  readonly scriptUri: string;
  /** Panel title, used as the document title. */
  readonly title: string;
}

/** The unsubscribe handle returned by {@link ThreePanel.onDidDispose}. */
export interface ThreeSubscription {
  dispose(): void;
}

/**
 * The 3D view panel's public surface — the experimental sibling of
 * `CanvasPanel` (src/canvas/types.ts), and deliberately much smaller.
 *
 * There is no `exportImage`, no `setTitle` and no session trio: the 3D view is
 * not session-backed (decisions/16-3d-system-view.md, "No sessions, no live
 * update"), so nothing needs to retitle it or hear about its close except the
 * composition root's disposal. Adding those verbs before something needs them
 * would be inventing a contract.
 */
export interface ThreePanel {
  /**
   * Create the panel if needed, reveal it beside the editor, retitle it and
   * draw `scene`. Safe to call repeatedly — one panel is reused.
   */
  show(scene: Scene3dModel, title: string): void;
  /** Push a new scene into an already-open view. No-op when nothing is open. */
  update(scene: Scene3dModel): void;
  /** True while a panel exists. */
  readonly isOpen: boolean;
  /** Fires when the panel closes. */
  onDidDispose(listener: () => void): ThreeSubscription;
  /** Close the panel, if any. Registered as a disposable by the factory. */
  dispose(): void;
}
