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
export type { EmitUseCaseDiagramOptions } from './emitUseCase';
export { DEFAULT_USE_CASE_HEADER, emitUseCaseDiagram } from './emitUseCase';
export type { ActionLabel, EmitActivityDiagramOptions } from './emitActivity';
export { DEFAULT_ACTIVITY_HEADER, emitActivityDiagram } from './emitActivity';
export { NO_BRANCHES_CAVEAT, STATIC_CALL_CAVEAT } from './disclosures';
