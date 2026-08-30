/**
 * The driven-side **ports** of the hexagon: `SymbolSource` ("give me a UML model
 * of this code") and `CallGraphSource` ("walk the calls out of this method").
 *
 * ## Why they live in `src/ir/` and not in `src/harvest/`
 *
 * A port belongs to the side that *needs* it, not to the side that implements
 * it — that is the whole point of dependency inversion. These interfaces used to
 * sit in `src/harvest/ports.ts`, so every use case in `src/app/` imported its
 * own contract *from the adapter package* and the dependency arrow pointed the
 * wrong way: on paper the application layer depended on the VS Code adapter.
 * Nothing broke, because the file itself is `vscode`-free, but the layering was
 * only true by accident. Card 31 moved them here, beside the IR they speak in.
 * The compatibility re-export that
 * `src/harvest/ports.ts` carried through wave 1 is gone: every importer names
 * `src/ir` now.
 *
 * The composition root (`src/extension.ts`) constructs the concrete
 * implementations — today `VscodeSymbolSource` and `VscodeCallGraphSource`,
 * which answer by asking the active language server — and hands them to whatever
 * needs a model. Nothing above these ports knows that VS Code, LSP, or
 * `DocumentSymbol` exist.
 *
 * Deliberate properties of the surface:
 *
 * - **`vscode`-free.** URIs are strings (as they are in the IR, so a model
 *   survives the webview postMessage bridge) and cancellation is a structural
 *   one-property interface that `vscode.CancellationToken` happens to satisfy.
 *   The port compiles and can be faked under bare vitest.
 * - **Renderer-agnostic.** The only thing it returns is a `UmlModel`. There is
 *   no "give me the raw symbols" escape hatch, because that would let a
 *   renderer reach around the IR (CLAUDE.md boundary 1).
 * - **It does not throw for a weak server.** A language server that is missing,
 *   silent, or missing a capability yields a *sparser model* — fewer entities,
 *   fewer edges, honest `completeness` flags, and a human-readable line in
 *   `meta.notes` — never a rejected promise. Rejections are reserved for
 *   programmer errors and genuinely unreadable input. This is decision 07's
 *   "still empty is degraded, not failed", expressed as a type.
 */

import type { CallGraph } from './callGraph';
import type { HarvestScope, Position, SourceLocation, UmlModel } from './model';
import type { UseCaseModel } from './useCase';

/**
 * The one thing we need from a cancellation token. `vscode.CancellationToken`
 * satisfies this structurally, so the adapter can pass one straight through
 * without this module importing `vscode`.
 *
 * Cancellation is cooperative and coarse by necessity: `executeCommand` accepts
 * no token, so an in-flight provider call cannot be aborted
 * (docs/04-research-lsp-capabilities.md §5). A harvest checks the flag between
 * files and between entities and stops issuing new commands.
 */
export interface CancellationLike {
  readonly isCancellationRequested: boolean;
}

export interface HarvestProgress {
  /** Units of work finished so far. */
  readonly completed: number;
  /** Total units, known up front once files are enumerated. */
  readonly total: number;
  /** Human-readable description of the unit in flight, e.g. a file name. */
  readonly label?: string;
}

export interface HarvestOptions {
  readonly cancellation?: CancellationLike;
  readonly onProgress?: (progress: HarvestProgress) => void;
  /**
   * Maximum provider calls in flight. Small on purpose: a language server is a
   * single process and crabviz goes fully sequential. Default 4.
   */
  readonly maxConcurrency?: number;
  /**
   * Glob (relative to the scope) limiting which files a folder/workspace
   * harvest enumerates. Defaults to every file; non-code files are cheap to
   * skip because they have no language server behind them.
   */
  readonly include?: string;
  /** Glob of paths to skip. Defaults to the usual dependency/build directories. */
  readonly exclude?: string;
  /**
   * Upper bound on files visited in one harvest. Exceeding it truncates the
   * scope and records why in `meta.notes` rather than hanging the editor.
   * Default 500.
   */
  readonly maxFiles?: number;
  /**
   * Whether to enrich members that have no `DocumentSymbol.detail` with a
   * display signature taken from the hover provider
   * (decisions/15-hover-display-signatures.md). Default `'on'`.
   *
   * It is an *option*, not a `vscode.workspace.getConfiguration` call, because
   * this package is settings-free by contract — the app layer reads
   * `lsp-uml.signatures` and passes the answer in (src/app/settings.ts).
   * `'off'` issues **no hover requests at all**; it is the escape hatch for a
   * slow server or a very large scope.
   */
  readonly signatures?: 'on' | 'off';
  /**
   * Upper bound on hover requests in one harvest. Past it the pass stops and
   * says so in `meta.notes`, rather than turning a folder harvest into
   * thousands of round trips. Default 500.
   */
  readonly maxSignatureLookups?: number;
}

/**
 * Turns source code into a `UmlModel`.
 *
 * Both methods always resolve. Both are safe to call concurrently, and neither
 * mutates anything the caller owns.
 */
export interface SymbolSource {
  /**
   * Harvest a single document. Fast path for "class diagram for this file".
   *
   * Note the inherent limit of a one-file harvest on servers without a type
   * hierarchy provider: hierarchy edges are discovered by asking a *supertype*
   * for its implementors, so an edge only appears when the supertype is inside
   * the harvested document. A file holding only a subclass produces entities
   * with no edges and `inheritance` completeness that says so.
   *
   * @param uri document URI as a string, e.g. `file:///work/src/media.ts`
   */
  harvestDocument(uri: string, options?: HarvestOptions): Promise<UmlModel>;

  /**
   * Harvest a user-selected scope: one file, a folder, or the workspace.
   * Enumerates documents, harvests each, and resolves hierarchy edges against
   * the union of everything found — so a folder harvest sees edges that the
   * same files harvested one at a time cannot.
   */
  harvestScope(scope: HarvestScope, options?: HarvestOptions): Promise<UmlModel>;
}

// ---------------------------------------------------------------------------
// The `CallGraphSource` port (decisions/08-sequence-call-model.md)
// ---------------------------------------------------------------------------

/**
 * A second port, deliberately not a third method on {@link SymbolSource}.
 *
 * `SymbolSource`'s contract is "give me a `UmlModel`". A method returning a
 * `CallGraph` would make it two ports wearing one name, and the class-diagram
 * use case would depend on a capability it never exercises. Decision 08 records
 * the reasoning; the practical consequence is that `SymbolSource`'s surface is
 * unchanged and its adapter did not have to be touched.
 *
 * The failure policy is the same, and for the same reason: a server with no
 * call-hierarchy provider is *degraded*, not broken. It yields
 * {@link CallGraphOutcome} with `status: 'unsupported'` — never a rejection.
 */

/** The callable a sequence diagram is about. */
export interface ResolvedCallable {
  /** The callable's own name, e.g. `checkout`. */
  readonly name: string;
  /** Its container, e.g. `LendingService`; absent for a free function. */
  readonly containerName?: string;
  /** `LendingService.checkout`, or just `checkout` when there is no container. */
  readonly qualifiedName: string;
  /** The identifier's range — where provider commands must be aimed. */
  readonly location: SourceLocation;
}

export interface CallGraphOptions {
  readonly cancellation?: CancellationLike;
  readonly onProgress?: (progress: HarvestProgress) => void;
  /**
   * How many levels of outgoing calls to expand. Depth 1 is "the calls this
   * method makes"; calls at `maxDepth` are kept but marked truncated, because a
   * silent stop would read as "this callee makes no calls". Clamped to 1..10.
   */
  readonly maxDepth?: number;
  /**
   * Keep callees outside the workspace (`lib.es5.d.ts`, `node_modules`, the
   * standard library) as flagged external participants. Default `false`: a
   * diagram of `Date.setDate` and `Array.push` buries the collaboration the user
   * asked about.
   */
  readonly includeExternal?: boolean;
  /** Provider calls in flight while expanding one level. Default 4. */
  readonly maxConcurrency?: number;
  /**
   * Upper bound on messages. Exceeding it stops the walk and records why, rather
   * than rendering a diagram no one can read. Default 300.
   */
  readonly maxCalls?: number;
}

/**
 * Why a request for a sequence diagram did or did not produce one. Three
 * outcomes because the UI owes the user three different sentences:
 *
 * - `'ok'` — a graph, possibly empty (a leaf function calls nothing) and
 *   possibly with notes.
 * - `'no-callable'` — the cursor is not inside a function or method. Nothing is
 *   wrong; the user pointed at the wrong thing.
 * - `'unsupported'` — the callable was found, but the active language server
 *   returned no call-hierarchy item for it. This is
 *   features/graceful-degradation.feature's case and must be *said*, not shown
 *   as an empty diagram.
 */
export type CallGraphOutcome =
  | { readonly status: 'ok'; readonly callable: ResolvedCallable; readonly graph: CallGraph }
  | { readonly status: 'no-callable' }
  | { readonly status: 'unsupported'; readonly callable: ResolvedCallable };

export interface CallGraphSource {
  /**
   * Walk outgoing calls from the callable at `position`, depth-limited.
   *
   * Always resolves. `position` is a cursor, not necessarily an identifier: the
   * implementation resolves the *enclosing* callable from the document's own
   * symbols, so clicking anywhere in a method body works.
   */
  harvestCallGraph(
    uri: string,
    position: Position,
    options?: CallGraphOptions,
  ): Promise<CallGraphOutcome>;
}

// ---------------------------------------------------------------------------
// The `UseCaseSource` port (decisions/17-derived-use-case-view.md)
// ---------------------------------------------------------------------------

/**
 * A **third** port, and for the reason decision 08 gave for the second.
 *
 * A `UseCaseModel` is not a `UmlModel`, so folding this into `SymbolSource`
 * would make that contract two ports wearing one name and would hand the
 * class-diagram use case a capability it never exercises.
 * {@link CallGraphSource} is closer in machinery — both walk VS Code's call
 * hierarchy — but its contract is "walk *out* of this callable from a cursor",
 * which is the opposite direction over a different unit of work. Three
 * questions, three ports; the composition root wires all three to adapters that
 * happen to share a provider.
 *
 * The failure policy is the same as both siblings': a server that cannot answer
 * call hierarchy yields an *outcome*, never a rejection.
 */

export interface UseCaseOptions {
  readonly cancellation?: CancellationLike;
  readonly onProgress?: (progress: HarvestProgress) => void;
  /**
   * Upper bound on **symbols asked about** in one run. Each costs up to two
   * provider round trips (`prepareCallHierarchy`, then `provideIncomingCalls`),
   * so this is not the round-trip count; it is the count of things the picture
   * could have been about. Past it the pass stops and the caveat reports how
   * many of how many were scanned. Default 200 (decision 17).
   */
  readonly maxCallerLookups?: number;
  /** Provider calls in flight. Default 4, like every other pass. */
  readonly maxConcurrency?: number;
  /** Glob (relative to the scope) limiting which files are enumerated. */
  readonly include?: string;
  /** Glob of paths to skip. Defaults to the usual dependency/build directories. */
  readonly exclude?: string;
  /** Upper bound on files visited. Default 500, as for a class harvest. */
  readonly maxFiles?: number;
  /**
   * Workspace folder URIs, used to render an actor's module path relative to
   * something a human recognises, and to decide what collapses into the single
   * `external` actor. Defaults to the open folders.
   */
  readonly workspaceRoots?: readonly string[];
}

/**
 * Why a request for a use-case view did or did not produce one. Three outcomes
 * because the UI owes the user three different sentences:
 *
 * - `'ok'` — a model. Possibly with no use cases in it, which is a real answer:
 *   nothing outside the scope calls into it.
 * - `'no-symbols'` — the scope yielded nothing to ask about. An empty folder, a
 *   folder of data files, or a server that never woke up; the model's notes say
 *   which, as far as it can be known.
 * - `'unsupported'` — callables were found, and the server answered no call
 *   hierarchy for any of them. features/graceful-degradation.feature's case, and
 *   it must be *said* rather than shown as an empty diagram.
 */
export type UseCaseOutcome =
  | { readonly status: 'ok'; readonly model: UseCaseModel }
  | { readonly status: 'no-symbols'; readonly model: UseCaseModel }
  | { readonly status: 'unsupported'; readonly model: UseCaseModel };

export interface UseCaseSource {
  /**
   * Analyse a folder's boundary: which of its callables receive calls from
   * outside it, and which modules make them.
   *
   * Always resolves. A `file` or `workspace` scope is accepted and answered
   * honestly — a file boundary is a legitimate, narrower question — but the
   * gesture that produces one is a folder in the explorer.
   */
  harvestUseCases(scope: HarvestScope, options?: UseCaseOptions): Promise<UseCaseOutcome>;
}
