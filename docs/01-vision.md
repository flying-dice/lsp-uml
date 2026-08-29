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
