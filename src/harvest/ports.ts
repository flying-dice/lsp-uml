/**
 * @deprecated Import the ports from `src/ir` (or `src/ir/ports.ts`) instead.
 *
 * The `SymbolSource` and `CallGraphSource` interfaces moved to
 * `src/ir/ports.ts` in card 31. They were never adapter code — they are the
 * contracts the *application* layer states and the harvest adapter satisfies —
 * but living here made every `src/app/` use case import its own contract from
 * the adapter package, pointing the dependency arrow at exactly the thing
 * hexagonal layering says it must not point at.
 *
 * This file is the compatibility bridge so the move could land without
 * rewriting every importer in one commit. It re-exports, adds nothing, and is
 * expected to disappear once `src/app/**` and the harvest adapters import from
 * `src/ir` directly. Do not add anything new here.
 *
 * TODO: clean-code (card 31, COUPLING 0.45) — migrate the importers and delete
 * this file. They are `src/app/classDiagramCommand.ts`,
 * `src/app/sequenceDiagramCommand.ts`, `src/app/canvasCommand.ts`,
 * `src/app/threeViewCommand.ts` (all `import type … from '../harvest'`), plus
 * `src/harvest/vscodeSymbolSource.ts`, `src/harvest/vscodeCallGraphSource.ts`
 * and `src/harvest/passes/*.ts`. Left for the agent that owns `src/app/**`.
 */

export type {
  CallGraphOptions,
  CallGraphOutcome,
  CallGraphSource,
  CancellationLike,
  HarvestOptions,
  HarvestProgress,
  ResolvedCallable,
  SymbolSource,
} from '../ir/ports';
