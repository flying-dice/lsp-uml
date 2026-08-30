/**
 * Driven adapter: the ONLY place in the codebase that executes VS Code
 * provider commands (`vscode.executeDocumentSymbolProvider`,
 * `vscode.executeImplementationProvider`, …). It maps their output into the IR
 * and their failures into a sparser-but-honest model, so nothing above this
 * layer ever sees a `vscode` symbol type or a rejected `executeCommand`
 * promise.
 *
 * Phase 1 of decisions/07-phased-harvest-strategy.md is implemented
 * (boards/project-backlog/01, 04): structure plus inheritance/implementation
 * edges. Phases 2 (call-hierarchy dependencies) and 3 (typed associations)
 * land later and fold in through `mergeModels`.
 *
 * ## What this barrel is for
 *
 * **The two adapter classes, and nothing else.** Card 31 found it re-exporting
 * some thirty internal mapping symbols — `mapDocument`, `toMemberKind`,
 * `firstCallSite`, `CallGraphBuilder` — none of which any production module
 * imported. A public surface that wide is a standing invitation for a renderer
 * or a use case to reach into the mapping layer, which CLAUDE.md boundary 1
 * forbids; a barrel is the one place where that reach is a one-line change and
 * nobody notices.
 *
 * The internals are still exported from *their own modules*, so tests import
 * them directly (`from '../../harvest/mapSymbols'`). That is deliberate: a deep
 * import is visible in review and says "this is a unit test of an internal",
 * whereas the same symbol arriving through the package barrel says "this is
 * public API".
 *
 * The **ports** are not re-exported here either — they live in `src/ir/ports.ts`
 * now, because a port belongs to the side that needs it. Card 31's wave-2 pass
 * finished that migration: every importer (`src/app/**`, this package's own
 * adapters and passes) names `src/ir` directly, and the deprecated
 * `./ports.ts` bridge is gone.
 */

export type { VscodeSymbolSourceOptions } from './vscodeSymbolSource';
export { VscodeSymbolSource } from './vscodeSymbolSource';

export type { VscodeCallGraphSourceOptions } from './vscodeCallGraphSource';
export { VscodeCallGraphSource } from './vscodeCallGraphSource';

export type { VscodeUseCaseSourceOptions } from './vscodeUseCaseSource';
export { VscodeUseCaseSource } from './vscodeUseCaseSource';
