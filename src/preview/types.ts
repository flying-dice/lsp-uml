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
  /**
   * `asWebviewUri` of `out/media/preview/preview.js` — the client bundle built
   * by webview/preview/build.mjs. Before card 31 the client was a string inside
   * src/preview/html.ts and there was nothing to point at.
   */
  readonly previewUri: string;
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
  /**
   * The PlantUML text the panel is currently showing — the exact string the
   * last `show`/`update` was given, or `''` before anything has been shown.
   *
   * Exists for "Save PlantUML Source" (boards/project-backlog/11): the preview
   * is one panel shared by the class- and sequence-diagram commands, and this
   * is how the export use case tells which of the two produced what is on
   * screen without either command having to announce itself.
   */
  readonly source: string;
  /**
   * Ask the webview for the picture it is showing
   * (boards/project-backlog/11, features/export.feature).
   *
   * `undefined` when there is nothing to hand back: no panel, a hidden one (a
   * hidden webview has been torn down), an engine that has not rendered yet, or
   * a rasterisation that failed. Never rejects — the caller shows a message.
   *
   * The round trip is the only way this can work: the SVG exists only inside
   * the webview, because that is where `@plantuml/core` runs.
   */
  exportImage(format: 'svg' | 'png', scale: number): Promise<string | undefined>;
  /** Close the panel, if any. Registered as a disposable by the factory. */
  dispose(): void;
}
