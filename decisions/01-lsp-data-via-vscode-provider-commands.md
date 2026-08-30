---
status: Accepted
date: 2026-08-29
---
# Decision 01 — Harvest model data via VS Code provider commands

## Context

lsp-uml must produce UML diagrams for whatever language the user is working in, without shipping per-language logic. Writing our own parsers or bundling language servers per language does not scale and duplicates work the user's toolchain already does. Talking the LSP wire protocol directly is also unattractive: the active language server is owned by another extension, and VS Code does not expose its raw connection.

VS Code already multiplexes every registered language provider behind built-in commands: `vscode.executeDocumentSymbolProvider`, `vscode.prepareTypeHierarchy` / the type-hierarchy supertypes and subtypes commands, `vscode.prepareCallHierarchy`, `vscode.executeReferenceProvider`, and `vscode.executeDefinitionProvider`. Whatever language server (or non-LSP provider) is active for a document, these commands return its answers in normalized `vscode.*` types.

## Decision

Harvest all model data through VS Code's built-in provider commands, executed against documents in the user's workspace. Do not speak the LSP wire protocol directly, and do not bundle or spawn our own language servers.

Concretely:

- Document symbols (`vscode.executeDocumentSymbolProvider`) supply classes, interfaces, enums, and their members.
- Type hierarchy commands (`vscode.prepareTypeHierarchy` plus the supertypes/subtypes commands) supply inheritance and implementation edges.
- Call hierarchy (`vscode.prepareCallHierarchy` and its resolve commands), references (`vscode.executeReferenceProvider`), and definitions (`vscode.executeDefinitionProvider`) supply dependency and association evidence.

## Consequences

- The extension is language-agnostic by construction: any language with a working language server in the user's VS Code works, with zero per-language code from us.
- Capabilities vary by language server. Some servers do not implement type hierarchy or call hierarchy; some return shallow symbol trees. The harvest layer must probe capabilities per request and degrade gracefully — a diagram built from symbols alone is still valid, just sparser.
- We have no control over server quality, correctness, or latency. Diagram fidelity is bounded by what the active server reports, and we must not crash or hang on slow or partial responses.
- We inherit VS Code's normalized types rather than raw LSP payloads, which simplifies the harvest layer but means we only get what the command surface exposes.

## See also

- [Research: LSP Harvest Capabilities](../docs/04-research-lsp-capabilities.md) — verified command inventory, per-server capability matrix, and practical constraints (warm-up, cancellation, workspace-wide harvesting).
- [Research: LSP Harvest Capabilities §6](../docs/04-research-lsp-capabilities.md) — the recommended phased harvest strategy, drafted as decisions/07-phased-harvest-strategy.md.
