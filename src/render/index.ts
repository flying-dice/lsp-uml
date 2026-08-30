/**
 * Renderers: the driven side of the hexagon (decisions/03).
 *
 * Everything here consumes the UML IR and nothing else — no `vscode`, no
 * harvest imports (enforced by eslint.config.mjs).
 *
 * There is no `Renderer` port here any more. Decision 03 specified one — "the
 * extension core knows only this interface" — and it was built, but no call site
 * ever went through it: every consumer (`src/app/classDiagramCommand.ts`,
 * `src/app/sequenceDiagramCommand.ts`, `src/app/exportCommand.ts`) imports the
 * emitter it wants and hands the text to a delivery mechanism of its own. The
 * reason is structural rather than accidental — see the dated amendment on
 * decisions/03-pluggable-renderers-plantuml-first.md — so the port was retired
 * in the wave-2 clean-code sprint (boards/project-backlog/31, KISS 0.65 /
 * DEAD 0.45) rather than left as an interface nothing implements twice.
 */

export type {
  ActionLabel,
  EmitActivityDiagramOptions,
  EmitClassDiagramOptions,
  EmitSequenceDiagramOptions,
  EmitUseCaseDiagramOptions,
} from './plantuml';
export {
  DEFAULT_ACTIVITY_HEADER,
  DEFAULT_HEADER,
  DEFAULT_SEQUENCE_HEADER,
  NO_BRANCHES_CAVEAT,
  STATIC_CALL_CAVEAT,
  emitActivityDiagram,
  DEFAULT_USE_CASE_HEADER,
  emitClassDiagram,
  emitSequenceDiagram,
  emitUseCaseDiagram,
} from './plantuml';
