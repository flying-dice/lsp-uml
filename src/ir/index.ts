/**
 * Core domain: the language-neutral UML IR.
 *
 * Everything downstream — harvest, renderers, the canvas webview — imports the
 * IR from here and nowhere else. This barrel must stay free of `vscode` and of
 * any adapter import (enforced by the boundary rules in eslint.config.mjs).
 */

export type {
  Completeness,
  CompletenessLevel,
  EntityId,
  EntityKind,
  HarvestScope,
  MemberKind,
  Position,
  Range,
  RelationshipKind,
  SourceLocation,
  UmlEntity,
  UmlMember,
  UmlModel,
  UmlRelationship,
  Visibility,
} from './model';

export {
  COMPLETENESS_FULL,
  COMPLETENESS_NONE,
  IR_VERSION,
  createModel,
  makeEntityId,
  makeRelationshipKey,
  makeSourceLocation,
  mergeEntities,
  mergeModels,
  parseEntityId,
} from './model';

/** UML notation shared by every view — visibility glyphs (`./displayVocab.ts`). */
export { VISIBILITY_GLYPHS } from './displayVocab';

/**
 * The driven-side ports (`src/ir/ports.ts`). They live in the core because a
 * port belongs to the side that needs it: `src/app/` states these contracts and
 * `src/harvest/` satisfies them. every importer names this barrel or
 * `./ports` directly since card 31.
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
  UseCaseOptions,
  UseCaseOutcome,
  UseCaseSource,
} from './ports';

/** Which files a diagram was built from, and whether a URI is inside a scope (`./contributing.ts`). */
export { contributingUrisOfGraph, contributingUrisOfModel, scopeContains } from './contributing';

/** Questions about a model's members that more than one caller asks (`./memberQueries.ts`). */
export type { CallableMember } from './memberQueries';
export {
  CALLABLE_MEMBER_KINDS,
  callableMembers,
  isCallableMemberKind,
} from './memberQueries';

/**
 * The call graph — the sequence-diagram IR
 * (decisions/08-sequence-call-model.md). A sibling of `UmlModel`, deliberately
 * not folded into it: a message list is ordered and keeps duplicates, which are
 * exactly the invariants `mergeModels` breaks.
 */
export type {
  Call,
  CallGraph,
  CallGraphMeta,
  CallMarker,
  CallNode,
  CallNodeId,
  CallParticipant,
  CreateCallGraphInput,
  ParticipantId,
  ParticipantKind,
} from './callGraph';

/**
 * The 3D system view's scene model (decisions/16-3d-system-view.md, card 30) —
 * a `UmlModel` plus bounded `CallGraph`s projected into spheres, lines and
 * flow edges with finished coordinates. It lives here, beside the two IR
 * structures it is derived from, because it must be `vscode`-free: it crosses
 * `src/threeBridge/` into a webview, exactly as `UmlModel` crosses
 * `src/canvasBridge/`.
 */
export type {
  CallBudget,
  Scene3dModel,
  SceneFlow,
  SceneLink,
  SceneSphere,
  Vec3,
} from './scene3d';

export {
  MAX_ENTITIES,
  STATIC_CALL_DISCLOSURE,
  buildScene3dModel,
} from './scene3d';

export {
  createCallGraph,
  makeCallNodeId,
  makeExternalParticipantId,
  makeParticipantId,
  mergeCallGraphs,
  orderCallsFrom,
  participantsInFirstUseOrder,
  withoutExternals,
} from './callGraph';

/**
 * The use-case model — the derived use-case view's IR
 * (decisions/17-derived-use-case-view.md). A third sibling of `UmlModel` and
 * `CallGraph`: a bipartite graph with counted edges and a boundary, whose
 * invariants neither of the other two can hold.
 */
export type {
  ActorId,
  CreateUseCaseModelInput,
  UseCase,
  UseCaseActor,
  UseCaseBoundary,
  UseCaseCaps,
  UseCaseId,
  UseCaseLink,
  UseCaseMeta,
  UseCaseModel,
  UseCaseProvenance,
} from './useCase';

export {
  EMPTY_USE_CASE_CAPS,
  EXTERNAL_MODULE,
  contributingUrisOfUseCases,
  createUseCaseModel,
  danglingLinks,
  makeActorId,
  makeUseCaseId,
  orderedUseCaseModel,
} from './useCase';
