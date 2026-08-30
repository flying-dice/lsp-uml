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
import { createModel, makeEntityId, makeSourceLocation } from '../ir';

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

/**
 * Kinds a server uses for a block that carries a **type's members without being
 * a type itself** — today that means a Rust `impl` block.
 *
 * Measured, not assumed (card 22, `LSP_UML_MATRIX_DUMP=1` against
 * rust-analyzer 2026-08): `impl MediaItem for Book` arrives as a *top-level*
 * `SymbolKind.Object` whose children are the methods and whose
 * `selectionRange` is the target type's name token in the header line. The old
 * mapper walked through it and dropped every child, which is why a Rust struct
 * showed fields and no methods (docs/10 §Rust).
 *
 * Deliberately narrow. `Object` is also what the JSON language server hangs on
 * every `{}`, so admitting the kind is only half the gate: a block is folded
 * into a type only when {@link resolveAssociatedTarget} matches its name
 * against a type **harvested from the same document**. A config file has no such
 * type, so nothing happens there.
 */
const ASSOCIATED_BLOCK_KINDS: ReadonlySet<number> = new Set([SymbolKindCode.Object]);

/**
 * Kinds that become a UML `method` **member** of a type.
 *
 * `Constructor` is deliberately absent and its absence is load-bearing:
 * {@link toMemberKind} tests for it earlier and maps it to `'constructor'`,
 * which renderers draw differently. Adding it here would quietly demote every
 * constructor to an ordinary method.
 *
 * Contrast {@link CALLABLE_SUBJECT_KINDS}, which is the same question asked of a
 * *sequence* diagram and gets a different answer.
 */
const METHOD_KINDS: ReadonlySet<number> = new Set([
  SymbolKindCode.Method,
  SymbolKindCode.Function,
  SymbolKindCode.Operator,
]);

/**
 * Kinds that can be the **subject** of a call graph — "generate a sequence
 * diagram for the thing under my cursor" (`mapCalls.ts`).
 *
 * `Constructor` *is* here, and that is equally deliberate: a constructor makes
 * calls and clicking inside one must produce a diagram, even though as a member
 * it is not a method. The two sets differ by exactly that one kind, they differ
 * because the questions differ, and they live side by side so that the next
 * person to add a kind has to decide which question they are answering. Before
 * card 31 they were two `CALLABLE_KINDS` constants in two files that had drifted
 * apart with nothing to say why.
 */
export const CALLABLE_SUBJECT_KINDS: ReadonlySet<number> = new Set([
  ...METHOD_KINDS,
  SymbolKindCode.Constructor,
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
  if (METHOD_KINDS.has(childKind)) {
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
    location: makeSourceLocation(uri, symbol.range),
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
   * Entity id → **every** range in this document that *names* the entity, in
   * source order: its own `selectionRange` first, then the target-type token of
   * each associated block folded into it (a Rust `impl` header).
   *
   * {@link anchors} answers "where do I aim a provider command"; this answers
   * "does this provider hit name a type I harvested". They were the same map
   * until card 22: rust-analyzer's implementation provider answers with the
   * position of the `Book` token inside `impl MediaItem for Book`, which is
   * nowhere near `Book`'s own declaration, so a one-range-per-entity filter
   * rejected all three of the Rust corpus's real trait impls.
   */
  readonly declarationRanges: ReadonlyMap<string, readonly Range[]>;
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
  const drafts: EntityDraft[] = [];
  const byName = new Map<string, EntityDraft>();
  /*
   * Associated blocks are *deferred*, not folded in place: a Rust `impl` block
   * may be written above the type it belongs to, and even when it is not, the
   * target is only knowable once the whole document has been walked. Two passes
   * cost one array; guessing costs a dropped method.
   */
  const deferred: { symbol: PlainDocumentSymbol; prefix: readonly string[] }[] = [];

  const visit = (symbol: PlainDocumentSymbol, prefix: readonly string[]): void => {
    const path = [...prefix, symbol.name];

    if (CONTAINER_KINDS.has(symbol.kind)) {
      for (const child of symbol.children ?? []) {
        visit(child, path);
      }
      return;
    }

    if (!isEntitySymbol(symbol.kind)) {
      if (ASSOCIATED_BLOCK_KINDS.has(symbol.kind)) {
        deferred.push({ symbol, prefix });
        return;
      }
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
    const draft: EntityDraft = {
      id: makeEntityId(uri, qualifiedName),
      name: symbol.name,
      qualifiedName,
      kind,
      range: symbol.range,
      anchor: symbol.selectionRange,
      declarations: [symbol.selectionRange],
      // The member and its identifier range travel together through the sort,
      // so `memberAnchors` stays index-aligned with the emitted `members`.
      paired: [],
    };
    // First declaration of a name wins, and the *outermost* one is seen first:
    // two same-named types in one document are already distinct entities by
    // qualified name, and an associated block that could belong to either is not
    // evidence we can act on.
    if (!byName.has(symbol.name)) {
      byName.set(symbol.name, draft);
    }

    for (const child of symbol.children ?? []) {
      const memberKind = toMemberKind(child.kind, kind);
      if (memberKind === undefined) {
        // Not a member — a nested type, or something we have no slot for.
        visit(child, path);
        continue;
      }
      draft.paired.push({
        member: toMember(child, uri, memberKind),
        identifier: child.selectionRange,
      });
    }

    // Emitted *after* its children, so a nested type still precedes the type
    // that declares it — the order renderer golden files were written against.
    drafts.push(draft);
  };

  for (const symbol of symbols) {
    visit(symbol, []);
  }

  // Pass 2: fold each associated block into the type it names.
  for (const block of deferred) {
    const targetName = resolveAssociatedTarget(block.symbol.name, [...byName.keys()]);
    const target = targetName === undefined ? undefined : byName.get(targetName);
    if (target === undefined) {
      // Not an `impl` after all — some anonymous object the server called
      // `Object`. Descend as the pre-card-22 mapper did, in case a real type is
      // nested inside it.
      for (const child of block.symbol.children ?? []) {
        visit(child, [...block.prefix, block.symbol.name]);
      }
      continue;
    }

    target.declarations.push(block.symbol.selectionRange);
    for (const child of block.symbol.children ?? []) {
      const memberKind = toMemberKind(child.kind, target.kind);
      if (memberKind === undefined) {
        // A type declared inside the block keeps the *target's* namespace, not
        // the block's: `impl MediaItem for Book.Inner` names nothing.
        visit(child, block.prefix);
        continue;
      }
      target.paired.push({
        member: toMember(child, uri, memberKind),
        identifier: child.selectionRange,
      });
    }
  }

  const entities: UmlEntity[] = [];
  const anchors = new Map<string, Range>();
  const declarationRanges = new Map<string, readonly Range[]>();
  const memberAnchors = new Map<string, readonly Range[]>();

  for (const draft of drafts) {
    // Members are sorted by source position *after* the fold, so a struct's
    // fields and its `impl` block's methods interleave the way the file reads.
    draft.paired.sort((a, b) => positionBefore(a.member.location.range, b.member.location.range));
    anchors.set(draft.id, draft.anchor);
    declarationRanges.set(draft.id, draft.declarations);
    memberAnchors.set(draft.id, draft.paired.map((entry) => entry.identifier));
    entities.push({
      id: draft.id,
      name: draft.name,
      qualifiedName: draft.qualifiedName,
      kind: draft.kind,
      members: draft.paired.map((entry) => entry.member),
      location: makeSourceLocation(uri, draft.range),
      completeness: STRUCTURE_ONLY,
    });
  }

  return { entities, anchors, declarationRanges, memberAnchors };
}

/** One entity under construction, before its members are sorted and frozen. */
interface EntityDraft {
  readonly id: string;
  readonly name: string;
  readonly qualifiedName: string;
  readonly kind: EntityKind;
  readonly range: Range;
  readonly anchor: Range;
  readonly declarations: Range[];
  readonly paired: { member: UmlMember; identifier: Range }[];
}

const WORD_CHARACTER = /[A-Za-z0-9_]/;

/** Index of the last whole-word occurrence of `needle`, or -1. */
function lastWholeWordIndex(haystack: string, needle: string): number {
  if (needle.length === 0) {
    return -1;
  }
  let found = -1;
  for (let from = 0; from <= haystack.length - needle.length; ) {
    const at = haystack.indexOf(needle, from);
    if (at < 0) {
      break;
    }
    const before = at === 0 ? '' : haystack.charAt(at - 1);
    const after = haystack.charAt(at + needle.length);
    if (!WORD_CHARACTER.test(before) && !WORD_CHARACTER.test(after)) {
      found = at;
    }
    from = at + 1;
  }
  return found;
}

/**
 * Which harvested type an associated block's members belong to.
 *
 * Card 22's zero-parser constraint: the file's text is never read. The only
 * inputs are the **server's own** symbol name (`impl MediaItem for Book`,
 * `impl<T> Repository<T>`, `impl Default for Catalog`) and the names of types
 * this document already yielded. Whichever candidate occurs **last** as a whole
 * word wins, which is Rust's `impl Trait for Type` shape without knowing any
 * Rust: the target is always the rightmost named type.
 *
 * Rejected alternatives, both measured against rust-analyzer:
 *
 *  - *Slice the name by `selectionRange`'s columns.* Exact for
 *    `impl MediaItem for Book`, wrong for `impl<T> Repository<T>`, whose name
 *    drops the `<T>` after `impl` while the columns do not.
 *  - *Resolve by location containment.* The `Book` token inside the `impl`
 *    header lies outside `Book`'s own declaration range, so nothing contains it.
 *
 * Returns `undefined` when the block names no harvested type — an anonymous
 * object, or an `impl` for a type that lives in another file. Both are "leave it
 * alone", never "invent a box".
 */
export function resolveAssociatedTarget(
  blockName: string,
  candidateNames: readonly string[],
): string | undefined {
  let best: string | undefined;
  let bestIndex = -1;
  for (const candidate of candidateNames) {
    const at = lastWholeWordIndex(blockName, candidate);
    if (at < 0) {
      continue;
    }
    // Later wins; on a tie the longer name wins, so `Repository` beats a
    // hypothetical `Repo` starting at the same column.
    if (at > bestIndex || (at === bestIndex && candidate.length > (best?.length ?? 0))) {
      best = candidate;
      bestIndex = at;
    }
  }
  return best;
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
    meta: { ...(generatedAt === undefined ? {} : { generatedAt }) },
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
 * A hit counts only when it lands on one of the ranges that **name** a
 * harvested type, or exactly on the first character of its declaration — which
 * is what a genuine subtype hit looks like from every provider we have seen.
 * Anything else, including a hit deep inside a type's body, resolves to
 * `undefined`.
 *
 * `declarationRanges` is `MappedDocument.declarationRanges`, not `anchors`:
 * card 22 found rust-analyzer answering with the target-type token inside an
 * `impl` header, which names `Book` without being `Book`'s own identifier. That
 * range is one of `Book`'s declaration ranges, so it resolves; a hit in the
 * middle of a method body still does not.
 *
 * Use {@link resolveEntityAt} instead when the question really is "which type
 * is this position inside", e.g. mapping a call-hierarchy callee to its owner
 * in phase 2.
 */
export function resolveDeclarationAt(
  entities: readonly UmlEntity[],
  declarationRanges: ReadonlyMap<string, readonly Range[]>,
  location: PlainLocation,
): UmlEntity | undefined {
  for (const entity of entities) {
    if (entity.location.uri !== location.uri) {
      continue;
    }
    const identifiers = declarationRanges.get(entity.id) ?? [];
    if (identifiers.some((identifier) => contains(identifier, location.position))) {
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
  declarationRanges: ReadonlyMap<string, readonly Range[]>,
): readonly UmlRelationship[] {
  const kind = hierarchyKindFor(supertype.kind);
  const seen = new Set<string>();
  const relationships: UmlRelationship[] = [];

  for (const hit of hits) {
    const subtype = resolveDeclarationAt(entities, declarationRanges, hit);
    if (subtype === undefined || subtype.id === supertype.id || seen.has(subtype.id)) {
      continue;
    }
    seen.add(subtype.id);
    relationships.push({ from: subtype.id, to: supertype.id, kind });
  }

  return relationships;
}

/** Hierarchy edges are the only ones a reversed duplicate can be built from. */
const HIERARCHY_RELATIONSHIP_KINDS: ReadonlySet<UmlRelationship['kind']> = new Set([
  'inheritance',
  'implementation',
]);

/** Types that are *realised* rather than extended — a supertype, never a subtype. */
const SUPERTYPE_KINDS: ReadonlySet<EntityKind> = new Set(['interface', 'trait']);

/**
 * Drop the reversed twin of a hierarchy edge when the server answered the
 * implementation question **both ways** (card 24).
 *
 * `relationshipsFromImplementations` encodes a tsserver-era assumption: asked
 * about a type, the implementation provider names its *subtypes*. gopls does
 * not agree — asked about `MediaItem` it names `Book`, and asked about `Book` it
 * names `MediaItem`. Both answers are true and each is mapped in good faith, so
 * a Go harvest produced the three real `Book ──▷ MediaItem` implementation edges
 * plus three phantom `MediaItem ──▷ Book` inheritance edges pointing at a struct
 * (docs/10 "First containerized measurement of Go").
 *
 * The tie-break is a *kind* question, not a direction question, because kinds
 * are the one thing both answers agree on: an `interface` (or Rust `trait`) can
 * only ever be the supertype. So for a pair harvested in both directions, keep
 * the edge whose **target** is the interface/trait and drop its twin.
 *
 * When neither end is an interface — two classes claiming to extend each other —
 * nothing here can honestly pick a winner, so **both survive**. That is a real
 * finding about the server, and inventing a rule to hide it would be exactly the
 * kind of guess this codebase does not make.
 */
export function dedupeReversedHierarchy(
  relationships: readonly UmlRelationship[],
  entities: readonly UmlEntity[],
): readonly UmlRelationship[] {
  const kindById = new Map(entities.map((entity) => [entity.id, entity.kind]));
  const present = new Set(
    relationships
      .filter((relationship) => HIERARCHY_RELATIONSHIP_KINDS.has(relationship.kind))
      .map((relationship) => `${relationship.from} ${relationship.to}`),
  );

  return relationships.filter((relationship) => {
    if (!HIERARCHY_RELATIONSHIP_KINDS.has(relationship.kind)) {
      return true;
    }
    if (!present.has(`${relationship.to} ${relationship.from}`)) {
      return true;
    }
    const targetIsSupertype = SUPERTYPE_KINDS.has(kindById.get(relationship.to) ?? 'unknown');
    const sourceIsSupertype = SUPERTYPE_KINDS.has(kindById.get(relationship.from) ?? 'unknown');
    // Only one end may claim supertype-hood for this to be decidable; if both
    // (or neither) are interfaces the pair is kept whole and stays visible.
    return targetIsSupertype || !sourceIsSupertype;
  });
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
