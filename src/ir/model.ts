/**
 * The language-neutral UML intermediate representation.
 *
 * This module is the single contract between the harvest layer and every
 * renderer (decisions/02-language-neutral-uml-ir.md). It is pure TypeScript:
 * no `vscode` import, no I/O, no async — so it runs under bare vitest and can
 * be shared verbatim with the canvas webview.
 *
 * Nothing language-specific may leak in. Where a language server cannot supply
 * a field, the field is optional or the value is `'unknown'`; where a whole
 * capability is missing, the entity says so through its `completeness` flags
 * (decisions/07-phased-harvest-strategy.md) so renderers badge partial data
 * instead of silently lying.
 */

/** Bumped when a change to the shapes below is not backward compatible. */
export const IR_VERSION = '1';

// ---------------------------------------------------------------------------
// Source locations
// ---------------------------------------------------------------------------

/** Zero-based, matching both LSP and VS Code position semantics. */
export interface Position {
  readonly line: number;
  readonly character: number;
}

export interface Range {
  readonly start: Position;
  readonly end: Position;
}

/**
 * Where an element lives. `uri` is the document URI as a string (e.g.
 * `file:///work/src/Library.ts`) — a string, not a `vscode.Uri`, so the IR
 * crosses the webview bridge unchanged.
 */
export interface SourceLocation {
  readonly uri: string;
  readonly range: Range;
}

// ---------------------------------------------------------------------------
// Vocabulary
// ---------------------------------------------------------------------------

/**
 * The union of entity flavours we can represent across languages. `struct` and
 * `trait` exist because Go/Rust/C# report them distinctly and collapsing them
 * into `class` would lose information a renderer may want to show;
 * `unknown` is the honest answer when a server reports a kind we cannot map.
 */
export type EntityKind = 'class' | 'interface' | 'enum' | 'struct' | 'trait' | 'unknown';

export type MemberKind = 'field' | 'method' | 'property' | 'constructor' | 'enumMember';

/**
 * `package` covers Java's default access and Go's lowercase (package-private)
 * identifiers. `unknown` is used whenever the server reports no modifier —
 * it must never be silently rewritten to `public`.
 */
export type Visibility = 'public' | 'private' | 'protected' | 'package' | 'unknown';

export type RelationshipKind = 'inheritance' | 'implementation' | 'association' | 'dependency';

/** How much of one axis of an entity we actually managed to harvest. */
export type CompletenessLevel = 'full' | 'partial' | 'none';

/**
 * Per-entity provenance. Each axis answers "how far did the harvest get?", not
 * "how much is there" — `members: 'full'` on an empty interface is correct.
 *
 * - `members`      — did we enumerate the entity's members?
 * - `inheritance`  — did we resolve supertypes/implemented interfaces?
 *                    `'none'` on a TypeScript or Rust entity is expected: those
 *                    servers ship no type hierarchy provider.
 * - `associations` — did we resolve typed member references to other entities?
 *                    `'none'` until harvest phase 3 runs.
 */
export interface Completeness {
  readonly members: CompletenessLevel;
  readonly inheritance: CompletenessLevel;
  readonly associations: CompletenessLevel;
}

export const COMPLETENESS_NONE: Completeness = {
  members: 'none',
  inheritance: 'none',
  associations: 'none',
};

export const COMPLETENESS_FULL: Completeness = {
  members: 'full',
  inheritance: 'full',
  associations: 'full',
};

// ---------------------------------------------------------------------------
// Nodes and edges
// ---------------------------------------------------------------------------

/**
 * A stable entity identifier of the form `<uri>#<qualifiedName>`, e.g.
 * `file:///work/src/library.ts#Library.Book`. Build one with
 * {@link makeEntityId} rather than by hand.
 *
 * Stability matters twice over: incremental re-harvests diff against the
 * previous model by id, and the canvas keeps node positions keyed by id.
 */
export type EntityId = string;

export interface UmlMember {
  readonly name: string;
  readonly kind: MemberKind;
  /**
   * Display-only signature text, taken from `DocumentSymbol.detail`. Its format
   * is per-server and ungrammared — render it, never parse it
   * (docs/04-research-lsp-capabilities.md §2).
   */
  readonly detail?: string;
  readonly visibility?: Visibility;
  readonly isStatic?: boolean;
  readonly isAbstract?: boolean;
  readonly location: SourceLocation;
}

export interface UmlEntity {
  readonly id: EntityId;
  /** The display name, e.g. `Book`. */
  readonly name: string;
  /** Dotted path within the document, e.g. `Library.Book` for a nested type. */
  readonly qualifiedName: string;
  readonly kind: EntityKind;
  readonly members: readonly UmlMember[];
  readonly location: SourceLocation;
  readonly completeness: Completeness;
}

/**
 * A directed edge between two entities. `from`/`to` are {@link EntityId}s; an
 * endpoint may point outside `UmlModel.entities` when the target was out of
 * harvest scope, so renderers must tolerate dangling edges (drop them, or draw
 * a stub) rather than assume resolution.
 */
export interface UmlRelationship {
  readonly from: EntityId;
  readonly to: EntityId;
  readonly kind: RelationshipKind;
  /** Display-only, e.g. the member name that produced an association. */
  readonly label?: string;
}

// ---------------------------------------------------------------------------
// The model
// ---------------------------------------------------------------------------

export interface HarvestScope {
  readonly kind: 'file' | 'folder' | 'workspace';
  /** The document or folder URI the user selected; absent for `workspace`. */
  readonly uri?: string;
}

/**
 * Provenance carried with a model.
 *
 * There was a `phases` field here — the phases of
 * decisions/07-phased-harvest-strategy.md that contributed — written by the
 * harvest passes and unioned by {@link mergeModels}. Nothing ever read it:
 * per-entity `completeness` is what renderers and the UI actually consult, and
 * it answers the useful question ("how far did we get *on this type*") rather
 * than the bookkeeping one ("which pass ran"). Dropped in the wave-2 clean-code
 * sprint (boards/project-backlog/31, KISS 0.35) rather than kept as a field two
 * writers had to remember to set.
 */
export interface UmlModelMeta {
  readonly irVersion: string;
  /** ISO 8601. The model is a snapshot of a workspace, never a persisted doc. */
  readonly generatedAt: string;
  readonly scope?: HarvestScope;
  /** Human-readable degradation notes, surfaced in the UI. */
  readonly notes?: readonly string[];
}

export interface UmlModel {
  readonly entities: readonly UmlEntity[];
  readonly relationships: readonly UmlRelationship[];
  readonly meta: UmlModelMeta;
}

// ---------------------------------------------------------------------------
// Identity
// ---------------------------------------------------------------------------

const ID_SEPARATOR = '#';

export function makeEntityId(uri: string, qualifiedName: string): EntityId {
  return `${uri}${ID_SEPARATOR}${qualifiedName}`;
}

/**
 * Build a {@link SourceLocation} that is **plain data all the way down**.
 *
 * This is not defensive tidying, it is the fix for a shipped bug
 * (boards/project-backlog/32). `PlainDocumentSymbol` says a
 * `vscode.DocumentSymbol` is *structurally* assignable to it, and it is — so the
 * mapper used to store the provider's own `vscode.Range` object in the IR. In
 * the extension host that is invisible: `range.start.line` reads fine through
 * the getter, and `canvasRender.test.ts` asserted exactly that.
 *
 * A webview is a different process. `webview.postMessage` serialises, and
 * `vscode.Range` carries a `toJSON` that answers `[start, end]` — measured, not
 * assumed: a real host delivered `[{"line":3,…},{"line":7,…}]` to a real
 * webview. So `range.start` arrived `undefined`, and the canvas threw on the
 * first member row of any real harvest. Every picture that ever worked was a
 * Storybook fixture, which is built from object literals and therefore fine.
 *
 * Rebuilding the four numbers here is the whole repair: the IR's contract
 * already says it crosses the bridge unchanged (see this file's header), and
 * this is what makes that true. Anything constructing a `SourceLocation` from
 * provider output must come through here.
 */
export function makeSourceLocation(uri: string, range: Range): SourceLocation {
  return {
    uri,
    range: {
      start: { line: range.start.line, character: range.start.character },
      end: { line: range.end.line, character: range.end.character },
    },
  };
}

/**
 * Split an id back into its parts, or `undefined` if it is not a well-formed
 * id. Splits on the LAST separator: a qualified name never contains `#`, but a
 * URI (fragments, encoded paths) may.
 */
export function parseEntityId(id: EntityId): { uri: string; qualifiedName: string } | undefined {
  const at = id.lastIndexOf(ID_SEPARATOR);
  if (at <= 0 || at === id.length - 1) {
    return undefined;
  }
  return { uri: id.slice(0, at), qualifiedName: id.slice(at + 1) };
}

/**
 * A stable, collision-free key for a relationship — usable directly as an edge
 * id by renderers that need one (svelte-flow does). Labels are excluded: two
 * associations between the same pair differing only in label are the same edge
 * as far as identity goes, and merging keeps the first label.
 */
export function makeRelationshipKey(relationship: UmlRelationship): string {
  return `${relationship.kind}|${relationship.from}|${relationship.to}`;
}

/** Members are identified by kind, name and position — overloads differ by position. */
function memberKey(member: UmlMember): string {
  const { uri, range } = member.location;
  return `${member.kind}|${member.name}|${uri}|${range.start.line}:${range.start.character}`;
}

// ---------------------------------------------------------------------------
// Construction
// ---------------------------------------------------------------------------

export interface CreateModelInput {
  readonly entities?: readonly UmlEntity[];
  readonly relationships?: readonly UmlRelationship[];
  readonly meta?: Partial<UmlModelMeta>;
}

/**
 * Build a model, filling in `meta.irVersion` and defaulting `meta.generatedAt`
 * to now. Callers that need a deterministic timestamp (tests, golden files)
 * pass one explicitly.
 */
export function createModel(input: CreateModelInput = {}): UmlModel {
  return {
    entities: input.entities ?? [],
    relationships: input.relationships ?? [],
    meta: {
      ...input.meta,
      irVersion: IR_VERSION,
      generatedAt: input.meta?.generatedAt ?? new Date().toISOString(),
    },
  };
}

// ---------------------------------------------------------------------------
// Merging
// ---------------------------------------------------------------------------

const COMPLETENESS_RANK: Record<CompletenessLevel, number> = { none: 0, partial: 1, full: 2 };

/**
 * Knowledge only accumulates across harvest passes, so each axis takes the max.
 *
 * Module-private: the only caller is {@link mergeEntities}, which is the one
 * place two observations of the same entity ever meet.
 */
function mergeCompleteness(a: Completeness, b: Completeness): Completeness {
  const best = (x: CompletenessLevel, y: CompletenessLevel): CompletenessLevel =>
    COMPLETENESS_RANK[x] >= COMPLETENESS_RANK[y] ? x : y;
  return {
    members: best(a.members, b.members),
    inheritance: best(a.inheritance, b.inheritance),
    associations: best(a.associations, b.associations),
  };
}

/**
 * Fold a later observation of the same entity into an earlier one. `base` wins
 * on scalars it already has; `next` only fills gaps and contributes members.
 * Callers must pass two entities with the same id.
 */
export function mergeEntities(base: UmlEntity, next: UmlEntity): UmlEntity {
  const members = [...base.members];
  const seen = new Set(members.map(memberKey));
  for (const member of next.members) {
    const key = memberKey(member);
    if (!seen.has(key)) {
      seen.add(key);
      members.push(member);
    }
  }
  return {
    ...base,
    // A later pass may identify a kind the first pass could not.
    kind: base.kind === 'unknown' ? next.kind : base.kind,
    members,
    completeness: mergeCompleteness(base.completeness, next.completeness),
  };
}

/**
 * Combine models from successive harvest passes (or from per-file harvests)
 * into one. Entities are deduped by id and folded with {@link mergeEntities};
 * relationships are deduped by {@link makeRelationshipKey}, first label wins.
 * Order is first-seen and therefore deterministic — renderers and golden tests
 * depend on that.
 *
 * Merging is a pure fold: it never drops a relationship whose endpoints are
 * absent, because a later pass may supply them.
 */
export function mergeModels(...models: readonly UmlModel[]): UmlModel {
  const entities = new Map<EntityId, UmlEntity>();
  const relationships = new Map<string, UmlRelationship>();

  for (const model of models) {
    for (const entity of model.entities) {
      const existing = entities.get(entity.id);
      entities.set(entity.id, existing ? mergeEntities(existing, entity) : entity);
    }
    for (const relationship of model.relationships) {
      const key = makeRelationshipKey(relationship);
      const existing = relationships.get(key);
      if (!existing) {
        relationships.set(key, relationship);
      } else if (existing.label === undefined && relationship.label !== undefined) {
        relationships.set(key, { ...existing, label: relationship.label });
      }
    }
  }

  return {
    entities: [...entities.values()],
    relationships: [...relationships.values()],
    meta: mergeMeta(models.map((model) => model.meta)),
  };
}

function mergeMeta(metas: readonly UmlModelMeta[]): UmlModelMeta {
  const notes = new Set<string>();
  let generatedAt = '';
  let scope: HarvestScope | undefined;

  for (const meta of metas) {
    for (const note of meta.notes ?? []) {
      notes.add(note);
    }
    // The merged snapshot is only as fresh as its newest contribution.
    if (meta.generatedAt > generatedAt) {
      generatedAt = meta.generatedAt;
    }
    scope ??= meta.scope;
  }

  return {
    irVersion: IR_VERSION,
    generatedAt: generatedAt === '' ? new Date().toISOString() : generatedAt,
    ...(scope ? { scope } : {}),
    ...(notes.size > 0 ? { notes: [...notes] } : {}),
  };
}
