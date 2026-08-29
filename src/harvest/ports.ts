/**
 * The `SymbolSource` port: "give me a UML model of this code".
 *
 * This is the driven-side boundary of the hexagon
 * (.claude/skills/ddd-hexagonal/SKILL.md). The composition root
 * (`src/extension.ts`) constructs a concrete implementation — today
 * `VscodeSymbolSource`, which answers by asking the active language server —
 * and hands it to whatever needs a model. Nothing above this port knows that
 * VS Code, LSP, or `DocumentSymbol` exist.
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

import type { HarvestScope, UmlModel } from '../ir';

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
