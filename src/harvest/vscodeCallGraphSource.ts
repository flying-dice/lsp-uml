/**
 * The driven adapter behind {@link CallGraphSource}: builds a
 * {@link CallGraph} by walking `vscode.prepareCallHierarchy` +
 * `vscode.provideOutgoingCalls` (decisions/07 phase 2, modelled per
 * decisions/08).
 *
 * Thin, like its `SymbolSource` sibling. Shape lives in the pure `mapCalls.ts`,
 * timing in the pure `retry.ts`, provider access in `providerCommands.ts`. What
 * is left here is the walk: how deep, in what order, what to do at a cycle, and
 * what to say when the server has nothing.
 *
 * ## The walk
 *
 * **Breadth-first, level by level.** Each level's `provideOutgoingCalls`
 * requests are issued with bounded concurrency and then *applied in input
 * order*, so the graph is byte-identical run to run despite the concurrency.
 * Breadth-first also means the first path that reaches a callable is the
 * shortest one, which is the right place to expand it and the right parent
 * chain to test ancestry against.
 *
 * Diagram order is a separate concern: a sequence diagram reads depth-first, so
 * `CallGraphBuilder.build` renumbers the collected edges into pre-order
 * (`mapCalls.ts`, {@link orderCalls}).
 *
 * ## Where the walk stops, and how it says so
 *
 * Four stopping conditions, three of which are visible in the output:
 *
 * | Condition | Edge kept? | Marker |
 * | --- | --- | --- |
 * | callee is the caller, or an ancestor on its path | yes | `recursion` |
 * | `maxDepth` reached | yes | `truncated` |
 * | callee is outside the workspace | yes | none; the participant is flagged |
 * | callee already expanded elsewhere (a DAG join) | yes | none; not re-walked |
 *
 * Nothing is dropped for being repetitive. A sequence diagram whose messages
 * silently disappear is worse than a busy one.
 *
 * ## Cancellation and timeouts
 *
 * `executeCommand` accepts no token (docs/04-research-lsp-capabilities.md §5),
 * so cancellation is checked between levels and between callees, and every
 * provider call is wrapped in the per-command timeout that `retry.ts` provides.
 * A cancelled walk returns what it has, with a note — never a rejection.
 */

import * as vscode from 'vscode';

import type { CallGraph, CallNode, Position, Range } from '../ir';
import { makeSourceLocation, withoutExternals } from '../ir';

import type { PlainCallHierarchyItem, PlainOutgoingCall, UnorderedCall } from './mapCalls';
import {
  CallGraphBuilder,
  decideMarker,
  describeCallable,
  findEnclosingCallable,
  firstCallSite,
  isWorkspaceUri,
  sortByCallSite,
} from './mapCalls';
import type { PlainDocumentSymbol } from './mapSymbols';
import { mapDocument } from './mapSymbols';
import type {
  CallGraphOptions,
  CallGraphOutcome,
  CallGraphSource,
  CancellationLike,
  HarvestProgress,
  ResolvedCallable,
} from '../ir/ports';
import { PROVIDER_COMMANDS, executeProviderList } from './providerCommands';
import type { RetryOptions } from './retry';
import { mapWithConcurrency } from './retry';

/**
 * The root document and `prepareCallHierarchy` may both hit a cold server, so
 * they get the warm-up ladder. Shorter than the class-diagram harvest's,
 * because a sequence diagram is one file's worth of work and a user watching a
 * single method wants an answer or an explanation, not 20s of patience.
 */
const WARMUP_RETRY: RetryOptions = {
  attempts: 5,
  initialDelayMs: 250,
  maxDelayMs: 2_000,
  timeoutMs: 15_000,
};

/**
 * Outgoing calls get **one** attempt. An empty answer here is the normal,
 * expected reply for a leaf function, so retrying it would spend the whole
 * backoff ladder proving something true — card 01's 26-second lesson
 * (docs/04-research-lsp-capabilities.md, correction 4). The single attempt
 * still carries a timeout, which is the part that matters.
 */
const CALL_RETRY: RetryOptions = { attempts: 1, timeoutMs: 10_000 };

const DEFAULT_MAX_DEPTH = 3;
const MAX_ALLOWED_DEPTH = 10;
const DEFAULT_CONCURRENCY = 4;
const DEFAULT_MAX_CALLS = 300;

export interface VscodeCallGraphSourceOptions {
  readonly warmupRetry?: RetryOptions;
  readonly callRetry?: RetryOptions;
  /**
   * Workspace folder URIs, for deciding what counts as external. Defaults to
   * the open folders; injectable so the walk can be reasoned about in tests.
   */
  readonly workspaceRoots?: readonly string[];
}

/**
 * One entry of the breadth-first frontier.
 *
 * It carries the **provider's own** `CallHierarchyItem` alongside the plain
 * projection, and that is load-bearing rather than lazy. `provideOutgoingCalls`
 * resolves its argument through VS Code's call-hierarchy *session*: the item
 * object returned by `prepareCallHierarchy` (or by a previous outgoing-calls
 * reply) carries internal session/item identity that a structurally identical
 * `new vscode.CallHierarchyItem(...)` does not. Reconstructing one compiles,
 * type-checks, and quietly returns **zero calls** for every node — a walk that
 * looks like "this method calls nothing" for an entire codebase. So the raw
 * object travels with the plain data; only the plain data crosses into
 * `mapCalls.ts`, which stays `vscode`-free.
 */
interface Frontier {
  readonly node: CallNode;
  readonly item: PlainCallHierarchyItem;
  /** The provider's own object — the only thing `provideOutgoingCalls` accepts. */
  readonly raw: vscode.CallHierarchyItem;
  readonly depth: number;
}

/** A callee, in both representations, so neither side has to give one up. */
interface OutgoingPair {
  readonly plain: PlainOutgoingCall;
  readonly raw: vscode.CallHierarchyItem;
}

/**
 * Everything one level of the walk needs that is not the level itself.
 *
 * Bundled rather than passed as eight parameters because the frontier step is
 * where all the walk's *policy* lives — depth, cycles, caps, workspace
 * membership — and the loop that drives it should read as "expand this level,
 * take the next one" with no policy visible at all.
 */
interface WalkContext {
  readonly builder: CallGraphBuilder;
  readonly describe: (item: PlainCallHierarchyItem, external: boolean) => Promise<CallNode>;
  /** Node id → the node that first reached it. The root maps to itself. */
  readonly parents: Map<string, string>;
  readonly expanded: Set<string>;
  readonly roots: readonly string[];
  readonly maxDepth: number;
  readonly maxCalls: number;
  readonly cancellation: CancellationLike | undefined;
}

/** What one level produced: the next frontier, and whether the cap was hit. */
interface LevelResult {
  readonly next: Frontier[];
  readonly calls: number;
  readonly capped: boolean;
}

export class VscodeCallGraphSource implements CallGraphSource {
  constructor(private readonly options: VscodeCallGraphSourceOptions = {}) {}

  async harvestCallGraph(
    uri: string,
    position: Position,
    options: CallGraphOptions = {},
  ): Promise<CallGraphOutcome> {
    const maxDepth = clampDepth(options.maxDepth);
    const includeExternal = options.includeExternal ?? false;
    const documentUri = vscode.Uri.parse(uri);
    const symbolCache = new Map<string, readonly PlainDocumentSymbol[]>();

    const symbols = await this.readSymbols(documentUri, symbolCache);
    const enclosing = findEnclosingCallable(symbols, position);
    if (enclosing === undefined) {
      return { status: 'no-callable' };
    }

    const callable = toResolvedCallable(uri, enclosing.symbol, enclosing.containerPath);

    const prepared = await executeProviderList<vscode.CallHierarchyItem>(
      PROVIDER_COMMANDS.prepareCallHierarchy,
      [documentUri, new vscode.Position(callable.location.range.start.line, callable.location.range.start.character)],
      this.options.warmupRetry ?? WARMUP_RETRY,
    );
    const rootItem = prepared.value[0];
    if (rootItem === undefined) {
      return { status: 'unsupported', callable };
    }

    const graph = await this.walk(rootItem, {
      ...options,
      maxDepth,
      includeExternal,
      symbolCache,
    });

    return { status: 'ok', callable, graph };
  }

  // -------------------------------------------------------------------------
  // The breadth-first walk
  // -------------------------------------------------------------------------

  private async walk(
    rootItem: vscode.CallHierarchyItem,
    options: CallGraphOptions & {
      readonly maxDepth: number;
      readonly includeExternal: boolean;
      readonly symbolCache: Map<string, readonly PlainDocumentSymbol[]>;
    },
  ): Promise<CallGraph> {
    const { maxDepth, includeExternal, symbolCache } = options;
    const roots = this.options.workspaceRoots ?? workspaceRoots();
    const maxCalls = options.maxCalls ?? DEFAULT_MAX_CALLS;
    const concurrency = options.maxConcurrency ?? DEFAULT_CONCURRENCY;
    const progress = makeProgressReporter(options.onProgress);

    const builder = new CallGraphBuilder();
    const describe = async (item: PlainCallHierarchyItem, external: boolean): Promise<CallNode> => {
      // Skipping documentSymbol for externals we are about to filter out saves a
      // provider call per lib file — and `lib.es5.d.ts` is not a cheap one.
      const entities =
        external && !includeExternal
          ? []
          : mapDocument(item.uri, await this.readSymbols(vscode.Uri.parse(item.uri), symbolCache))
              .entities;
      return builder.add(describeCallable(item, entities, external));
    };

    const rootPlain = toPlainItem(rootItem);
    const rootNode = await describe(rootPlain, false);

    const context: WalkContext = {
      builder,
      describe,
      parents: new Map<string, string>([[rootNode.id, rootNode.id]]),
      expanded: new Set<string>(),
      roots,
      maxDepth,
      maxCalls,
      cancellation: options.cancellation,
    };

    let calls = 0;
    let frontier: Frontier[] = [{ node: rootNode, item: rootPlain, raw: rootItem, depth: 0 }];

    while (frontier.length > 0) {
      if (isCancelled(options.cancellation)) {
        builder.note('The call walk was cancelled; this diagram is incomplete.');
        break;
      }

      const fetched = await this.fetchLevel(frontier, concurrency, context, progress);
      const level = await expandLevel(frontier, fetched, calls, context);
      calls = level.calls;
      if (level.capped) {
        break;
      }
      frontier = level.next;
    }

    const graph = builder.build(rootNode.id, {
      generatedAt: new Date().toISOString(),
      maxDepth,
      includeExternal,
    });

    return includeExternal ? graph : withoutExternals(graph);
  }

  /**
   * Ask every node on this level for its outgoing calls.
   *
   * Fetch concurrently, apply sequentially: `mapWithConcurrency` preserves input
   * order, so the graph does not depend on which request won a race. Sorting
   * happens here, at the fetch, because `sortByCallSite` reorders without
   * cloning — identity survives, and with it the pairing back to each callee's
   * provider object, which `provideOutgoingCalls` will not accept a copy of.
   */
  private async fetchLevel(
    frontier: readonly Frontier[],
    concurrency: number,
    context: WalkContext,
    progress: ProgressReporter,
  ): Promise<OutgoingPair[][]> {
    return mapWithConcurrency(frontier, concurrency, async (entry) => {
      if (isCancelled(context.cancellation)) {
        return [];
      }
      context.expanded.add(entry.node.id);
      const outgoing = await this.readOutgoingCalls(entry.raw);
      progress.step(entry.item.name);
      const rawByPlain = new Map(outgoing.map((pair) => [pair.plain, pair.raw]));
      return sortByCallSite(outgoing.map((pair) => pair.plain)).map((plain) => ({
        plain,
        raw: rawByPlain.get(plain) as vscode.CallHierarchyItem,
      }));
    });
  }

  // -------------------------------------------------------------------------
  // Provider access
  // -------------------------------------------------------------------------

  /**
   * `executeDocumentSymbolProvider` for one file, cached for the run.
   *
   * The cache is per harvest, never per instance: a stale symbol tree would put
   * a callee on the wrong lifeline, and a sequence diagram is cheap enough to
   * re-read the two or three files it actually touches.
   */
  private async readSymbols(
    uri: vscode.Uri,
    cache: Map<string, readonly PlainDocumentSymbol[]>,
  ): Promise<readonly PlainDocumentSymbol[]> {
    const key = uri.toString();
    const cached = cache.get(key);
    if (cached !== undefined) {
      return cached;
    }

    try {
      await vscode.workspace.openTextDocument(uri);
    } catch {
      cache.set(key, []);
      return [];
    }

    const outcome = await executeProviderList<PlainDocumentSymbol>(
      PROVIDER_COMMANDS.documentSymbols,
      [uri],
      this.options.warmupRetry ?? WARMUP_RETRY,
    );
    cache.set(key, outcome.value);
    return outcome.value;
  }

  private async readOutgoingCalls(
    item: vscode.CallHierarchyItem,
  ): Promise<readonly OutgoingPair[]> {
    const outcome = await executeProviderList<vscode.CallHierarchyOutgoingCall>(
      PROVIDER_COMMANDS.outgoingCalls,
      [item],
      this.options.callRetry ?? CALL_RETRY,
    );
    return outcome.value.map((call) => ({
      plain: { to: toPlainItem(call.to), fromRanges: call.fromRanges.map(toRange) },
      raw: call.to,
    }));
  }
}

// ---------------------------------------------------------------------------
// Walk policy
// ---------------------------------------------------------------------------

/**
 * Turn one level's fetched callees into edges, and decide which of them the
 * *next* level walks.
 *
 * This is the whole of the walk's policy, and it is a single pass with four
 * decisions per callee: is it outside the workspace, does it need a marker
 * (recursion / truncation), have we run out of message budget, and is it worth
 * expanding. Nothing is ever dropped for being repetitive — an edge is always
 * recorded, and only the *expansion* is suppressed, because a sequence diagram
 * whose messages silently disappear is worse than a busy one.
 *
 * Provider-free on purpose (it only calls `context.describe`, which the caller
 * supplies), so the shape of a walk can be reasoned about without a server.
 */
async function expandLevel(
  frontier: readonly Frontier[],
  fetched: readonly (readonly OutgoingPair[])[],
  callsSoFar: number,
  context: WalkContext,
): Promise<LevelResult> {
  const next: Frontier[] = [];
  let calls = callsSoFar;

  for (const [index, outgoing] of fetched.entries()) {
    const entry = frontier[index];
    if (entry === undefined) {
      continue;
    }

    for (const { plain: outgoingCall, raw } of outgoing) {
      if (calls >= context.maxCalls) {
        context.builder.note(
          `Stopped after ${context.maxCalls} messages; reduce lsp-uml.sequence.maxDepth for a readable diagram.`,
        );
        return { next, calls, capped: true };
      }

      const external = !isWorkspaceUri(outgoingCall.to.uri, context.roots);
      const calleeNode = await context.describe(outgoingCall.to, external);
      const depth = entry.depth + 1;

      const marker = decideMarker({
        callerId: entry.node.id,
        calleeId: calleeNode.id,
        depth,
        maxDepth: context.maxDepth,
        parents: context.parents,
      });

      const callSite = firstCallSite(outgoingCall, entry.item.uri);
      const call: UnorderedCall = {
        from: entry.node.id,
        to: calleeNode.id,
        depth,
        ...(marker === undefined ? {} : { marker }),
        ...(callSite === undefined ? {} : { callSite }),
      };
      context.builder.addCall(call);
      calls += 1;

      const walkable =
        marker === undefined &&
        !external &&
        !context.expanded.has(calleeNode.id) &&
        depth < context.maxDepth;
      if (walkable && !context.parents.has(calleeNode.id)) {
        context.parents.set(calleeNode.id, entry.node.id);
        next.push({ node: calleeNode, item: outgoingCall.to, raw, depth });
      }
    }
  }

  return { next, calls, capped: false };
}

function clampDepth(requested: number | undefined): number {
  const value = requested ?? DEFAULT_MAX_DEPTH;
  if (!Number.isFinite(value)) {
    return DEFAULT_MAX_DEPTH;
  }
  return Math.min(MAX_ALLOWED_DEPTH, Math.max(1, Math.floor(value)));
}

// ---------------------------------------------------------------------------
// vscode ⇄ plain conversion
// ---------------------------------------------------------------------------

function toRange(range: vscode.Range): Range {
  return {
    start: { line: range.start.line, character: range.start.character },
    end: { line: range.end.line, character: range.end.character },
  };
}

function toPlainItem(item: vscode.CallHierarchyItem): PlainCallHierarchyItem {
  return {
    name: item.name,
    kind: item.kind,
    uri: item.uri.toString(),
    range: toRange(item.range),
    selectionRange: toRange(item.selectionRange),
    ...(item.detail === undefined || item.detail === '' ? {} : { detail: item.detail }),
  };
}

function toResolvedCallable(
  uri: string,
  symbol: PlainDocumentSymbol,
  containerPath: readonly string[],
): ResolvedCallable {
  const containerName = containerPath[containerPath.length - 1];
  return {
    name: symbol.name,
    ...(containerName === undefined ? {} : { containerName }),
    qualifiedName: [...containerPath, symbol.name].join('.'),
    location: makeSourceLocation(uri, symbol.selectionRange),
  };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function workspaceRoots(): readonly string[] {
  return (vscode.workspace.workspaceFolders ?? []).map((folder) => folder.uri.toString());
}

function isCancelled(cancellation: CancellationLike | undefined): boolean {
  return cancellation?.isCancellationRequested === true;
}

interface ProgressReporter {
  step(label: string): void;
}

/**
 * A call walk cannot know its total up front — each level's size is discovered
 * by asking. Progress is therefore reported as work done against a total that
 * grows with it, which `withProgress` renders as steady motion rather than a
 * bar that lies.
 */
function makeProgressReporter(
  onProgress: ((progress: HarvestProgress) => void) | undefined,
): ProgressReporter {
  let completed = 0;
  return {
    step(label: string) {
      completed += 1;
      onProgress?.({ completed, total: completed + 1, label });
    },
  };
}
