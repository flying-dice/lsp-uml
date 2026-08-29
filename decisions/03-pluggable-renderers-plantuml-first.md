---
status: Proposed
date: 2026-08-29
---
# Decision 03 — Pluggable renderers, PlantUML first

## Context

We plan two very different diagram experiences: a text/image PlantUML output early, and a rich interactive canvas later (decisions/04-canvas-ui-svelte-flow-shadcn.md). Both consume the same IR (decisions/02-language-neutral-uml-ir.md). We need an architecture that lets the second renderer arrive without rework, and a first renderer that ships value fast.

## Decision

Renderers implement a small pluggable interface: they accept an IR instance and produce a viewable result (text, image, or webview). The extension core knows only this interface.

PlantUML ships first:

- Fastest path to value — the IR-to-PlantUML mapping is a straightforward text emission, and PlantUML's class-diagram syntax covers all IR concepts.
- Battle-tested automatic layout; we ship useful diagrams without solving graph layout ourselves.
- Output is copy-pasteable text, valuable on its own (docs, PRs, wikis) even before image rendering.

The rich interactive canvas is the second renderer, behind the same interface.

## Consequences

- The renderer interface is a commitment: renderer-specific needs (e.g. canvas interactivity callbacks) must be expressed without breaking the common contract.
- PlantUML text is immediately useful, but rendering it to an image requires a rendering path: a local PlantUML jar (needs Java), a PlantUML server (network/privacy implications), or a WASM build (bundle size, maturity). **This sub-choice is deliberately left open and flagged as a follow-up decision record.** Until it is made, the PlantUML renderer's guaranteed output is text.
- Two renderers over one IR keeps feature parity honest: anything the canvas can show, PlantUML can at least approximate, and gaps show up as IR gaps rather than renderer divergence.

## See also

- [Research: Prior Art](../docs/03-research-prior-art.md) — survey confirming PlantUML-first for time-to-value ("ride, don't build, the rendering stack") and interactivity as the moat.
- [Research: Rendering Options](../docs/05-research-rendering.md) — the PlantUML execution-path comparison (jar/server/WASM/pure-JS) that resolves the sub-choice left open here; see decisions/05-plantuml-rendering-via-plantuml-core.md.
