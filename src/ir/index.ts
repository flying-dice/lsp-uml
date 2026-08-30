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
  CreateModelInput,
  EntityId,
  EntityKind,
  HarvestPhase,
  HarvestScope,
  MemberKind,
  Position,
  Range,
  RelationshipKind,
  SourceLocation,
  UmlEntity,
  UmlMember,
  UmlModel,
  UmlModelMeta,
  UmlRelationship,
  Visibility,
} from './model';

export {
  COMPLETENESS_FULL,
  COMPLETENESS_NONE,
  IR_VERSION,
  createModel,
  findEntity,
  makeEntityId,
  makeRelationshipKey,
  mergeCompleteness,
  mergeEntities,
  mergeModels,
  parseEntityId,
} from './model';

/**
 * The driven-side ports (`src/ir/ports.ts`). They live in the core because a
 * port belongs to the side that needs it: `src/app/` states these contracts and
 * `src/harvest/` satisfies them. `src/harvest/ports.ts` still re-exports them
 * for importers that have not moved yet.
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
  OrderableCall,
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
  BuildScene3dOptions,
  CallBudget,
  Scene3dMeta,
  Scene3dModel,
  SceneFlow,
  SceneLink,
  SceneSphere,
  Vec3,
} from './scene3d';

export {
  MAX_ENTITIES,
  SCENE3D_VERSION,
  STATIC_CALL_DISCLOSURE,
  buildScene3dModel,
} from './scene3d';

export {
  callsFrom,
  createCallGraph,
  findCallNode,
  findParticipant,
  isExternalParticipantId,
  makeCallNodeId,
  makeExternalParticipantId,
  makeParticipantId,
  mergeCallGraphs,
  orderCallsFrom,
  participantOf,
  participantsInFirstUseOrder,
  qualifiedCallName,
  withoutExternals,
} from './callGraph';
