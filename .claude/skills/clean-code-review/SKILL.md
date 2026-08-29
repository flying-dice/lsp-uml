---
name: clean-code-review
description: Multi-agent clean code audit for lsp-uml — each principle gets its own agent
---

## Planning-phase note

Until the product owner green-lights scaffolding (boards/project-backlog/03), most diffs here are markdown — cards, decisions, docs. Audit those inline for the same sins (duplication across docs, misleading names, dead sections). The full agent split below applies once `src/` and `webview/` exist.

## Proportionality gate

Check diff size first:
- **> 50 lines changed OR > 3 files touched** → full sub-agent audit below.
- **Otherwise** → self-scan inline. One pass, same principles, no sub-agents. Tag violations you find.

## Agents (full audit only)

Launch parallel sub-agents, each scanning files touched by the current change + immediate surroundings.

1. **SRP** — functions doing two jobs, modules with multiple reasons to change, mixed I/O and logic: harvest code that both calls provider commands AND shapes the UML IR, renderers that re-derive relationships instead of consuming the IR, Svelte components that both render nodes and talk to the extension host, an `extension.ts` that grows business logic instead of just wiring.
2. **DRY** — copy-pasted blocks, duplicated constants (SymbolKind→IR-kind tables, visibility/modifier vocabularies, message-type strings on both sides of the webview bridge), near-identical functions or components, repeated conditionals.
3. **Naming** — unclear/misleading names, generic names (manager/handler/processor/util/helper/service), no intent revealed. Concepts left stringly-typed where the IR has a type for them (`Visibility`, `RelationshipKind`, node/edge IDs).
4. **Coupling** — the architectural boundaries, hard: renderers importing anything from `src/harvest/` or touching raw LSP/`vscode` symbol types instead of the IR; provider commands (`executeDocumentSymbolProvider`, type/call hierarchy, references) executed anywhere outside `src/harvest/`; webview code importing `vscode` or reaching the host outside the typed message bridge; concrete deps constructed inline instead of injected ports; `vscode` types leaking into `src/ir/`.
5. **Dead code** — unused files/types/functions, unreachable branches, commented-out code, stale imports, unused exports, unreferenced webview assets, unused package dependencies, contribution points in `package.json` nothing implements.
6. **KISS** — unnecessary complexity, over-engineered abstractions, premature generalisation (a renderer plugin registry for two renderers, IR fields no renderer reads). 5-whys each finding. Can't justify it → violation.

## Each agent

- Reports: file, line range, description, severity (0–1).
- Ignores: test boilerplate, framework-mandated patterns (VS Code activation/`contributes` boilerplate, generated bundler config, shadcn-svelte scaffolding), pre-existing issues outside the diff.

## Consolidation

For each violation scoring **> 0.5**:

```
// TODO: clean-code - <0-1 score> - <SRP|DRY|NAMING|COUPLING|DEAD|KISS>: <description>
```

Add at the violation site. Violations you introduced this session scoring > 0.5 → fix immediately.
