# Vision

## What lsp-uml is

lsp-uml is a VS Code extension that turns the code you are working on into UML diagrams — class diagrams first — for any language, by asking the language server that is already running in your editor.

## Who it's for

Engineers who want to see the structure of a codebase — theirs or one they are joining — without maintaining diagrams by hand, and without installing a per-language visualization tool. If your language has a working language server in VS Code, lsp-uml works with it.

## The core insight

The language server already understands the code. It knows every class, member, supertype, implementation, reference, and definition — that is what powers go-to-definition and outline views today. lsp-uml does not parse anything; it visualizes the understanding the server already has, harvested through VS Code's built-in provider commands (decisions/01-lsp-data-via-vscode-provider-commands.md) and normalized into a language-neutral UML model (decisions/02-language-neutral-uml-ir.md).

This is what makes the extension language-agnostic with zero per-language code — and it also sets the ceiling: diagram fidelity is whatever the active server can report.

## Two-phase UX roadmap

1. **PlantUML first** (decisions/03-pluggable-renderers-plantuml-first.md). Generate PlantUML class-diagram text (and, once a rendering path is chosen, images) from the current file or selection. Fastest path to value: proven layout, copy-pasteable output for docs and PRs.
2. **Rich canvas second** (decisions/04-canvas-ui-svelte-flow-shadcn.md). An interactive node-graph webview built with svelte-flow and shadcn-svelte: pan/zoom, expand/collapse, click a node to jump to source. Same underlying model, richer exploration.

Both phases are renderers over the same intermediate model, so the canvas is an addition, not a rewrite.

## Non-goals (for now)

- **Not a UML editor that generates code.** Diagrams flow from code, not the other way; there is no model-to-code round trip.
- **No own parsers.** We never parse source text ourselves; if the language server can't report it, we don't draw it.
- **No diagram persistence format initially.** Diagrams are live views of the workspace, regenerated on demand — no `.uml` project files to save, sync, or migrate. Persistence may be revisited once the canvas exists.

## Acceptance specs

- The `features/` directory holds the Gherkin acceptance specs — user stories for diagram generation, viewing, degradation, and export that become the acceptance backbone once scaffolding is green-lit.

## As-built (0.2.0)

*Added 2026-08-30 at the v0.2.0 release. The vision above still holds; this note records only where it now reads as future tense for something that has shipped, and where the shape turned out different. See `docs/13-user-guide.md` for the end-user view.*

**Both UX phases have shipped, and they are peers, not a sequence.** The "two-phase UX roadmap" above is complete as of 0.2.0: the PlantUML renderer ships with offline image rendering (decisions/05, not the "once a rendering path is chosen" it is written as), and the interactive svelte-flow canvas ships alongside it with pan/zoom, expand/collapse, click-to-source and an *expand-related-types* gesture that grows a diagram file by file. Which renderer a diagram opens in is now a user setting, `lsp-uml.defaultRenderer`; neither is "phase 1" any more. *(Updated 2026-08-30, boards/project-backlog/28: the setting covered class diagrams only until the canvas grew a sequence view of its own — lifelines, messages, activation bars, and a click that harvests deeper where the walk stopped.)*

**"Class diagrams first" is now class *and* sequence diagrams.** Sequence diagrams are harvested from call hierarchy rather than document symbols, and are therefore built on a *separate* `CallGraph` model rather than the `UmlModel` (decisions/08). They render only as PlantUML. Component diagrams remain unbuilt (`boards/project-backlog/18`).

**One renderer was dropped rather than deferred.** A Mermaid emitter is no longer planned at all (decisions/09, Accepted) — PlantUML and the canvas are the two renderers, full stop.

**The ceiling the "core insight" predicts is now measured, not asserted.** docs/10-language-matrix.md records what six real language servers gave up against one fixture domain. It confirms the thesis in the uncomfortable direction as well as the comfortable one: TypeScript, Java and Python answer well, Rust answers structurally less than the extension can draw, and no server reports member visibility at all.

**Non-goals still hold**, with one refinement: "no diagram persistence format" is intact — diagrams are still live views — but a diagram can now be *exported* to SVG, PNG or `.puml` (`boards/project-backlog/11`). An export is a snapshot to paste into a document, not a project file the extension reads back.
