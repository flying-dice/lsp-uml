/**
 * Pure LSP-shape → UML-IR mapping. **No `vscode` import**, no I/O, no async —
 * so vitest can cover every branch with fabricated symbol trees, and the
 * adapter (`vscodeSymbolSource.ts`) stays a thin shell that only fetches data.
 *
 * Input is `PlainDocumentSymbol`: `vscode.DocumentSymbol` reduced to plain data
 * (numeric `kind`, plain ranges). A `vscode.DocumentSymbol` is structurally
 * assignable to it, so the adapter passes provider output through unchanged.
 *
 * Two rules from the card-01 spike shape this module, both verified against a
 * live tsserver in `src/test/integration/lspProbe.test.ts`:
 *
 *  1. **Kind mapping is context-sensitive.** tsserver reports enum members as
 *     `SymbolKind.Variable`, not `EnumMember`. A flat lookup table would label
 *     `LoanStatus.Active` a field. Every child is therefore mapped *knowing its
 *     parent's kind*.
 *  2. **`detail` is display-only and often absent.** tsserver returns `""` for
 *     every member. Empty details are dropped rather than stored as empty
 *     strings, so a renderer can test `detail === undefined` and mean it. The
 *     string is never parsed for structure (the zero-parser rule).
 */

import type {
  Completeness,
  EntityKind,
  MemberKind,
  Position,
  Range,
  UmlEntity,
  UmlMember,
  UmlModel,
  UmlRelationship,
} from '../ir';
import { createModel, makeEntityId } from '../ir';

// ---------------------------------------------------------------------------
// Input shapes
// ---------------------------------------------------------------------------

/**
 * `vscode.SymbolKind`'s numeric values, restated so this module needs no
 * `vscode` import. VS Code's enum is **zero-based** and therefore off by one
 * from the LSP wire protocol's — a trap worth naming, since research notes and
 * server docs quote the LSP numbers.
 */
export const SymbolKindCode = {
  File: 0,
  Module: 1,
  Namespace: 2,
  Package: 3,
  Class: 4,
  Method: 5,
  Property: 6,
  Field: 7,
  Constructor: 8,
  Enum: 9,
  Interface: 10,
  Function: 11,
  Variable: 12,
  Constant: 13,
  String: 14,
  Number: 15,
  Boolean: 16,
  Array: 17,
  Object: 18,
  Key: 19,
  Null: 20,
  EnumMember: 21,
  Struct: 22,
  Event: 23,
  Operator: 24,
  TypeParameter: 25,
} as const;

/** `vscode.DocumentSymbol` reduced to transferable plain data. */
export interface PlainDocumentSymbol {
  readonly name: string;
  /** Free-form signature text; empty or absent on many servers. */
  readonly detail?: string;
  /** A `vscode.SymbolKind` value — see {@link SymbolKindCode}. */
  readonly kind: number;
  /** The whole declaration, body included. */
  readonly range: Range;
  /** Just the identifier — the position to aim provider commands at. */
  readonly selectionRange: Range;
  readonly children?: readonly PlainDocumentSymbol[];
}

// ---------------------------------------------------------------------------
// Kind mapping
// ---------------------------------------------------------------------------

const ENTITY_KINDS: ReadonlyMap<number, EntityKind> = new Map([
  [SymbolKindCode.Class, 'class'],
  [SymbolKindCode.Interface, 'interface'],
  [SymbolKindCode.Enum, 'enum'],
  [SymbolKindCode.Struct, 'struct'],
]);
// Deliberately absent: `Object`. Servers use it for anonymous shapes — and the
// JSON language server uses it for every `{}` in a config file. Admitting it
// would fill a workspace diagram with boxes named `dependencies`. Rust traits
// arrive as `Interface`, which is why `EntityKind` has `trait` but nothing here
// produces it.

/**
 * Containers that hold types without being types themselves: modules,
 * namespaces, packages. We do not emit a box for them — we recurse through
 * them and let their name become part of the nested type's qualified name.
 */
const CONTAINER_KINDS: ReadonlySet<number> = new Set([
  SymbolKindCode.Module,
  SymbolKindCode.Namespace,
  SymbolKindCode.Package,
  SymbolKindCode.File,
]);

const CALLABLE_KINDS: ReadonlySet<number> = new Set([
  SymbolKindCode.Method,
  SymbolKindCode.Function,
  SymbolKindCode.Operator,
]);

/**
 * Value-ish members. `Variable`/`Constant` appear here because servers reach
 * for them liberally — inside an `Enum` they mean enum members (tsserver), and
 * inside a class they mean fields.
 */
const VALUE_KINDS: ReadonlySet<number> = new Set([
  SymbolKindCode.Field,
  SymbolKindCode.Variable,
  SymbolKindCode.Constant,
  SymbolKindCode.Event,
]);

/** True when this symbol should become a box on the diagram. */
export function isEntitySymbol(kind: number): boolean {
  return ENTITY_KINDS.has(kind);
}

export function toEntityKind(kind: number): EntityKind {
  return ENTITY_KINDS.get(kind) ?? 'unknown';
}

/**
 * Map a child symbol to a member kind, **given the kind of the type that
 * contains it**. Returns `undefined` for children that are not members at all
 * (a nested type, a type parameter, a stray `File` node) — the caller decides
 * whether to recurse into them or ignore them.
 */
export function toMemberKind(childKind: number, parentKind: EntityKind): MemberKind | undefined {
  // Card-01 finding: tsserver reports enum members as `Variable`. Anything a
  // server hangs off an enum that could plausibly be a value IS an enum member.
  if (parentKind === 'enum') {
    if (childKind === SymbolKindCode.EnumMember || VALUE_KINDS.has(childKind)) {
      return 'enumMember';
    }
  }
  if (childKind === SymbolKindCode.EnumMember) {
    return 'enumMember';
  }
  if (childKind === SymbolKindCode.Constructor) {
    return 'constructor';
  }
  if (childKind === SymbolKindCode.Property) {
    return 'property';
  }
  if (CALLABLE_KINDS.has(childKind)) {
    return 'method';
  }
  if (VALUE_KINDS.has(childKind)) {
    return 'field';
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Document → entities
// ---------------------------------------------------------------------------

/**
 * Structure harvested; nothing else attempted yet. Phase 1 always enumerates
 * members exhaustively, so `members` is `'full'`; the other two axes are filled
 * in by later passes (or stay `'none'`, which is the honest answer for
 * TypeScript and Rust — docs/07-ir-reference.md).
 */
export const STRUCTURE_ONLY: Completeness = {
  members: 'full',
  inheritance: 'none',
  associations: 'none',
};

function positionBefore(a: Range, b: Range): number {
  return a.start.line - b.start.line || a.start.character - b.start.character;
}

function cleanDetail(detail: string | undefined): string | undefined {
  const trimmed = detail?.trim();
  return trimmed === undefined || trimmed === '' ? undefined : trimmed;
}

function toMember(symbol: PlainDocumentSymbol, uri: string, kind: MemberKind): UmlMember {
  const detail = cleanDetail(symbol.detail);
  return {
    name: symbol.name,
    kind,
    ...(detail === undefined ? {} : { detail }),
    // `DocumentSymbol` carries no modifiers and there is no other provider that
    // reports them, so visibility is genuinely unknown. docs/07-ir-reference.md
    // forbids quietly promoting that to `public`.
    visibility: 'unknown',
    location: { uri, range: symbol.range },
  };
}

export interface MappedDocument {
  readonly entities: readonly UmlEntity[];
  /**
   * Entity id → the range of its *identifier* (`DocumentSymbol.selectionRange`).
   *
   * Two jobs, and the second one is load-bearing:
   *
   *  1. Provider commands must be aimed at the name, not at the declaration's
   *     first character — asking about the `class` keyword resolves to nothing.
   *  2. It is the filter that keeps false hierarchy edges out. See
   *     {@link resolveDeclarationAt}.
   *
   * `UmlEntity` has no room for a second location — the IR is the renderers'
   * contract and "where to point provider commands" means nothing to a
   * renderer — so identifiers travel beside the model, inside harvest only.
   */
  readonly anchors: ReadonlyMap<string, Range>;
  /**
   * Entity id → one identifier range per member, **index-aligned with
   * `entity.members` after the sort**.
   *
   * Same job as {@link anchors} one level down, and needed for the same reason:
   * the signature pass (decisions/15-hover-display-signatures.md) asks the hover
   * provider about a member, and a hover must be aimed at the member's *name*.
   * `member.location.range` is the whole declaration, whose first character is a
   * modifier (`public readonly id: string` starts at `public`) — a position the
   * server describes as nothing at all.
   */
  readonly memberAnchors: ReadonlyMap<string, readonly Range[]>;
}

/**
 * Flatten one document's symbol tree into entities.
 *
 * - Namespaces/modules contribute to qualified names but get no box.
 * - A type nested inside another type becomes its own entity
 *   (`Outer.Inner`), not a member of the outer one.
 * - Members are sorted by source position. Provider order is not source order
 *   (card-01 finding) and is not promised by LSP, so sorting is what keeps
 *   renderer golden files stable.
 */
export function mapDocument(
  uri: string,
  symbols: readonly PlainDocumentSymbol[],
): MappedDocument {
  const entities: UmlEntity[] = [];
  const anchors = new Map<string, Range>();
  const memberAnchors = new Map<string, readonly Range[]>();

  const visit = (symbol: PlainDocumentSymbol, prefix: readonly string[]): void => {
    const path = [...prefix, symbol.name];

    if (CONTAINER_KINDS.has(symbol.kind)) {
      for (const child of symbol.children ?? []) {
        visit(child, path);
      }
      return;
    }

    if (!isEntitySymbol(symbol.kind)) {
      // A top-level function or constant: real code, but not a UML box, and
      // not a member of anything. Descend anyway — some servers nest types
      // inside functions.
      for (const child of symbol.children ?? []) {
        visit(child, path);
      }
      return;
    }

    const kind = toEntityKind(symbol.kind);
    const qualifiedName = path.join('.');
    // The member and its identifier range travel together through the sort, so
    // `memberAnchors` stays index-aligned with the emitted `members`.
    const paired: { member: UmlMember; identifier: Range }[] = [];

    for (const child of symbol.children ?? []) {
      const memberKind = toMemberKind(child.kind, kind);
      if (memberKind === undefined) {
        // Not a member — a nested type, or something we have no slot for.
        visit(child, path);
        continue;
      }
      paired.push({ member: toMember(child, uri, memberKind), identifier: child.selectionRange });
    }

    paired.sort((a, b) => positionBefore(a.member.location.range, b.member.location.range));
    const members = paired.map((entry) => entry.member);

    const id = makeEntityId(uri, qualifiedName);
    anchors.set(id, symbol.selectionRange);
    memberAnchors.set(id, paired.map((entry) => entry.identifier));
    entities.push({
      id,
      name: symbol.name,
      qualifiedName,
      kind,
      members,
      location: { uri, range: symbol.range },
      completeness: STRUCTURE_ONLY,
    });
  };

  for (const symbol of symbols) {
    visit(symbol, []);
  }

  return { entities, anchors, memberAnchors };
}

/**
 * Rewrite one entity's members through `enrich`, which returns replacement
 * `detail` text for the member at that index or `undefined` to leave it alone.
 *
 * Pure, and deliberately **incapable of overwriting an existing detail**: a
 * server that filled `DocumentSymbol.detail` (jdtls, gopls) keeps its native
 * text, which is decision 15's second rule. Entities with nothing to change are
 * returned by reference so a no-op pass allocates nothing.
 */
export function withMemberDetails(
  entity: UmlEntity,
  enrich: (member: UmlMember, index: number) => string | undefined,
): UmlEntity {
  let changed = false;
  const members = entity.members.map((member, index) => {
    if (member.detail !== undefined && member.detail !== '') {
      return member;
    }
    const detail = cleanDetail(enrich(member, index));
    if (detail === undefined) {
      return member;
    }
    changed = true;
    return { ...member, detail };
  });
  return changed ? { ...entity, members } : entity;
}

/** Convenience wrapper for callers that do not need the provider anchors. */
export function mapDocumentSymbols(
  uri: string,
  symbols: readonly PlainDocumentSymbol[],
): readonly UmlEntity[] {
  return mapDocument(uri, symbols).entities;
}

/** The phase-1 structural model for one document. */
export function mapDocumentModel(
  uri: string,
  symbols: readonly PlainDocumentSymbol[],
  generatedAt?: string,
): UmlModel {
  return createModel({
    entities: mapDocumentSymbols(uri, symbols),
    meta: { phases: ['structure'], ...(generatedAt === undefined ? {} : { generatedAt }) },
  });
}

// ---------------------------------------------------------------------------
// Location resolution
// ---------------------------------------------------------------------------

/** A provider result reduced to the two things resolution needs. */
export interface PlainLocation {
  readonly uri: string;
  readonly position: Position;
}

function contains(range: Range, position: Position): boolean {
  if (position.line < range.start.line || position.line > range.end.line) {
    return false;
  }
  if (position.line === range.start.line && position.character < range.start.character) {
    return false;
  }
  if (position.line === range.end.line && position.character > range.end.character) {
    return false;
  }
  return true;
}

function rangeSize(range: Range): number {
  // Line span dominates; character span only breaks ties on one-line ranges.
  return (range.end.line - range.start.line) * 10_000 + (range.end.character - range.start.character);
}

/**
 * Find the entity a provider result points into, by location containment.
 *
 * The **innermost** containing entity wins, so a hit inside a nested type
 * resolves to the nested type rather than its enclosing one. Returns
 * `undefined` when the location is outside every harvested entity — which is
 * the normal case for a target that was out of scope, not an error.
 */
export function resolveEntityAt(
  entities: readonly UmlEntity[],
  location: PlainLocation,
): UmlEntity | undefined {
  let best: UmlEntity | undefined;
  for (const entity of entities) {
    if (entity.location.uri !== location.uri || !contains(entity.location.range, location.position)) {
      continue;
    }
    if (best === undefined || rangeSize(entity.location.range) < rangeSize(best.location.range)) {
      best = entity;
    }
  }
  return best;
}

function samePosition(a: Position, b: Position): boolean {
  return a.line === b.line && a.character === b.character;
}

/**
 * Resolve a provider result to the entity whose **declaration it names** —
 * strictly, not by falling anywhere inside its body.
 *
 * This strictness is a bug fix, not fussiness. `executeImplementationProvider`
 * does not only return subtypes: asked about `Loan`, tsserver also returns the
 * `[]` in `private readonly loans: Loan[] = []` — a *value* that structurally
 * satisfies the type. That hit sits inside `Member`'s body, so resolving by
 * body containment invented an edge `Member ──▷ Loan` that the corpus does not
 * contain (card-04 finding; the probe is in
 * `src/test/integration/lspProbe.test.ts`).
 *
 * A hit counts only when it lands on the identifier of a harvested type, or
 * exactly on the first character of its declaration — which is what a genuine
 * subtype hit looks like from every provider we have seen. Anything else,
 * including a hit deep inside a type's body, resolves to `undefined`.
 *
 * Use {@link resolveEntityAt} instead when the question really is "which type
 * is this position inside", e.g. mapping a call-hierarchy callee to its owner
 * in phase 2.
 */
export function resolveDeclarationAt(
  entities: readonly UmlEntity[],
  identifiers: ReadonlyMap<string, Range>,
  location: PlainLocation,
): UmlEntity | undefined {
  for (const entity of entities) {
    if (entity.location.uri !== location.uri) {
      continue;
    }
    const identifier = identifiers.get(entity.id);
    if (identifier !== undefined && contains(identifier, location.position)) {
      return entity;
    }
    if (samePosition(entity.location.range.start, location.position)) {
      return entity;
    }
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Hierarchy edges
// ---------------------------------------------------------------------------

/**
 * An interface (or Rust trait) is *realised*; anything else is *extended*.
 * PlantUML and the canvas draw these differently, so the distinction is the
 * supertype's kind, not the subtype's.
 */
export function hierarchyKindFor(supertype: EntityKind): 'implementation' | 'inheritance' {
  return supertype === 'interface' || supertype === 'trait' ? 'implementation' : 'inheritance';
}

/**
 * Turn `executeImplementationProvider` results for one supertype into edges.
 *
 * The provider answers in the sub→super direction (card-01 finding): asked
 * about `MediaItem` it names `Book` and `Dvd`. So each hit that names a
 * *different* harvested type yields `subtype ──▷ supertype`.
 *
 * Three classes of hit are dropped, each for a different reason:
 *
 *  - **Self-hits.** tsserver includes the queried class among its own
 *    "implementations"; nothing inherits from itself.
 *  - **Value hits.** The provider also returns expressions that structurally
 *    satisfy the type (`[]` for a `Loan[]` field). These land inside some
 *    type's body but name no type, so {@link resolveDeclarationAt} rejects
 *    them — this is what stops a spurious `Member ──▷ Loan`.
 *  - **Out-of-scope hits.** A subtype in a file we did not harvest has no
 *    qualified name we could honestly put on an edge endpoint.
 */
export function relationshipsFromImplementations(
  supertype: UmlEntity,
  hits: readonly PlainLocation[],
  entities: readonly UmlEntity[],
  identifiers: ReadonlyMap<string, Range>,
): readonly UmlRelationship[] {
  const kind = hierarchyKindFor(supertype.kind);
  const seen = new Set<string>();
  const relationships: UmlRelationship[] = [];

  for (const hit of hits) {
    const subtype = resolveDeclarationAt(entities, identifiers, hit);
    if (subtype === undefined || subtype.id === supertype.id || seen.has(subtype.id)) {
      continue;
    }
    seen.add(subtype.id);
    relationships.push({ from: subtype.id, to: supertype.id, kind });
  }

  return relationships;
}

/**
 * Restamp one completeness axis across every entity in a model.
 *
 * The hierarchy pass runs after the structural pass and knows something the
 * mapper could not: whether a hierarchy query was actually attempted. On the
 * implementation-provider fallback path the honest answer is `'partial'` — we
 * find every subtype whose supertype was in scope, and silently miss every
 * supertype that was not (decision 07, and the `SymbolSource` doc comment).
 */
export function withCompletenessAxis(
  model: UmlModel,
  axis: keyof Completeness,
  level: Completeness[keyof Completeness],
): UmlModel {
  return {
    ...model,
    entities: model.entities.map((entity) => ({
      ...entity,
      completeness: { ...entity.completeness, [axis]: level },
    })),
  };
}
