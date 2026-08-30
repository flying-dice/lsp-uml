# Architecture

lsp-uml is a strictly layered pipeline: harvest what the active language server knows, normalize it into a language-neutral UML model, and hand that model to interchangeable renderers. Data flows one way; each layer depends only on the one before it.

```mermaid
flowchart TD
    A[VS Code extension host] --> B[LSP harvest layer\nprovider commands]
    B --> C[UML IR\nlanguage-neutral model]
    C --> D[PlantUML renderer\ntext / image]
    C --> E[svelte-flow canvas\nwebview renderer]
```

## VS Code extension host

The extension host is the entry point and orchestrator. It contributes the commands users invoke ("Generate diagram for this file"), owns configuration, and wires the pipeline: trigger a harvest, build the IR, pass it to the selected renderer, and surface the result (a text document, an image view, or a webview panel). It contains no UML logic of its own.

## LSP harvest layer

The harvest layer gathers raw structural data by executing VS Code's built-in provider commands against workspace documents — document symbols for entities and members, type hierarchy for inheritance and implementation, call hierarchy, references, and definitions for dependency and association evidence. It never speaks the LSP wire protocol and never bundles language servers; whatever server is active answers (decisions/01-lsp-data-via-vscode-provider-commands.md).

Because server capabilities vary, this layer probes what the active server supports and degrades gracefully — missing hierarchy support yields a sparser harvest, not a failure. It is also the timeout and error boundary around servers we don't control.

## UML IR

The intermediate representation is the language-neutral UML model and the single contract between harvesting and rendering (decisions/02-language-neutral-uml-ir.md). It models entities (classes, interfaces, enums), their members, and relationships (inheritance, implementation, association, dependency), with every element carrying its source location for round-tripping back to code.

All language-server quirks are absorbed in the harvest-to-IR mapping, so renderers see one uniform, possibly partial, model. The IR is an in-memory view of the workspace, not a persisted format.

## Renderer plugins

Renderers implement a small common interface — IR in, viewable result out — so new renderers slot in without touching the layers above (decisions/03-pluggable-renderers-plantuml-first.md).

- **PlantUML renderer** (ships first): emits PlantUML class-diagram text from the IR, leaning on PlantUML's battle-tested automatic layout. Image rendering awaits a follow-up decision on the rendering path (local jar vs. server vs. WASM); text output is the baseline.
- **svelte-flow canvas** (ships second): an interactive webview built with Svelte, svelte-flow, and shadcn-svelte (decisions/04-canvas-ui-svelte-flow-shadcn.md). It receives the IR over a typed postMessage bridge from the extension host, renders UML nodes and edges with pan/zoom and selection, maps VS Code theme tokens for native look, and uses IR source locations to jump from node to code.

## As-built (0.1.0)

*Added 2026-08-30 at the v0.1.0 release. The sections above describe the target architecture and still hold; this section records where the shipped code differs from them, so neither has to be rewritten to stay true.*

**The pipeline, module by module.** `src/extension.ts` is the composition root and the only file that constructs adapters: it builds `VscodeSymbolSource` behind the `SymbolSource` port (`src/ir/ports.ts`; `src/harvest/ports.ts` is a deprecated re-export kept while importers migrate), the PlantUML preview panel (`src/preview/`), and an `LSP UML` output channel, then injects all three into the one use case in `src/app/classDiagramCommand.ts` and registers `lsp-uml.generateClassDiagram` against it. The use case owns the sequence — resolve target → harvest → `emitClassDiagram` → `preview.show` — and nothing else. `src/app/` is a *driving* adapter and may touch `vscode` for UX (progress, active editor, `fs.stat`); it may not touch provider commands, which remain harvest's alone (eslint rule 3).

**Harvest is phase 1 only, and not by type hierarchy.** decisions/07 phase 1 (structure plus inheritance/implementation) is implemented; phases 2 and 3 are not. The "type hierarchy for inheritance and implementation" above is aspirational for TypeScript: tsserver implements no type-hierarchy provider (proved in `src/test/integration/lspProbe.test.ts`), so edges come from `executeImplementationProvider` aimed at a supertype, with the direction reversed. The consequence is structural, not incidental: an edge exists only when the *supertype* is inside the harvest scope, and every entity from this pass is therefore marked `inheritance: 'partial'`, never `'full'`.

**The layer does not "probe" capabilities.** It attempts, and degrades. A missing provider, a timeout, or a cold server yields a smaller model plus a human-readable line in `meta.notes` — never a rejected promise (`src/ir/ports.ts`). There is no capability API to probe with (vscode#169566), so a cold-start retry ladder plus honest notes is the substitute.

**Image rendering is settled.** The "awaits a follow-up decision" caveat under the PlantUML renderer is closed by decisions/05: `@plantuml/core` runs *inside the preview webview*, offline, under a strict CSP, with the engine assets copied to `out/media/plantuml/` by `esbuild.mjs`. The renderer in `src/render/` stays a pure IR→text function with no `vscode` import; the webview panel that renders that text lives in `src/preview/`, which is a delivery mechanism rather than a renderer — hence its own directory.

**Partial data is a first-class output.** `emitClassDiagram` renders `model.meta.notes` and the worst completeness level per axis into a `PARTIAL_DATA` note inside the diagram, and relationship endpoints outside the harvest scope become `<<external>>` stubs rather than being dropped. The command adds two further surfaces: the `LSP UML` output channel (every run, full text) and a warning notification reserved for the empty-model case.

**Not yet real.** *(Superseded in part: `webview/` — the svelte-flow canvas — shipped with cards 09/10/23, and export shipped with card 11. A diagram-type picker is still absent.)* Entry points are those in `contributes.menus` — palette, editor context, explorer context on a file or folder, and the diagram tab's own title bar.

**Live update is session-shaped, not delta-shaped** *(added 2026-08-30, boards/project-backlog/08)*. An open PlantUML diagram tracks the code through a **diagram session** (`src/app/diagramSession.ts`): it remembers which files the diagram was harvested from, how to run the *same* harvest and the *same* emit again, and whether what is on screen still matches the code. A save to a contributing file debounces (500 ms) into one re-harvest, serialised so a session never has two harvests in flight; the result goes into the open panel through `PlantumlPreview.update`, not a reload. What the card originally imagined — diffing the IR by stable id and pushing a *delta* — is deliberately not built: a whole-scope re-harvest of a file or folder is already the dominant cost, and the preview renders text, so there is nothing a delta would save. Stable ids still matter for the canvas, where positions are keyed by them.

The module is `vscode`-free on purpose; `src/app/liveUpdate.ts` is the only part that listens to the workspace (save/change events, `lsp-uml.refreshOnSave`, the status-bar indicator, and the `lsp-uml.refreshDiagram` / `lsp-uml.togglePinDiagram` handlers). A session drives a `DiagramTarget` — `update(payload)` / `setTitle` / `onDispose` / `isOpen` — implemented twice: `src/app/previewTarget.ts` for PlantUML text and `src/app/canvasTarget.ts` for the canvas's `UmlModel`. Sessions are keyed by *target* (`PREVIEW_SESSION_ID`, `CANVAS_SESSION_ID`), so a preview and a canvas stay live at once and one save reaches both.

**Two render targets, one setting** *(added 2026-08-30, boards/project-backlog/23)*. `lsp-uml.defaultRenderer` (`plantuml` | `canvas`) decides which use case `lsp-uml.generateClassDiagram` runs. It is honoured in the **composition root**, not inside either use case: choosing which use case a gesture runs is what a composition root is for, and it keeps the two commands ignorant of each other. `lsp-uml.openInCanvas` ignores the setting — the user named the target. It steered *class* diagrams only until card 28 gave the canvas a sequence view of its own (decisions/14); `lsp-uml.generateSequenceDiagram` is now routed the same way, in the same place, for the same reason.

**Export is a webview round trip** *(added 2026-08-30, boards/project-backlog/11)*. Neither renderer's *image* lives in the extension host. The PlantUML SVG is produced by `@plantuml/core` inside the preview webview (decisions/05); the canvas is svelte-flow HTML whose node positions the user has dragged and which the host was never told about. So `lsp-uml.exportDiagram` **asks**: both bridges carry a `requestExport` → `exportResult` / `exportFailed` pair correlated by a `requestId` (`src/webviewRpc/pendingRequests.ts` holds the waiting, the timeout and the panel-closed path for both). SVG comes back as markup, PNG as base64 — host↔webview messaging is a JSON channel. `.puml` is the exception: the host has that text already, so **Save PlantUML Source** needs no webview at all.

The canvas serialises itself rather than screenshotting itself: `webview/canvas/src/exportSvg.ts` re-draws the compartment boxes from the same computed `EntityNodeData` the live node renders, because a `<foreignObject>` capture of HTML nodes only renders in a browser that has the page's stylesheet. The honest cost is a second implementation of how a UML box looks, which can drift from `EntityNode.svelte`.

The file-choosing step is injected (`ResolveSavePath`, default `showSaveDialog`) because a modal cannot be answered from a test; `showSaveDialog` also supplies the overwrite confirmation features/export.feature asks for, natively, so nothing re-implements it.

**There are two models, not one** *(added 2026-08-30, boards/project-backlog/17)*. The "UML IR" section above calls the `UmlModel` "the single contract between harvesting and rendering", and that is now true only of *class* diagrams. A sequence diagram is harvested from **call hierarchy** rather than document symbols, and what comes back is a directed walk over call sites — participants, ordered messages, depth and recursion markers — which is not entities-and-relationships in any honest sense. Rather than widen `UmlModel` until it means nothing, decisions/08 gives sequence diagrams their own `CallGraph` IR (`src/ir/callGraph.ts`), harvested by `src/harvest/vscodeCallGraphSource.ts` behind its own `CallGraphSource` port and emitted by `src/render/plantuml/emitSequence.ts`. The layering rule is unchanged and applies to both: harvest → an IR → a renderer that never sees raw LSP data.

The consequence at the delivery edge is that there are two lanes, not one: the flowchart at the top of this page describes the class-diagram path, and the sequence path is a parallel `harvest → CallGraph → renderer` lane. *(Updated 2026-08-30, boards/project-backlog/28: that lane now has both renderers. The canvas draws a `CallGraph` as lifelines, messages and activation bars — decisions/14 — with the layout computed in pure code rather than by elk, because a sequence diagram's geometry is determined by its data and is not a graph-layout problem. `lsp-uml.defaultRenderer` therefore applies to sequence diagrams too. What the canvas still cannot do with one is **export** it: `exportSvg.ts` serialises a `CanvasGraph` and a sequence layout is not one.)*

**The zero-parser ceiling is now measured** *(added 2026-08-30, boards/project-backlog/12 and 13)*. What "degrades gracefully" costs in practice is no longer a claim: docs/10-language-matrix.md records what six real language servers answered against one fixture domain, and docs/12-ci.md describes the per-language container images that keep those rows honest (decisions/11). Two findings feed back into this page's design rather than sitting in a test report — a server can report *symbols* long before it can report *hierarchy* (the jdtls Hybrid trap, `boards/project-backlog/21`), which means the harvest layer's cold-start ladder is measuring the wrong readiness signal; and a server can answer the implementation provider *bidirectionally* (gopls, `boards/project-backlog/24`), which means the mapping layer's edge set is not yet deduplicated by relationship identity.
