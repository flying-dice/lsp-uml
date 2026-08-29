/**
 * The call graph: the IR behind sequence diagrams
 * (decisions/08-sequence-call-model.md).
 *
 * A sibling of {@link ../ir/model UmlModel}, not an extension of it. A class
 * diagram is a set of *types* and deduplicated edges between them; a sequence
 * diagram is an **ordered list of calls**, where the same pair called twice is
 * two messages and the position of the call site is the thing that orders them.
 * Those invariants contradict each other — `mergeModels` collapses
 * `kind|from|to`, which is precisely what a message list must not do — so the
 * two live side by side and are joined only by
 * {@link CallParticipant.entityId}.
 *
 * Like the rest of `src/ir/`, this module is pure TypeScript: no `vscode`, no
 * I/O, no async, no clock beyond an injected timestamp. It runs under bare
 * vitest and crosses the webview bridge unchanged.
 *
 * ## The honesty rules this shape encodes
 *
 * Static call hierarchy cannot see runtime dispatch, branching, or loops
 * (features/generate-sequence-diagram.feature). Where the walk stops, the data
 * says so rather than simply ending:
 *
 * - a call that re-enters a callable already on the current path is kept, marked
 *   `'recursion'`, and **not** walked — the diagram shows the self-call once;
 * - a call whose callee was not expanded because `maxDepth` was reached is kept,
 *   marked `'truncated'`, and names the node that was left unexpanded, which is
 *   everything a later incremental pass needs to resume;
 * - a callee outside the workspace is kept as an `external` participant with
 *   `isExternal: true` rather than being silently renamed or dropped.
 */

import type { EntityId, SourceLocation } from './model';
import { IR_VERSION } from './model';

// ---------------------------------------------------------------------------
// Identity
// ---------------------------------------------------------------------------

/**
 * A lifeline's identity — `<uri>#<containerName>` for something in the
 * workspace, `external:<name>` for something outside it. Build one with
 * {@link makeParticipantId} rather than by hand.
 */
export type ParticipantId = string;

/**
 * A *callable*'s identity — `<uri>#<container>.<symbol>@<line>:<character>`.
 *
 * The position is part of the id on purpose: overloads and same-named nested
 * functions share a qualified name, and conflating them would make the
 * recursion check fire on two genuinely different functions.
 */
export type CallNodeId = string;

const SEPARATOR = '#';
const EXTERNAL_PREFIX = 'external:';

export function makeParticipantId(uri: string, container: string): ParticipantId {
  return `${uri}${SEPARATOR}${container}`;
}

/** Externals have no honest URI of ours; their name is their identity. */
export function makeExternalParticipantId(name: string): ParticipantId {
  return `${EXTERNAL_PREFIX}${name}`;
}

export function isExternalParticipantId(id: ParticipantId): boolean {
  return id.startsWith(EXTERNAL_PREFIX);
}

export function makeCallNodeId(
  participantId: ParticipantId,
  symbolName: string,
  location?: SourceLocation,
): CallNodeId {
  const at =
    location === undefined
      ? ''
      : `@${location.range.start.line}:${location.range.start.character}`;
  return `${participantId}.${symbolName}${at}`;
}

// ---------------------------------------------------------------------------
// Participants
// ---------------------------------------------------------------------------

/**
 * What a lifeline stands for.
 *
 * - `entity`   — a harvested `UmlEntity`: a class, interface, struct, enum.
 * - `module`   — a callable with no containing type; the file is the lifeline.
 * - `external` — outside the workspace: `lib.d.ts`, `node_modules`, the
 *                standard library. Always `isExternal: true`.
 */
export type ParticipantKind = 'entity' | 'module' | 'external';

export interface CallParticipant {
  readonly id: ParticipantId;
  /** Display name — the container, e.g. `Catalog`, `lendingService.ts`, `Date`. */
  readonly name: string;
  readonly kind: ParticipantKind;
  /**
   * The `UmlEntity` this lifeline is, when the owner was resolved to a
   * harvested type. The single join between this structure and `UmlModel`.
   */
  readonly entityId?: EntityId;
  /** Where the container is declared. Absent for externals. */
  readonly location?: SourceLocation;
  /**
   * True when the participant lies outside the harvest workspace. Kept on the
   * data rather than expressed by omission, so an emitter can badge it
   * (decision 08).
   */
  readonly isExternal: boolean;
}

// ---------------------------------------------------------------------------
// Nodes
// ---------------------------------------------------------------------------

/** One callable — a method or function. The endpoints of {@link Call}s. */
export interface CallNode {
  readonly id: CallNodeId;
  readonly participantId: ParticipantId;
  /** The callable's own name, e.g. `checkout`. Never qualified. */
  readonly symbolName: string;
  readonly location?: SourceLocation;
  readonly isExternal: boolean;
}

// ---------------------------------------------------------------------------
// Calls
// ---------------------------------------------------------------------------

/**
 * Why a call was not expanded further.
 *
 * - `'recursion'` — the callee is already on the current path. Drawn as a
 *   self-message annotated as recursive; never walked again.
 * - `'truncated'` — `maxDepth` was reached. The callee may well make calls of
 *   its own; the diagram must say that it does not know.
 */
export type CallMarker = 'recursion' | 'truncated';

/** One message. Duplicates are meaningful and are never deduplicated. */
export interface Call {
  readonly from: CallNodeId;
  readonly to: CallNodeId;
  /** 1 for a call made by the root; `maxDepth` is the deepest expanded level. */
  readonly depth: number;
  /**
   * Global position in the diagram's message order, ascending from 0. Assigned
   * by the walk (a pre-order traversal with source-ordered siblings), so the
   * emitter never has to re-derive an order LSP does not promise.
   */
  readonly order: number;
  /** Where inside `from`'s body the call is written, when the server said. */
  readonly callSite?: SourceLocation;
  readonly marker?: CallMarker;
}

// ---------------------------------------------------------------------------
// The graph
// ---------------------------------------------------------------------------

export interface CallGraphMeta {
  readonly irVersion: string;
  /** ISO 8601. A snapshot of a workspace, never a persisted document. */
  readonly generatedAt: string;
  /** The depth the walk was allowed to reach. */
  readonly maxDepth: number;
  /** Whether callees outside the workspace were kept. */
  readonly includeExternal: boolean;
  /** True when at least one call carries `marker: 'truncated'`. */
  readonly truncated: boolean;
  /** Human-readable degradation notes, surfaced in the UI and in the diagram. */
  readonly notes?: readonly string[];
}

export interface CallGraph {
  /** The callable the user asked about. Always present in `nodes`. */
  readonly root: CallNodeId;
  /** First-use order — which is the order lifelines are declared in. */
  readonly participants: readonly CallParticipant[];
  readonly nodes: readonly CallNode[];
  /** Ordered by {@link Call.order}. Duplicates preserved. */
  readonly calls: readonly Call[];
  readonly meta: CallGraphMeta;
}

// ---------------------------------------------------------------------------
// Construction
// ---------------------------------------------------------------------------

export interface CreateCallGraphInput {
  readonly root: CallNodeId;
  readonly participants?: readonly CallParticipant[];
  readonly nodes?: readonly CallNode[];
  readonly calls?: readonly Call[];
  readonly meta?: Partial<CallGraphMeta>;
}

/**
 * Build a graph, filling in `meta.irVersion`, defaulting `generatedAt` to now
 * and deriving `truncated` from the calls unless it is stated explicitly.
 * Callers that need a deterministic timestamp (tests, golden files) pass one.
 */
export function createCallGraph(input: CreateCallGraphInput): CallGraph {
  const calls = input.calls ?? [];
  return {
    root: input.root,
    participants: input.participants ?? [],
    nodes: input.nodes ?? [],
    calls,
    meta: {
      maxDepth: input.meta?.maxDepth ?? 0,
      includeExternal: input.meta?.includeExternal ?? false,
      ...input.meta,
      irVersion: IR_VERSION,
      generatedAt: input.meta?.generatedAt ?? new Date().toISOString(),
      truncated: input.meta?.truncated ?? calls.some((call) => call.marker === 'truncated'),
    },
  };
}

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------

export function findCallNode(graph: CallGraph, id: CallNodeId): CallNode | undefined {
  return graph.nodes.find((node) => node.id === id);
}

export function findParticipant(
  graph: CallGraph,
  id: ParticipantId,
): CallParticipant | undefined {
  return graph.participants.find((participant) => participant.id === id);
}

/** The participant a callable belongs to, or `undefined` if either is unknown. */
export function participantOf(graph: CallGraph, id: CallNodeId): CallParticipant | undefined {
  const node = findCallNode(graph, id);
  return node === undefined ? undefined : findParticipant(graph, node.participantId);
}

/** `Catalog.find` — for logs, titles and messages. Falls back to the bare name. */
export function qualifiedCallName(graph: CallGraph, id: CallNodeId): string {
  const node = findCallNode(graph, id);
  if (node === undefined) {
    return id;
  }
  const participant = findParticipant(graph, node.participantId);
  return participant === undefined ? node.symbolName : `${participant.name}.${node.symbolName}`;
}

/**
 * The calls made by one callable, in message order.
 *
 * Used by the emitter to walk the graph depth-first from the root; a plain
 * filter is fine because a sequence-diagram graph is small by construction
 * (bounded by `maxDepth` and by how much a human can read).
 */
export function callsFrom(graph: CallGraph, id: CallNodeId): readonly Call[] {
  return graph.calls.filter((call) => call.from === id);
}

/**
 * Participants in first-use order: the root's lifeline first, then each callee's
 * as the walk first reaches it.
 *
 * The walk already emits them in this order, so this is a *normalisation* for
 * graphs assembled by hand or merged — it re-derives the order from
 * `calls`, and appends any participant the calls never mention (the root's own,
 * on a graph with no calls at all) so nothing is lost.
 */
export function participantsInFirstUseOrder(graph: CallGraph): readonly CallParticipant[] {
  const byId = new Map(graph.participants.map((participant) => [participant.id, participant]));
  const ordered: CallParticipant[] = [];
  const seen = new Set<ParticipantId>();

  const take = (id: ParticipantId | undefined): void => {
    if (id === undefined || seen.has(id)) {
      return;
    }
    const participant = byId.get(id);
    if (participant === undefined) {
      return;
    }
    seen.add(id);
    ordered.push(participant);
  };

  take(findCallNode(graph, graph.root)?.participantId);
  for (const call of [...graph.calls].sort((a, b) => a.order - b.order)) {
    take(findCallNode(graph, call.from)?.participantId);
    take(findCallNode(graph, call.to)?.participantId);
  }
  for (const participant of graph.participants) {
    take(participant.id);
  }

  return ordered;
}

/**
 * Drop every external participant, its callables, and the calls that touch
 * them.
 *
 * Applied by the harvest layer when `includeExternal` is false. It is a
 * *filter*, not a different walk: keeping one code path means the two settings
 * cannot disagree about ordering or markers. `meta.includeExternal` records
 * which way the graph was built, and a note is added when anything was removed
 * so the diagram never quietly under-reports.
 */
export function withoutExternals(graph: CallGraph): CallGraph {
  const dropped = new Set(
    graph.nodes.filter((node) => node.isExternal).map((node) => node.id),
  );
  if (dropped.size === 0) {
    return graph;
  }

  const calls = graph.calls
    .filter((call) => !dropped.has(call.from) && !dropped.has(call.to))
    // `order` stays ascending but is renumbered so it remains dense — golden
    // output should not carry holes where an external used to be.
    .map((call, index) => ({ ...call, order: index }));

  const nodes = graph.nodes.filter((node) => !node.isExternal);
  const participants = graph.participants.filter((participant) => !participant.isExternal);
  const notes = [
    ...(graph.meta.notes ?? []),
    `${dropped.size} call target(s) outside the workspace were omitted; ` +
      'enable lsp-uml.sequence.includeExternal to show them.',
  ];

  return {
    ...graph,
    participants,
    nodes,
    calls,
    meta: {
      ...graph.meta,
      truncated: calls.some((call) => call.marker === 'truncated'),
      notes,
    },
  };
}
