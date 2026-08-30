---
status: Proposed
date: 2026-08-30
---
# Decision 14 — Sequence diagrams on the canvas: deterministic layout, no elk

## Context

`boards/project-backlog/28-sequence-on-canvas.md` asks for sequence diagrams on the
interactive canvas, not only in the PlantUML preview. The canvas today renders exactly one
thing: a `UmlModel`, mapped to svelte-flow nodes and edges by
`webview/canvas/src/graph.ts` and placed by elkjs in a worker
(`decisions/06-canvas-auto-layout-elkjs.md`). A sequence diagram rides `CallGraph`
(`decisions/08-sequence-call-model.md`), which is a different structure with different
invariants — an *ordered* list of messages where duplicates are meaningful — and a
different picture: columns and rows, not a graph drawing.

Three questions had to be answered before any code:

1. what computes the geometry;
2. how svelte-flow hosts a picture that is not a node-link graph;
3. what "expand a truncated call from inside the diagram"
   (`features/generate-sequence-diagram.feature`, the `@proposed` scenario) does to the
   data.

## Decision

### 1. The layout is computed in pure code. elk is not involved.

A sequence diagram's geometry is *fully determined* by the data:

- **lifeline columns** are the participants in first-use order —
  `participantsInFirstUseOrder(graph)` already produces exactly that sequence, and it is
  the same order the PlantUML emitter declares participants in
  (`src/render/plantuml/emitSequence.ts`), so the two renderers agree on reading order;
- **message rows** are `Call.order`, which the harvest walk assigned as a pre-order
  traversal with source-ordered siblings;
- **activation spans** fall out of the call nesting: a callee is activated from the row of
  the message that invoked it to the last row of its own subtree.

None of that is a layout *search*. Handing it to a layered-graph algorithm would be asking
elk to rediscover, heuristically and asynchronously, an answer we already have exactly —
and it would get it wrong, because elk optimises for short edges and few crossings, which
in a sequence diagram means reordering the lifelines and therefore lying about message
order. The one genuinely free variable is column *pitch* (how far apart the lifelines sit),
and that is a one-dimensional constraint problem — "every message must have room for its
label" — solved by a single deterministic pass in
`webview/canvas/src/sequenceLayout.ts::planColumns`, processed by increasing span so that
widening a gap for a long message can never break a shorter one.

Consequences of no elk on this path: no worker, no `laying-out` phase, no grid fallback, no
async at all. A `callGraph` message becomes a finished picture in the same tick it arrives,
which is also why the sequence view has no equivalent of the class view's "elk could not
start" caveat.

The class view is untouched. `graph.ts` and `elkClient.ts` are still the class path, and
`sequenceLayout.ts` is a sibling of `graph.ts` at the same layer: pure, DOM-free,
exhaustively unit-tested under bare vitest.

### 2. svelte-flow hosts it as tall lifeline nodes plus real edges between per-row handles.

The canvas keeps svelte-flow — pan, zoom, the viewport transform, the controls and the
minimap are all reusable, and having two different panning implementations in one webview
would be worse than any layout awkwardness.

Two candidate ways to draw the messages were considered.

**(a) An overlay SVG.** Draw the arrows ourselves into one `<svg>` laid over the flow.
Rejected: an overlay *outside* the viewport transform has to re-implement the pan/zoom
mapping and re-apply it on every frame — a second source of truth for where things are, and
the classic way to get arrows that lag the boxes by a frame. An overlay *inside* the
transform (via a portal) avoids that, but then it is inside svelte-flow's coordinate space
already and the only thing it has bought is losing svelte-flow's hit-testing and
HTML-in-the-graph label rendering, both of which the truncation affordance needs.

**(b) svelte-flow edges between invisible anchor handles — chosen.** Each participant is
one **tall** node (`LifelineNode.svelte`): a header box at the top, a dashed stem down the
middle, activation bars drawn as absolutely-positioned children, and one invisible
`<Handle>` per message row it takes part in, at that row's computed offset. Each message is
one svelte-flow **edge** (`MessageEdge.svelte`) between two of those handles, drawing a
straight horizontal path, an arrowhead, an autonumbered label and — for a truncated call —
a clickable expand affordance.

Why this stays crisp: everything is inside svelte-flow's single viewport transform, so the
arrows, the boxes and the labels scale together as one composited layer, and the paths are
SVG so they stay vector-sharp at any zoom. Edge labels go through
`EdgeLabelRenderer`/`EdgeLabel`, which is HTML inside that same transform — the same
mechanism `UmlEdge.svelte` already uses, so a message label and a relationship label are
crisp for the same reason.

The honest costs:

- **One DOM element per message and per row-handle.** Bounded by
  `CallGraphOptions.maxCalls` (300) and by how much a human will read, and no worse than
  the class view's node-plus-four-handles-per-entity.
- **Nodes must not be draggable.** A sequence diagram whose lifelines can be dragged out of
  order is a lie, so `nodesDraggable` is off on this view and no positions are persisted.
  That also means the class view's whole "keep my positions across a refresh" machinery is
  simply not needed here — the layout is a pure function of the graph, so the same graph
  always redraws identically.
- **Self-calls need a taller row.** A message whose source and target are the same lifeline
  is drawn as a loop from one handle to a second handle below it, and its row is allocated
  extra height by the layout rather than overlapping the next message.

### 3. Expansion is a merge in the IR, not a re-harvest of everything.

Clicking the affordance on a truncated call posts `expandCall { callNodeId, location }`.
The host re-walks *from that callable* through the same injected `CallGraphSource` and
folds the answer into the graph on screen with a new pure helper,
`mergeCallGraphs(base, addition)` in `src/ir/callGraph.ts`.

The merge is defined by the identity rules `decisions/08` already established:

- **`CallNodeId` is position-bearing and therefore stable** — a sub-walk rooted at
  `PaymentGateway.charge` re-derives exactly the id the first walk gave it, so the addition
  attaches to the existing node rather than creating a twin;
- **participants and nodes are appended**, first-write-wins, so lifeline column order never
  changes under the user — an expansion adds columns to the right, it never re-sorts;
- **the truncated marker is cleared** on the call whose callee was just expanded, because
  it is no longer true;
- **duplicate calls are matched as a multiset** on `from|to|callSite`, not deduplicated:
  two calls to the same callee from two places in one body are two messages, and the merge
  must not collapse them;
- **`order` is recomputed** by the same pre-order traversal the walk uses. This is the one
  place the merge deliberately does *not* just append: appending an expanded subtree at the
  bottom of the diagram would put a callee's messages below its own activation bar, which
  is not a sequence diagram. Pre-order renumbering keeps every existing message's relative
  position and inserts the new ones under their parent, which is what "the rest of the
  diagram is preserved" means for this shape of picture.

To avoid duplicating that traversal, `orderCallsFrom` moves from `src/harvest/mapCalls.ts`
into `src/ir/callGraph.ts` (message order is an IR invariant, not a harvest detail) and
`mapCalls.ts::orderCalls` delegates to it.

### 4. The bridge goes to v4.

`callGraph { graph, revision }` host → webview, alongside `model`; `expandCall
{ callNodeId, location }` webview → host. `revealLocation` is reused unchanged for
click-through from a message, a participant header or a call site — the host end already
does the right thing and a `revealCall` would be the same message wearing a second name.

`expandCall` carries an explicit `SourceLocation` rather than making the host parse a
`CallNodeId` back into a URI and a position: it is validated field by field like
`revealLocation` (it makes the host open a document and run a walk), and the id travels
with it only for bookkeeping and logging.

### 5. `lsp-uml.defaultRenderer` now covers sequence diagrams.

The setting's "sequence is PlantUML-only" limit was a statement about the canvas's
capability, and that statement stops being true with this card. `lsp-uml.generateSequenceDiagram`
is routed in the composition root exactly as the class-diagram command is, and the sequence
canvas joins the `DiagramSession` machinery under `CANVAS_SESSION_ID` with `kind:
'sequence'`, so a save re-walks from the same cursor and re-applies the user's expansions —
the exact analogue of the class path's `expandedUris`.

## Consequences

- The canvas is now a renderer of two IR structures. `App.svelte` routes on the payload
  kind; the two views share the theme, the chrome idiom and the bridge, and share no layout
  code at all — which is the point, because they are not the same kind of drawing.
- No elk on the sequence path means no `laying-out` state and no fallback grid, so one
  whole class of failure disappears from this view.
- The canvas cannot yet *export* a sequence diagram: `exportSvg.ts` serialises a
  `CanvasGraph`, and a sequence layout is not one. The webview answers `exportFailed` with
  a sentence saying so rather than writing a blank file. Deliberately out of scope here;
  the PlantUML path still exports sequence diagrams.
- A truncated call cannot say *how many* calls it is hiding — by definition the walk never
  looked. The per-message affordance therefore reads `＋ expand` with a title carrying the
  emitter's own wording ("depth limit N reached — calls made by `charge()` are not shown"),
  and the aggregate count lives in the top bar as a caveat. Claiming a number we do not
  have would be exactly the dishonesty `decisions/08` exists to prevent.

## See also

- [Decision 08 — A separate `CallGraph` for sequence diagrams](08-sequence-call-model.md) —
  the structure this draws, and the truncation/recursion markers this renders.
- [Decision 06 — Canvas auto-layout with elkjs](06-canvas-auto-layout-elkjs.md) — the class
  path's layout, and the reasoning this decision deliberately does not reuse.
- [Decision 04 — Canvas UI on svelte-flow](04-canvas-ui-svelte-flow-shadcn.md) — why
  svelte-flow is still the host.
- [docs/11-canvas-architecture.md](../docs/11-canvas-architecture.md) — as built.
