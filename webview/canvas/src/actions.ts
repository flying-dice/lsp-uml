/**
 * What a node can ask the canvas to do, handed down through Svelte context.
 *
 * svelte-flow instantiates node components itself, so a node cannot be passed
 * the bridge as a prop — and stuffing callbacks into `node.data` would make the
 * data cease to be the plain, serialisable, testable record that `graph.ts`
 * builds. Context is the seam: `App.svelte` publishes one object, every node
 * component reads it, and `graph.ts` stays a pure mapper.
 *
 * The verbs are exactly the interactions
 * features/canvas-interaction.feature and
 * features/generate-sequence-diagram.feature ask for, and each maps to one
 * outbound bridge message or one pure state transition — nothing here talks to
 * the host directly.
 *
 * Both views publish the same object: `reveal` is what a class member row, a
 * ghost stub, a lifeline header and a message arrow all do, so it stays one
 * verb rather than growing a `revealCall` twin.
 */

import { getContext, setContext } from 'svelte';

import type {
  EntityKind,
  MemberKind,
  ParticipantKind,
  SourceLocation,
  Visibility,
} from '../../../src/ir';

export interface CanvasActions {
  /** "Go to Source" — for an entity header, a member row, or a ghost stub. */
  reveal(location: SourceLocation): void;
  /** Remember which node the user is on; persisted through `stateChanged`. */
  select(entityId: string): void;
  /** Show/hide one node's members compartment. */
  toggleCollapsed(entityId: string): void;
  /** "Expand Related Types" — posts `expandEntity` to the host. */
  expandEntity(entityId: string): void;
  /**
   * "Follow this truncated call" — posts `expandCall` to the host
   * (sequence view only, card 28). `location` is the callee's declaration:
   * where the host aims the deeper walk.
   */
  expandCall(callNodeId: string, location: SourceLocation): void;
}

const CANVAS_ACTIONS = Symbol('lsp-uml.canvas.actions');

export function setCanvasActions(actions: CanvasActions): void {
  setContext(CANVAS_ACTIONS, actions);
}

export function getCanvasActions(): CanvasActions {
  return getContext<CanvasActions>(CANVAS_ACTIONS);
}

// ---------------------------------------------------------------------------
// Presentation vocabulary
//
// Kept here rather than inside the components so it is one importable table
// with one place to change, and so the headless check can assert against the
// same constants the DOM is built from.
//
// Every table is keyed by its IR union rather than by `string`. That is not
// decoration: `Record<string, string>` made a lookup for a kind nobody had
// written return `undefined` silently — which is why every call site carries a
// `?? ''` — and it let the tables fall behind the IR without a compile error.
// `Record<Visibility, string>` is exhaustive by construction, so adding a
// member to the IR union breaks this file until someone decides what it looks
// like.
// ---------------------------------------------------------------------------

/**
 * UML visibility glyphs. `unknown` renders nothing — never guess `public`.
 *
 * TODO: clean-code (card 31, DRY 0.55) — this table and the PlantUML emitter's
 * `VISIBILITY_SYMBOL` (src/render/plantuml/emit.ts:308) are the same UML
 * vocabulary maintained twice, and they had already silently diverged: this one
 * used U+2212 MINUS SIGN for `private` where the emitter uses ASCII `-`, so the
 * canvas and the `.puml` disagreed about the same member. Aligned here to the
 * emitter's ASCII set. The real fix is one table in `src/ir/` that both import;
 * `src/render/**` is another agent's area this sprint, so the hoist is handed
 * over rather than done half-way.
 */
export const VISIBILITY_GLYPHS: Record<Visibility, string> = {
  public: '+',
  private: '-',
  protected: '#',
  package: '~',
  unknown: '',
};

export const VISIBILITY_TITLES: Record<Visibility, string> = {
  public: 'public',
  private: 'private',
  protected: 'protected',
  package: 'package-private',
  unknown: 'visibility not reported by the language server',
};

/** One glyph per member kind, in place of an icon font we would have to ship. */
export const MEMBER_GLYPHS: Record<MemberKind, string> = {
  field: '•',
  property: '◆',
  method: 'ƒ',
  constructor: '⊙',
  enumMember: '▪',
};

/**
 * The UML stereotype drawn above the name. `class` gets none — an unadorned box
 * *is* a class — which is the convention PlantUML and every UML tool follows.
 */
export const KIND_STEREOTYPES: Record<EntityKind, string> = {
  class: '',
  interface: '«interface»',
  enum: '«enumeration»',
  struct: '«struct»',
  trait: '«trait»',
  unknown: '«type»',
};

/**
 * The stereotype above a lifeline's name (card 28).
 *
 * `entity` gets none, for the same reason `class` does: a plain participant box
 * is a type. `module` and `external` are the two that need saying, and both are
 * claims the harvest makes explicitly (decisions/08) rather than guesses — a
 * `module` lifeline is a free function's file, an `external` one is outside the
 * workspace.
 */
export const PARTICIPANT_STEREOTYPES: Record<ParticipantKind, string> = {
  entity: '',
  module: '«module»',
  external: '«external»',
};
