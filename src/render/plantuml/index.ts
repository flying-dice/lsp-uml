/**
 * Driven adapter: the PlantUML renderer (decisions/03, decisions/05).
 *
 * Consumes the UML IR only — it must never import from `src/harvest/` or from
 * `vscode` (enforced by the boundary rules in eslint.config.mjs). Import the
 * emitter from this barrel, not from `./emit` directly.
 */

export type { EmitClassDiagramOptions } from './emit';
export { DEFAULT_HEADER, emitClassDiagram } from './emit';
export type { EmitSequenceDiagramOptions } from './emitSequence';
export { DEFAULT_SEQUENCE_HEADER, emitSequenceDiagram } from './emitSequence';
export { PLANTUML_MIME_TYPE, plantumlRenderer } from './renderer';
