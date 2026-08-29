/**
 * Renderers: the driven side of the hexagon (decisions/03).
 *
 * Everything here consumes the UML IR and nothing else — no `vscode`, no
 * harvest imports (enforced by eslint.config.mjs).
 */

export type { RenderArtifact, Renderer } from './types';
export type { EmitClassDiagramOptions, EmitSequenceDiagramOptions } from './plantuml';
export {
  DEFAULT_HEADER,
  DEFAULT_SEQUENCE_HEADER,
  PLANTUML_MIME_TYPE,
  emitClassDiagram,
  emitSequenceDiagram,
  plantumlRenderer,
} from './plantuml';
