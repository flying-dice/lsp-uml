/**
 * Pure call-hierarchy → {@link CallGraph} mapping (decisions/08). **No `vscode`
 * import**, no I/O, no async — so vitest covers every branch with fabricated
 * provider output, and the adapter (`vscodeCallGraphSource.ts`) stays a shell
 * that only fetches.
 *
 * This is the sequence-diagram twin of `mapSymbols.ts`, and it reuses that
 * module deliberately: a callee's lifeline is decided by
 * {@link resolveEntityAt}, the *containment* resolver — which
 * `mapSymbols.ts:355-403` already names as the right rule for exactly this
 * question ("which type is this position inside?"), as opposed to the strict
 * identifier resolver that hierarchy edges need.
 *
 * ## What this module decides
 *
 * 1. **Who owns a callee** — the lifeline. A method resolves to its class; a
 *    free function to its file; anything outside the workspace to a flagged
 *    external participant.
 * 2. **Message order.** LSP promises no ordering of `provideOutgoingCalls`
 *    (docs/04-research-lsp-capabilities.md, spike correction 7 says the same of
 *    members), so siblings are sorted by their first *call site* — the position
 *    in the caller's body where the call is written. That is the only source
 *    order available without parsing, and it is what
 *    features/generate-sequence-diagram.feature means by "the messages appear in
 *    source order".
 * 3. **Global message order.** The walk is breadth-first, but a sequence diagram
 *    reads depth-first: root → A → A's calls → B. {@link orderCalls} performs
 *    that pre-order renumbering as a pure pass over the collected edges.
 */

import type {
  CallGraph,
  CallGraphMeta,
  CallMarker,
  CallNode,
  CallParticipant,
  Range,
  SourceLocation,
  UmlEntity,
} from '../ir';
import { createCallGraph, makeCallNodeId, makeExternalParticipantId, makeParticipantId } from '../ir';

import { SymbolKindCode, resolveEntityAt } from './mapSymbols';
import type { PlainDocumentSymbol } from './mapSymbols';

// ---------------------------------------------------------------------------
// Input shapes
// ---------------------------------------------------------------------------

/**
 * `vscode.CallHierarchyItem` reduced to plain data. The adapter converts
 * `uri: vscode.Uri` to a string and passes everything else through.
 */
export interface PlainCallHierarchyItem {
  readonly name: string;
  /** A `vscode.SymbolKind` value — see {@link SymbolKindCode}. */
  readonly kind: number;
  readonly uri: string;
  /** The whole declaration, body included. */
  readonly range: Range;
  /** Just the identifier. */
  readonly selectionRange: Range;
  /** Free-form; tsserver leaves it empty. Display-only, never parsed. */
  readonly detail?: string;
}

/** `vscode.CallHierarchyOutgoingCall` reduced to plain data. */
export interface PlainOutgoingCall {
  readonly to: PlainCallHierarchyItem;
  /** Where in the *caller's* body each call is written. May be empty. */
  readonly fromRanges: readonly Range[];
}

// ---------------------------------------------------------------------------
// Callable lookup (the command's "what is under the cursor?")
// ---------------------------------------------------------------------------

/** Symbol kinds that can be the subject of a sequence diagram. */
const CALLABLE_KINDS: ReadonlySet<number> = new Set([
  SymbolKindCode.Method,
  SymbolKindCode.Function,
  SymbolKindCode.Constructor,
  SymbolKindCode.Operator,
]);

export function isCallableKind(kind: number): boolean {
  return CALLABLE_KINDS.has(kind);
}

interface PlainPosition {
  readonly line: number;
  readonly character: number;
}

function contains(range: Range, position: PlainPosition): boolean {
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

/** The callable found under the cursor, plus the chain of names above it. */
export interface EnclosingCallable {
  readonly symbol: PlainDocumentSymbol;
  /** Names of the containers above it, outermost first, e.g. `['LendingService']`. */
  readonly containerPath: readonly string[];
}

/**
 * The innermost function/method whose declaration contains `position`.
 *
 * "Innermost" matters for a callback defined inside a method: the user pointing
 * at the callback body means the callback. Returns `undefined` when the cursor
 * is in a class body but not in any member, in an import, or in whitespace —
 * the command turns that into a friendly message rather than a diagram of
 * nothing (features/diagram-type-picker.feature: sequence diagrams require a
 * callable symbol).
 */
export function findEnclosingCallable(
  symbols: readonly PlainDocumentSymbol[],
  position: PlainPosition,
): EnclosingCallable | undefined {
  let best: EnclosingCallable | undefined;

  const visit = (symbol: PlainDocumentSymbol, path: readonly string[]): void => {
    if (!contains(symbol.range, position)) {
      return;
    }
    if (isCallableKind(symbol.kind)) {
      // Deeper wins: children are visited after this assignment.
      best = { symbol, containerPath: path };
    }
    for (const child of symbol.children ?? []) {
      visit(child, [...path, symbol.name]);
    }
  };

  for (const symbol of symbols) {
    visit(symbol, []);
  }
  return best;
}

// ---------------------------------------------------------------------------
// Workspace membership
// ---------------------------------------------------------------------------

/**
 * Is this URI part of the user's code?
 *
 * Anything under a workspace folder counts, *except* dependency directories —
 * `node_modules/@types/node/…` is inside the folder on disk but is no more the
 * user's code than `lib.es5.d.ts` is. Both become external participants.
 *
 * With no roots at all (a single loose file, no folder open) the dependency
 * check is the whole answer: calling everything external would leave the user
 * with a diagram of nothing but stubs.
 */
export function isWorkspaceUri(uri: string, roots: readonly string[]): boolean {
  if (/\/(?:node_modules|\.venv|venv|site-packages|vendor|target\/(?:debug|release))\//.test(uri)) {
    return false;
  }
  if (roots.length === 0) {
    return true;
  }
  return roots.some((root) => {
    const normalised = root.endsWith('/') ? root : `${root}/`;
    return uri === root || uri.startsWith(normalised);
  });
}

/** `file:///w/src/services/catalog.ts` → `catalog.ts`. */
export function fileNameOf(uri: string): string {
  const path = uri.split('?')[0]?.split('#')[0] ?? uri;
  return path.split('/').filter((segment) => segment !== '').pop() ?? uri;
}

// ---------------------------------------------------------------------------
// Callable → participant + node
// ---------------------------------------------------------------------------

export interface DescribedCallable {
  readonly participant: CallParticipant;
  readonly node: CallNode;
}

/**
 * Place one call-hierarchy item on a lifeline.
 *
 * `entities` are the harvested entities of the item's **own file** — the caller
 * fetches `documentSymbol` for that file and maps it, which is what buys honest
 * participant names (`Catalog`, not `catalog.ts`, and never the empty `detail`
 * string tsserver reports).
 *
 * Three outcomes, in order of preference:
 *
 *  1. the item sits inside a harvested type → an `entity` lifeline named after
 *     that type, carrying its `entityId` so a class diagram can be joined to it;
 *  2. no containing type → a `module` lifeline named after the file, which is
 *     the honest answer for a free function;
 *  3. outside the workspace → an `external` lifeline, named after the container
 *     when one was resolved (`Date`) and after the file otherwise. External ids
 *     deliberately omit the URI so the same type reached through two `lib.*.d.ts`
 *     files collapses onto one lifeline.
 */
export function describeCallable(
  item: PlainCallHierarchyItem,
  entities: readonly UmlEntity[],
  isExternal: boolean,
): DescribedCallable {
  const owner = resolveEntityAt(entities, {
    uri: item.uri,
    position: item.selectionRange.start,
  });

  const location: SourceLocation = { uri: item.uri, range: item.selectionRange };
  const containerName = owner?.qualifiedName ?? fileNameOf(item.uri);

  const participant: CallParticipant = isExternal
    ? {
        id: makeExternalParticipantId(containerName),
        name: containerName,
        kind: 'external',
        isExternal: true,
      }
    : {
        id: makeParticipantId(item.uri, containerName),
        name: containerName,
        kind: owner === undefined ? 'module' : 'entity',
        ...(owner === undefined ? {} : { entityId: owner.id }),
        location: owner === undefined ? location : owner.location,
        isExternal: false,
      };

  return {
    participant,
    node: {
      id: makeCallNodeId(participant.id, item.name, location),
      participantId: participant.id,
      symbolName: item.name,
      location,
      isExternal,
    },
  };
}

/**
 * Sort a caller's outgoing calls into source order.
 *
 * The key is the earliest `fromRange` — the first place in the caller's body
 * where that callee appears. A callee the server reported without any range
 * sorts last (rather than first, which `Infinity` avoids) and ties break on the
 * callee's name so the result is total and therefore deterministic.
 */
export function sortByCallSite(calls: readonly PlainOutgoingCall[]): PlainOutgoingCall[] {
  const key = (call: PlainOutgoingCall): [number, number] => {
    let line = Number.POSITIVE_INFINITY;
    let character = Number.POSITIVE_INFINITY;
    for (const range of call.fromRanges) {
      if (range.start.line < line || (range.start.line === line && range.start.character < character)) {
        line = range.start.line;
        character = range.start.character;
      }
    }
    return [line, character];
  };

  return [...calls].sort((a, b) => {
    const [aLine, aChar] = key(a);
    const [bLine, bChar] = key(b);
    if (aLine !== bLine) {
      return aLine - bLine;
    }
    if (aChar !== bChar) {
      return aChar - bChar;
    }
    return a.to.name < b.to.name ? -1 : a.to.name > b.to.name ? 1 : 0;
  });
}

/** The first call site the server reported, if any. */
export function firstCallSite(call: PlainOutgoingCall, uri: string): SourceLocation | undefined {
  let earliest: Range | undefined;
  for (const range of call.fromRanges) {
    if (
      earliest === undefined ||
      range.start.line < earliest.start.line ||
      (range.start.line === earliest.start.line && range.start.character < earliest.start.character)
    ) {
      earliest = range;
    }
  }
  return earliest === undefined ? undefined : { uri, range: earliest };
}

// ---------------------------------------------------------------------------
// Walk policy
// ---------------------------------------------------------------------------

/**
 * Why this edge is not followed — or `undefined` when it is.
 *
 * Recursion is tested against the **path**, not against "seen anywhere": two
 * siblings that both call the same helper are not recursive, and marking them so
 * would be a lie about the code. Because the walk is breadth-first, `parents`
 * holds the shortest path to every node it has reached, which is exactly the
 * chain to test ancestry against.
 *
 * The order of the two tests matters. A self-call at the depth limit is
 * *recursion first* — telling the user "the diagram was cut short here" when the
 * real answer is "this function calls itself" would send them looking for a
 * setting to raise.
 */
export function decideMarker(input: {
  readonly callerId: string;
  readonly calleeId: string;
  /** The depth the callee would sit at: the caller's depth plus one. */
  readonly depth: number;
  readonly maxDepth: number;
  /** Node id → the node that first reached it; the root maps to itself. */
  readonly parents: ReadonlyMap<string, string>;
}): CallMarker | undefined {
  if (
    input.calleeId === input.callerId ||
    isAncestor(input.calleeId, input.callerId, input.parents)
  ) {
    return 'recursion';
  }
  if (input.depth >= input.maxDepth) {
    return 'truncated';
  }
  return undefined;
}

function isAncestor(candidate: string, of: string, parents: ReadonlyMap<string, string>): boolean {
  let current = of;
  // The root is its own parent, which terminates the walk without a sentinel;
  // the hop bound is belt-and-braces against a malformed parent map.
  for (let hops = 0; hops <= parents.size; hops += 1) {
    if (current === candidate) {
      return true;
    }
    const parent = parents.get(current);
    if (parent === undefined || parent === current) {
      return false;
    }
    current = parent;
  }
  return false;
}

// ---------------------------------------------------------------------------
// Ordering
// ---------------------------------------------------------------------------

/** A call before the pre-order pass has given it its place in the diagram. */
export interface UnorderedCall {
  readonly from: string;
  readonly to: string;
  readonly depth: number;
  readonly callSite?: SourceLocation;
  readonly marker?: CallMarker;
}

/**
 * Renumber a breadth-first walk's edges into the depth-first order a sequence
 * diagram is read in.
 *
 * The walk collects `root→A, root→B, A→A1, B→B1`; a reader expects
 * `root→A, A→A1, root→B, B→B1`. This is a pre-order traversal of the edge list,
 * preserving each caller's own sibling order (already source-sorted).
 *
 * A callee reached twice keeps *both* messages, but its children are emitted
 * only under the first — the second is a leaf. Expanding it twice would print
 * an entire subtree the walk never harvested twice, which would be a lie about
 * how much was explored. Any edge the traversal cannot reach from the root
 * (impossible for a real walk, possible for a hand-built graph) is appended
 * afterwards rather than dropped.
 */
export function orderCalls(root: string, calls: readonly UnorderedCall[]): UnorderedCall[] {
  const bySource = new Map<string, UnorderedCall[]>();
  for (const call of calls) {
    const bucket = bySource.get(call.from);
    if (bucket === undefined) {
      bySource.set(call.from, [call]);
    } else {
      bucket.push(call);
    }
  }

  const ordered: UnorderedCall[] = [];
  const emitted = new Set<UnorderedCall>();
  const expanded = new Set<string>();

  const visit = (node: string): void => {
    if (expanded.has(node)) {
      return;
    }
    expanded.add(node);
    for (const call of bySource.get(node) ?? []) {
      ordered.push(call);
      emitted.add(call);
      if (call.marker === undefined) {
        visit(call.to);
      }
    }
  };

  visit(root);

  for (const call of calls) {
    if (!emitted.has(call)) {
      ordered.push(call);
    }
  }
  return ordered;
}

// ---------------------------------------------------------------------------
// Assembly
// ---------------------------------------------------------------------------

/**
 * Accumulates a walk's findings and assembles the graph.
 *
 * Participants and nodes are first-write-wins: the first time a lifeline is
 * reached is the shallowest, and re-describing it later cannot improve on that.
 * Calls are appended in walk order and renumbered by {@link orderCalls} at
 * `build` time — the builder never sorts, so the walk's sibling order survives.
 */
export class CallGraphBuilder {
  private readonly participants = new Map<string, CallParticipant>();
  private readonly nodes = new Map<string, CallNode>();
  private readonly calls: UnorderedCall[] = [];
  private readonly notes: string[] = [];

  add(described: DescribedCallable): CallNode {
    if (!this.participants.has(described.participant.id)) {
      this.participants.set(described.participant.id, described.participant);
    }
    const existing = this.nodes.get(described.node.id);
    if (existing !== undefined) {
      return existing;
    }
    this.nodes.set(described.node.id, described.node);
    return described.node;
  }

  addCall(call: UnorderedCall): void {
    this.calls.push(call);
  }

  note(text: string): void {
    if (!this.notes.includes(text)) {
      this.notes.push(text);
    }
  }

  build(root: string, meta: Omit<CallGraphMeta, 'irVersion' | 'truncated'>): CallGraph {
    const ordered = orderCalls(root, this.calls).map((call, index) => ({ ...call, order: index }));
    return createCallGraph({
      root,
      participants: [...this.participants.values()],
      nodes: [...this.nodes.values()],
      calls: ordered,
      meta: {
        ...meta,
        ...(this.notes.length > 0 || meta.notes !== undefined
          ? { notes: [...(meta.notes ?? []), ...this.notes] }
          : {}),
      },
    });
  }
}
