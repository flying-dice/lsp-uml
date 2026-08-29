/**
 * The renderer port (decisions/03-pluggable-renderers-plantuml-first.md).
 *
 * A renderer is a pure function from the UML IR to a viewable artifact. The
 * extension core knows only this interface, so a second renderer (the canvas
 * webview) can arrive without reworking the composition root.
 *
 * Nothing here may import `vscode` or `src/harvest/**` — renderers consume the
 * IR and nothing else (enforced by eslint.config.mjs).
 */

import type { UmlModel } from '../ir';

/**
 * What a renderer produced. `text` is the only kind for v0.1.0 — PlantUML
 * source is the guaranteed output of decision 03; turning that text into an
 * image is the preview's job (boards/project-backlog/06), not the renderer's.
 */
export interface RenderArtifact {
  readonly kind: 'text';
  /** e.g. `text/vnd.plantuml`. Used to pick a file extension on export. */
  readonly mimeType: string;
  readonly content: string;
}

export interface Renderer<TOptions = unknown> {
  /** Stable id used in settings and command arguments, e.g. `plantuml`. */
  readonly id: string;
  /** Human-readable name for pickers. */
  readonly label: string;
  /** Pure: same model plus same options always yields the same artifact. */
  render(model: UmlModel, options?: TOptions): RenderArtifact;
}
