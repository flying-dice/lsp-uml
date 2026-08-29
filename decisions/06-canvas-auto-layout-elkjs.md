---
status: Proposed
date: 2026-08-29
---
# Decision 06 — Canvas auto-layout with elkjs

## Context

Decision 04 chose svelte-flow for the interactive canvas but noted that svelte-flow provides interactivity, not automatic graph layout — a layout step is needed before first render. The rendering research (docs/05-research-rendering.md §B) surveyed the candidates: `dagre` is archived/unmaintained (a dead end for a new project), `d3-hierarchy` handles strictly trees and cannot represent the multi-parent, cyclic-association graphs UML class models produce, and `elkjs` 0.12.0 (KIELER group, active, 2026-07) implements the full ELK layout suite in JS with a recommended web-worker mode.

## Decision

Use **elkjs** (0.12.x) with the **`layered`** (Sugiyama-style) algorithm, executed in a **web worker** inside the canvas webview, as the auto-layout engine for the svelte-flow canvas. Layered layout is purpose-built for directed hierarchy graphs — exactly the shape of UML class diagrams — with configurable ports and edge routing.

The **EPL-2.0** license (chosen over elkjs's GPL-3.0+ alternative) is acceptable: EPL-2.0 is weak copyleft, so depending on unmodified elkjs from an MIT extension is fine; we ship its license notice.

## Consequences

- Handles inheritance lattices, multi-parent hierarchies, and cyclic association graphs that tree-only layouts cannot represent at all; the Svelte Flow layouting guide reaches the same recommendation.
- The ~1.6 MB `elk-worker.min.js` is a local webview asset — a load-once size cost, not a network one — and worker execution keeps ~500-node layouts off the UI thread.
- Worker spawning must satisfy the webview CSP: same-origin blob/data URL or an `asWebviewUri` URL allowed via `worker-src`.
- Taking an EPL-2.0 dependency means tracking its notice in our distribution; no viral effect on the MIT extension.
- Rejected: `dagre` (archived — the wrong bet for a new project) and `d3-hierarchy` (trees only).

## See also

- [Research: Rendering Options §B](../docs/05-research-rendering.md) — library status table, layout comparison, and webview constraints behind this choice.
- [Decision 04 — Canvas UI with Svelte, svelte-flow, and shadcn-svelte](04-canvas-ui-svelte-flow-shadcn.md) — the canvas this layout engine serves.
