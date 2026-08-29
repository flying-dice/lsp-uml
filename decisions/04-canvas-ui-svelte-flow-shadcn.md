---
status: Proposed
date: 2026-08-29
---
# Decision 04 — Canvas UI with Svelte, svelte-flow, and shadcn-svelte

## Context

The second renderer (decisions/03-pluggable-renderers-plantuml-first.md) is a rich interactive node-graph UX — pan/zoom, selectable class nodes, relationship edges, expand/collapse, click-through to source — hosted inside a VS Code webview. Building an interactive graph editor from scratch is a project in itself; we want a proven node-graph library and a coherent component system on top of it.

## Decision

Build the canvas webview with Svelte, using:

- **svelte-flow (`@xyflow/svelte`)** for the node-graph canvas: nodes, edges, viewport, selection, and custom node rendering for UML class shapes.
- **shadcn-svelte** for the surrounding UI (toolbars, panels, dialogs, context menus), giving us owned, styleable components rather than an opaque dependency.

The canvas consumes the UML IR (decisions/02-language-neutral-uml-ir.md) delivered by the extension host.

## Consequences

- **Webview bundling**: the canvas is a separate Svelte app bundled into static assets the extension serves into the webview; the build pipeline has two targets (extension host and webview) that must stay in sync.
- **Message-passing bridge**: webviews cannot call the VS Code API directly. IR delivery, "open this source location", refresh, and settings all cross a postMessage bridge between extension host and webview, which needs a small typed protocol.
- **Theming**: the canvas must read VS Code theme variables (`--vscode-*`) and map them into shadcn-svelte's token system so diagrams match the user's light/dark/high-contrast theme instead of looking like a foreign web page.
- svelte-flow gives interactivity but not automatic graph layout; we will need a layout step (e.g. an auto-layout library) before first render — noted as design work for the canvas phase.
- Svelte is a deliberate bet over React; it keeps the webview bundle small but narrows the pool of drop-in ecosystem components.

## See also

- [Research: Rendering Options §B](../docs/05-research-rendering.md) — library status check (`@xyflow/svelte` 1.6.5 Svelte 5-native, shadcn-svelte viability in webviews) and webview constraints (CSP, theming, message passing).
- [Research: Rendering Options §B.2](../docs/05-research-rendering.md) — the auto-layout comparison answering the layout question flagged here; see decisions/06-canvas-auto-layout-elkjs.md.
