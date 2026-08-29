---
status: Proposed
date: 2026-08-29
---
# Decision 07 — Phased harvest strategy

## Context

The LSP feasibility research (docs/04-research-lsp-capabilities.md) verified what the provider commands from decision 01 can actually deliver. Structure (entities, members, nesting, locations) is universal via `executeDocumentSymbolProvider`, but `DocumentSymbol` carries no member types, so typed associations need fallback techniques; and type hierarchy (LSP 3.17) is missing on two of our most likely first audiences — tsserver and rust-analyzer. Server warm-up is a documented pain point (commands return empty before indexing completes; crabviz retries 5×600 ms), commands accept no `CancellationToken`, and workspace-wide harvesting is inherently O(files) with several requests per file. A harvest strategy must ship value on every server while degrading honestly where capabilities are missing.

## Decision

Harvest in three phases, each independently useful and independently skippable:

- **Phase 1 — structural diagram (ships first).** `findFiles` → `openTextDocument` → `executeDocumentSymbolProvider` per file: classes/interfaces/enums, members (names plus `detail` as display-only signature text — never parsed), nesting, source locations. Per entity: `prepareTypeHierarchy` + `provideSupertypes` for inheritance/implementation edges; where type hierarchy is unsupported (TypeScript, Rust), fall back to `executeImplementationProvider` on interface symbols (implementors → implementation edges).
- **Phase 2 — dependency edges from call hierarchy (opt-in).** Per method: `prepareCallHierarchy` + `provideOutgoingCalls`; the callee's containing entity yields a dependency edge (`A ..> B`). Proven by crabviz across every server in the matrix. Opt-in per scope, because it multiplies request count.
- **Phase 3 — typed associations.** Per file: `provideDocumentSemanticTokens` + legend; for tokens typed class/interface/enum/type inside a field/property range, `executeDefinitionProvider` resolves the target and a match against a harvested entity yields an association edge labeled with the member. `executeTypeDefinitionProvider` at the member's `selectionRange` serves as a cross-check. Hover text is display-only, never parsed for edges.

Cross-cutting rules:

- The IR carries **per-entity provenance/completeness flags** recording every degradation, so renderers badge partial data instead of silently lying.
- **Retry with backoff** on empty/undefined results until stable, to ride out server warm-up (longer backoff for jdtls/Roslyn cold starts); "still empty" is degraded, not failed.
- Harvest scope is **user-selected** (file / folder / workspace), never defaulting to whole-workspace; every command is wrapped in a **per-command timeout** so a hung server degrades one file, not the whole harvest, and cancellation is checked between files/entities in our own loop.

## Consequences

- Phase 1 alone is a genuinely useful class diagram and works on every server in the capability matrix — value ships before the hard problems are solved.
- The degradation ladder is concrete: no semantic tokens → no typed associations (call-hierarchy dependencies remain); no type hierarchy → implementation-provider fallback, else entities without hierarchy edges; no call hierarchy → structure + inheritance only; no documentSymbol → file skipped with a diagnostic.
- Phases 2 and 3 multiply request volume; sequential (or low-concurrency) processing with progress reporting is required, and large-scope harvests will be slow by construction.
- The harvest layer must probe capabilities per language server rather than assume — the fidelity matrix becomes user-facing documentation.

## See also

- [Research: LSP Harvest Capabilities](../docs/04-research-lsp-capabilities.md) — the command inventory, capability matrix, association-technique comparison, and practical constraints this strategy is built from.
- [Decision 01 — Harvest model data via VS Code provider commands](01-lsp-data-via-vscode-provider-commands.md) and [Decision 02 — Language-neutral UML IR](02-language-neutral-uml-ir.md) — the substrate and the contract the phases fill.
