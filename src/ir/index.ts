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
