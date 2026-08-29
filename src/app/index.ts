/**
 * Use cases: the driving side of the hexagon.
 *
 * One module per user gesture. Each takes its adapters as constructor
 * arguments — the composition root (`src/extension.ts`) is the only place that
 * ever calls `new` on one.
 */

export type { ClassDiagramCommand, ClassDiagramDeps, GeneratedDiagram } from './classDiagramCommand';
export { createClassDiagramCommand } from './classDiagramCommand';
