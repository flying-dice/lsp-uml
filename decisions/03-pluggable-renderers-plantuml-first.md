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

## Amendment — 2026-08-31: the port was retired, the decision held

*(boards/project-backlog/31, the wave-2 clean-code sprint. Appended, not a rewrite: what follows is what happened to this decision in practice, not a change of mind about it.)*

The `Renderer<TOptions>`/`RenderArtifact` interface described above was built (`src/render/types.ts`, `src/render/plantuml/renderer.ts`) and then never used. Both renderers shipped, exactly as this decision predicted — the PlantUML emitter first, the svelte-flow canvas second, and later a third view in three.js (decisions/16) — and **not one call site went through the port**. Every consumer imports the emitter it wants: `src/app/classDiagramCommand.ts` and `src/app/exportCommand.ts` call `emitClassDiagram`, `src/app/sequenceDiagramCommand.ts` calls `emitSequenceDiagram`, and the canvas and 3D commands post the IR itself across a typed bridge. `plantumlRenderer` had zero production importers and one test.

The reason is structural, and visible in hindsight in this decision's own wording — "text, image, **or webview**". Those are not one return type. A renderer that hands back `{ kind: 'text', content }` and a renderer that *is* a live webview panel holding user-dragged node positions have no useful common interface: the second one's "output" never leaves the webview, which is why `lsp-uml.exportDiagram` has to ask it for a picture over the bridge (docs/02, "Export is a webview round trip"). What the two do share is their **input** — the IR — and that contract is decisions/02's, not this one's. It is doing all the work this decision wanted done; the port was a second, weaker statement of it.

So: the port is deleted, and what replaces it is what was already there — **direct emitters plus per-view delivery**. `src/render/` exports `emitClassDiagram`/`emitSequenceDiagram` and nothing else; a new text renderer (card 19's Mermaid emitter) is a new function beside them, and a new interactive one is a new bundle behind a bridge of its own. `PLANTUML_MIME_TYPE` went with it: export picks its extension in `src/app/exportNaming.ts`, never from a media type.

**What still stands, unchanged:** PlantUML first, for the reasons above; renderers consume the IR and nothing else (still enforced by `eslint.config.mjs`); and the parity argument in the consequences below — which was always about one IR, not about one interface.

## See also

- [Research: Prior Art](../docs/03-research-prior-art.md) — survey confirming PlantUML-first for time-to-value ("ride, don't build, the rendering stack") and interactivity as the moat.
- [Research: Rendering Options](../docs/05-research-rendering.md) — the PlantUML execution-path comparison (jar/server/WASM/pure-JS) that resolves the sub-choice left open here; see decisions/05-plantuml-rendering-via-plantuml-core.md.
