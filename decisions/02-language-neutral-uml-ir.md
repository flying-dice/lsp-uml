---
status: Accepted
date: 2026-08-29
---
# Decision 02 — Language-neutral UML intermediate representation

## Context

Harvested data (decisions/01-lsp-data-via-vscode-provider-commands.md) arrives as language-server output shaped by VS Code's provider types, and we intend to support multiple renderers (decisions/03-pluggable-renderers-plantuml-first.md). If renderers consumed provider output directly, every renderer would re-implement the mapping from symbols/hierarchies to UML concepts, and language-server quirks would leak into every renderer.

## Decision

Define a language-neutral UML intermediate model (the IR) as the single contract between the harvest layer and all renderers. Renderers consume only the IR — never provider output.

The IR covers:

- **Entities**: classes, interfaces, and enums.
- **Members**: fields/properties and methods, with visibility and static/abstract modifiers where the server reports them.
- **Relationships**: inheritance (extends), implementation (implements), association (typed member references), and dependency (usage without ownership).
- **Source locations**: every entity, member, and relationship endpoint carries its originating URI and range, enabling round-tripping — click a node in a diagram, land on the code.

Fields the active language server cannot supply are optional in the IR; renderers must render a partial model without failing.

## Consequences

- Renderers stay simple and uniform: one input shape, no per-language or per-server knowledge.
- The harvest-to-IR mapping is the single place where server quirks are absorbed, tested, and fixed.
- The IR is a schema we must version and evolve deliberately; adding a concept (e.g. aggregation vs. composition, generics) touches the contract, not just one renderer.
- Source locations make navigation and future editing features possible, but tie IR instances to a workspace snapshot — the IR is a view, not a persisted document (see non-goals in docs/01-vision.md).

## See also

- [Research: LSP Harvest Capabilities](../docs/04-research-lsp-capabilities.md) — what `DocumentSymbol` can and cannot fill in the IR (no member types), and the association-extraction techniques.
- [Research: LSP Harvest Capabilities §6](../docs/04-research-lsp-capabilities.md) — the graceful-degradation ladder implying per-entity provenance/completeness flags in the IR.
