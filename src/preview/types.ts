/**
 * Shapes shared by the preview host and its (vscode-free) HTML builder.
 */

export interface PreviewHtmlParams {
  /** Per-load CSP nonce; must differ every time the HTML is written. */
  readonly nonce: string;
  /** `webview.cspSource` — the origin the webview serves local assets from. */
  readonly cspSource: string;
  /** `asWebviewUri` of `out/media/plantuml/plantuml.js`. */
  readonly plantumlUri: string;
  /** `asWebviewUri` of `out/media/plantuml/viz-global.js`. */
  readonly vizUri: string;
  /** The PlantUML source to render, and to show in the source pane. */
  readonly source: string;
  /** Panel title, used as the document title. */
  readonly title: string;
}

/** The unsubscribe handle returned by {@link PlantumlPreview.onDidDispose}. */
export interface PreviewSubscription {
  dispose(): void;
}

/**
 * The preview's public surface. The composition root (`src/extension.ts`) owns
 * the instance; commands call {@link PlantumlPreview.show} / `update`.
 *
 * `setTitle`, `onDidDispose` and `isOpen` exist for diagram sessions
 * (src/app/diagramSession.ts): a session retitles the panel to carry the
 * `(stale)` / `(pinned)` suffix, and ends itself when the user closes the panel.
 * They are on the port rather than on the panel class so the session's target
 * adapter (src/app/previewTarget.ts) stays `vscode`-free.
 */
export interface PlantumlPreview {
  /**
   * Create the panel if needed, reveal it beside the editor, retitle it and
   * render `source`. Safe to call repeatedly — one panel is reused.
   */
  show(source: string, title: string): void;
  /**
   * Push new source into an already-visible preview without reloading the
   * engine. A no-op when no panel is open.
   */
  update(source: string): void;
  /** Retitle an open panel without touching its content. No-op when closed. */
  setTitle(title: string): void;
  /**
   * Fires when the panel closes — whether the user closed the tab or
   * {@link PlantumlPreview.dispose} did. Listeners survive a later `show`, which
   * opens a fresh panel.
   */
  onDidDispose(listener: () => void): PreviewSubscription;
  /** True while a panel exists. */
  readonly isOpen: boolean;
  /** Close the panel, if any. Registered as a disposable by the factory. */
  dispose(): void;
}
