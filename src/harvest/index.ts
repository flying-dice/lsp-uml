/**
 * Driven adapter: the ONLY place in the codebase that executes VS Code
 * provider commands (`vscode.executeDocumentSymbolProvider`,
 * `vscode.executeImplementationProvider`, …). It maps their output into the IR
 * and their failures into a sparser-but-honest model, so nothing above this
 * layer ever sees a `vscode` symbol type or a rejected `executeCommand`
 * promise.
 *
 * The composition root (`src/extension.ts`) should import the `SymbolSource`
 * *type* and construct `VscodeSymbolSource`; everything else should depend on
 * the port alone.
 *
 * Phase 1 of decisions/07-phased-harvest-strategy.md is implemented
 * (boards/project-backlog/01, 04): structure plus inheritance/implementation
 * edges. Phases 2 (call-hierarchy dependencies) and 3 (typed associations)
 * land later and fold in through `mergeModels`.
 */

export type {
  CallGraphOptions,
  CallGraphOutcome,
  CallGraphSource,
  CancellationLike,
  HarvestOptions,
  HarvestProgress,
  ResolvedCallable,
  SymbolSource,
} from './ports';

export type { VscodeSymbolSourceOptions } from './vscodeSymbolSource';
export { VscodeSymbolSource } from './vscodeSymbolSource';

export type { VscodeCallGraphSourceOptions } from './vscodeCallGraphSource';
export { VscodeCallGraphSource } from './vscodeCallGraphSource';

// Pure mapping surface — exported for tests and for any future non-VS Code
// symbol source that wants to reuse the LSP-shape → IR translation.
export type { MappedDocument, PlainDocumentSymbol, PlainLocation } from './mapSymbols';
export {
  STRUCTURE_ONLY,
  SymbolKindCode,
  hierarchyKindFor,
  isEntitySymbol,
  mapDocument,
  mapDocumentModel,
  mapDocumentSymbols,
  relationshipsFromImplementations,
  resolveDeclarationAt,
  resolveEntityAt,
  toEntityKind,
  toMemberKind,
  withCompletenessAxis,
  withMemberDetails,
} from './mapSymbols';

// Hover → display signature (decisions/15-hover-display-signatures.md). Pure,
// and display-only by contract: nothing structural may ever read its output.
export type { HoverSignatureInput, PlainHover } from './hoverSignature';
export {
  MAX_SIGNATURE_LENGTH,
  cleanHoverSignature,
  firstCodeBlock,
  hoverMarkdown,
} from './hoverSignature';

// The sequence-diagram mapping surface (decisions/08). Pure, like mapSymbols.
export type {
  DescribedCallable,
  EnclosingCallable,
  PlainCallHierarchyItem,
  PlainOutgoingCall,
  UnorderedCall,
} from './mapCalls';
export {
  CallGraphBuilder,
  decideMarker,
  describeCallable,
  fileNameOf,
  findEnclosingCallable,
  firstCallSite,
  isCallableKind,
  isWorkspaceUri,
  orderCalls,
  sortByCallSite,
} from './mapCalls';
