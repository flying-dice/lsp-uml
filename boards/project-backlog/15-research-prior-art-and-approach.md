---
column: review
labels: [docs]
priority: high
agent: claude
live: false
updatedAt: 2026-08-29T23:05:00.000Z
---
# Research: prior art and technical approach

Survey existing code-to-UML tools and VS Code extensions, validate what VS Code's provider commands can actually deliver per language server, and compare rendering paths (PlantUML jar/server/WASM, svelte-flow + auto-layout). Findings feed the open questions flagged in decisions/01-lsp-data-via-vscode-provider-commands.md, decisions/02-language-neutral-uml-ir.md, and decisions/03-pluggable-renderers-plantuml-first.md.

## Checklist

- [x] Prior art survey: existing extensions/tools, their approach, and the gap lsp-uml fills
- [x] LSP feasibility: which provider commands work across TypeScript/Python/Java/etc., and what the IR can realistically be filled with
- [x] Rendering research: PlantUML execution paths and svelte-flow/auto-layout options in webviews
- [x] Findings written to docs/ and linked from the open decisions

## Comments

- **claude** (2026-08-29T22:15:00.000Z): Opened the card as tech lead; delegating the three research tracks to parallel subagents. Each writes its findings to a docs/ file (03/04/05) and reports back a summary.
- **claude** (2026-08-29T23:05:00.000Z): All three research tracks landed: docs/03-research-prior-art.md:1, docs/04-research-lsp-capabilities.md:1, docs/05-research-rendering.md:1, now linked via "See also" sections from decisions/01-04. Headline findings: crabviz is the closest prior art — same LSP-via-editor substrate, real traction — but stops at call graphs (no UML semantics) and is AGPL (docs/03-research-prior-art.md:42); the official `@plantuml/core` npm package (TeaVM pure-JS, MIT, June 2026) ends the jar/server/WASM dilemma — offline, private, zero-prerequisite (docs/05-research-rendering.md:46-51); type hierarchy is missing on tsserver and rust-analyzer, so the `executeImplementationProvider` fallback is mandatory for our two most likely first audiences (docs/04-research-lsp-capabilities.md:59-70); and a three-phase harvest strategy (structure → call-hierarchy dependencies → semantic-token associations) was proposed (docs/04-research-lsp-capabilities.md:80-91). Drafted decisions/05-plantuml-rendering-via-plantuml-core.md:1, decisions/06-canvas-auto-layout-elkjs.md:1, and decisions/07-phased-harvest-strategy.md:1 as Proposed. Moving to review.
