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

/**
 * The preview's public surface. The composition root (`src/extension.ts`) owns
 * the instance; commands call {@link PlantumlPreview.show} / `update`.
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
  /** Close the panel, if any. Registered as a disposable by the factory. */
  dispose(): void;
}
