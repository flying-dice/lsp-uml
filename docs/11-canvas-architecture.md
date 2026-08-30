# Canvas Architecture

The interactive canvas is the second render target (decisions/04). This page
covers how it is built, how the two halves talk, what the CSP allows, and what
the renderer actually draws. For the diagram semantics themselves, see
`docs/07-ir-reference.md` — the canvas consumes the UML IR and nothing else.

The scaffold came from `boards/project-backlog/09-canvas-webview-scaffold.md`;
the renderer on top of it from
`boards/project-backlog/10-canvas-renderer-ir.md`. Where the two differ, the
**as-built** section at the end of this page is the current truth.

## The shape

```
                       src/canvasBridge/protocol.ts
                  (shared source: types + guards, no vscode, no DOM)
                              ▲               ▲
                              │               │
  extension host              │               │            webview
  ────────────────            │               │            ───────
  src/app/canvasCommand.ts    │               │   webview/canvas/src/bridge.ts
        │ harvests            │               │            │
        ▼                     │               │            ▼
  src/canvas/canvasPanel.ts ──┘               └──── webview/canvas/src/state.ts
        │  createWebviewPanel                              │  reduce()
        ▼                                                  ▼
  src/canvas/html.ts  ──── writes ────►  out/media/canvas/{canvas.js,canvas.css}
     (nonce + CSP shell)                   + elk-worker.js  (layout, decision 09)
                                           built by webview/canvas/build.mjs
```

Three rules hold this together, and all three are lint-enforced
(`eslint.config.mjs`):

1. `webview/**` and `src/canvasBridge/**` may not import `vscode`.
2. Neither may import from `src/harvest/**` — the canvas consumes the IR.
3. All host↔webview traffic goes through `src/canvasBridge/protocol.ts`.

## Build pipeline

`npm run build` builds both halves. `esbuild.mjs` bundles the extension host as
before and then calls `buildCanvas()` from `webview/canvas/build.mjs`, so
`--production` and `--watch` mean the same thing for both.

| Script | What it does |
| --- | --- |
| `npm run build` | extension host **and** canvas, one shot |
| `npm run watch` | both, in watch mode |
| `npm run build:canvas` / `npm run watch:canvas` | the canvas alone |
| `npm run typecheck` | `tsc --noEmit` (host) **and** `svelte-check` (canvas) |
| `npm test` | vitest over `src/**` and `webview/**` pure logic |
| `npm run storybook` | the component workbench on <http://localhost:6006> |
| `npm run build:storybook` | a static Storybook in `storybook-static/` |
| `npm run test:storybook` | every story rendered headlessly + every play function |

The canvas build is three passes producing three fixed filenames:

1. **`@tailwindcss/cli`** compiles `webview/canvas/src/app.css` →
   `out/media/canvas/canvas.css`. Tailwind v4 is CSS-first, so there is no
   `tailwind.config.js`: the `@theme`, `@source` and `@layer` directives live in
   `app.css`. svelte-flow's own stylesheet is `@import`ed there, into a layer
   declared *before* Tailwind's, so our utilities still win.
2. **esbuild + `esbuild-svelte`** bundles `webview/canvas/src/main.ts` →
   `out/media/canvas/canvas.js`, one ES module, no code splitting, no dynamic
   imports. ~292 KB minified (~270 KB of app plus elkjs's ~20 KB `elk-api.js`
   client).
3. **A copy** of `elkjs/lib/elk-worker.min.js` →
   `out/media/canvas/elk-worker.js`, ~1.5 MB. Not bundled, for the same reason
   the PlantUML engine is not: it is already a finished, self-contained browser
   script. Keeping it out of `canvas.js` is what stops every canvas open from
   paying 1.5 MB for a layout that may never run — it is fetched on the first
   layout and cached thereafter.

Assets land under `out/media/` because `.vscodeignore` ships `out/` but excludes
`node_modules/**` — the same reason the PlantUML engine lives there.

### Why esbuild rather than Vite

Decision 04 assumed Vite. We did not use it, for a version reason rather than a
philosophical one: current Vite (8.x) needs `@sveltejs/vite-plugin-svelte` 7,
whose peer range is `vite ^8`, while this repo's vitest 2 depends on `vite ^5`.
Adopting Vite meant either pinning it three majors back (5.4 +
vite-plugin-svelte 4.0.4) or upgrading vitest across the whole repo. We need
exactly one thing from a webview bundler — "compile this Svelte app into one
self-contained JS file and one CSS file" — and esbuild is already this repo's
bundler, already has the watch story, and `esbuild-svelte` peers cleanly with
everything installed. Revisit if the canvas ever wants HMR or route splitting.

### Pinned versions

| Package | Version | Why pinned exactly |
| --- | --- | --- |
| `svelte` | 5.57.0 | runes mode; `@xyflow/svelte` peers on `^5.25.0` |
| `@xyflow/svelte` | 1.6.5 | Svelte-5-native post-1.0 rewrite (decision 04) |
| `tailwindcss` / `@tailwindcss/cli` | 4.3.3 | CSS-first v4, matching shadcn-svelte |
| `esbuild-svelte` | 0.9.5 | peers `esbuild >=0.17`, `svelte <6` |
| `svelte-check` | 4.7.6 | the canvas half of `npm run typecheck` |
| `clsx` / `tailwind-merge` | 2.1.1 / 3.3.1 | the vendored shadcn `cn()` helper |
| `elkjs` | 0.12.0 | auto-layout (decision 06); EPL-2.0, exact pin |

### Dev loop

```
npm run watch          # both halves
# or, canvas only:
npm run watch:canvas
```

A webview does not hot-reload: VS Code caches `webview.html`. After a rebuild,
run **Developer: Reload Webviews** from the command palette in the Extension
Development Host (or just close and reopen the canvas). Host-side changes still
need **Developer: Reload Window**.

## Bridge protocol

`src/canvasBridge/protocol.ts` — one file, imported by both sides, `vscode`-free
so it compiles into the CommonJS host bundle, the browser bundle, and bare
vitest. Every message carries `protocolVersion` (currently `2`) and both guards
reject a mismatch.

**Host → webview** (`isCanvasInbound`)

| Message | Payload | Notes |
| --- | --- | --- |
| `model` | `{ model: UmlModel, revision: number }` | `revision` is monotonic; the webview drops anything not strictly newer |
| `theme` | `{ kind: 'light' \| 'dark' \| 'high-contrast' \| 'high-contrast-light' }` | mapped from `vscode.ColorThemeKind` |

**Webview → host** (`isCanvasOutbound`)

| Message | Payload | Handled by |
| --- | --- | --- |
| `ready` | — | the panel replies with `theme` then `model` |
| `revealLocation` | `{ location: SourceLocation }` | opens the document at the range in `ViewColumn.One` |
| `stateChanged` | `{ state: { viewport?, selectedEntityId?, collapsedEntityIds? } }` | webview-side persistence only; the host keeps no copy |
| `expandEntity` | `{ entityId }` | "Expand Related Types" — see below |

Messages are built through constructors (`modelMessage`, `readyMessage`, …) so
the version stamp cannot be forgotten at a new call site.

**Validation is asymmetric on purpose.** Webview → host is the real trust
boundary — `revealLocation` makes the host open a file and `expandEntity` makes
it re-harvest one — so it is validated field by field, down to
`line`/`character` being finite numbers. Host → webview is a shape check only:
`model` is a `UmlModel` the host just built, and deep-validating a few thousand
entities on every delivery would cost more than it could catch.

### Version history

| Version | Change |
| --- | --- |
| 1 | card 09's scaffold: `model`/`theme` in, `ready`/`revealLocation`/`stateChanged` out |
| 2 | card 10: `expandEntity` out, `collapsedEntityIds` added to the persisted state |

### `expandEntity`, and where it is handled

The webview sends nothing but an entity id. It does **not** name a file, a
scope, or a provider command — that would put harvest vocabulary in the
webview, across two boundaries at once. The chain is:

```
EntityNode.svelte  ──"＋"──► bridge.expandEntity(id)
                                 │  expandEntity message
                                 ▼
   src/canvas/canvasPanel.ts ── handlers.onExpandEntity ──► src/app/canvasCommand.ts
                                                              │  SymbolSource port
                                                              ▼  mergeModels
   webview  ◄──── model @ revision+1 ──── CanvasPanel.update
```

The panel forwards rather than acts because a delivery adapter must not
harvest; `src/extension.ts` is the only place that knows both halves, and ties
the knot. "Related types" is read as "everything in the file this type was
declared in": an entity id is already `<uri>#<qualifiedName>`, and one
document harvest resolves the neighbours in one round trip rather than chasing
endpoints individually.

### Lifecycle

`retainContextWhenHidden` is **off**. Unlike the PlantUML preview — which bakes
its source into `webview.html` and has to rewrite that HTML when a hidden panel
returns stale — the canvas HTML is a constant shell and the model only ever
arrives over the bridge. So there is exactly one delivery path: the app posts
`ready`, and the panel answers with the current theme and the current model.
First open, reveal-after-hide and reload all take it.

Viewport and selection survive a hide through `getState`/`setState`. A restore
that does not match the expected shape (an older build's blob) is discarded
rather than trusted — the canvas must still boot.

## CSP posture

`src/canvas/html.ts` writes `default-src 'none'` plus:

```
img-src    <cspSource> data:
font-src   <cspSource>
style-src  <cspSource> 'unsafe-inline'
script-src 'nonce-…'
```

- **No remote origin appears anywhere**, and there is **no `connect-src`** — the
  page cannot reach the network at all.
- `script-src` is the nonce plus `<cspSource>`, and `<cspSource>` pays for
  exactly one thing: the elk layout worker. A VS Code webview's document
  (`vscode-webview://…`) and its assets (`https://file+.vscode-resource…`) are
  different origins, and `new Worker()` refuses a cross-origin script before CSP
  is consulted — so the worker is started from a `blob:` shim that
  `importScripts()` the real `elk-worker.js`, and `importScripts` inside a
  `blob:` worker is governed by the *document's* `script-src`. See
  decisions/10-canvas-elk-worker-loading.md. Still no `'wasm-unsafe-eval'`:
  unlike the preview, nothing here is WebAssembly.
- `worker-src <cspSource> blob:` — `blob:` for the shim that actually runs,
  `<cspSource>` so a direct worker becomes legal the day VS Code stops serving
  webview assets from a foreign origin. `blob:` appears in this directive and
  nowhere else.
- **The one concession is `'unsafe-inline'` in `style-src`**, and it is
  unavoidable: svelte-flow positions every node and the viewport with inline
  `style="transform: …"` attributes, which CSP counts as inline styles. Without
  it the graph renders as a pile of nodes at 0,0. Svelte components are compiled
  with `css: 'injected'`, which also produces nonce-less `<style>` elements.
  Note this is `style-src`, not `script-src` — no script can be injected by it.
Everything `<cspSource>` admits is a file this extension built: the panel's
`localResourceRoots` is `out/media/canvas` and nothing else.

The policy is asserted, directive by directive, in `src/canvas/html.test.ts` —
including the negative assertions (no `connect-src`, no `*`, no remote origin,
no `blob:` outside `worker-src`).

## Theming

VS Code injects `--vscode-*` custom properties into every webview and rewrites
them live on theme change. `webview/canvas/src/app.css` maps them onto the
shadcn token names inside Tailwind's `@theme` block
(`--color-background: var(--vscode-editor-background, …)`) and onto svelte-flow's
own `--xy-*` variables. The result is that the whole canvas — chrome, nodes,
edges, controls — restyles with the editor with no JS and no reload, which is
what `features/canvas-interaction.feature`'s theme scenario asks for. Every
mapping carries a literal fallback. The `theme` message exists for the few
decisions CSS cannot make (svelte-flow's `colorMode`).

## As built: the renderer (card 10)

Card 09 stopped at a scaffold that boots, receives a real model, and clicks
through to source. This is what card 10 put on top of it.

### Auto-layout

`elkjs` 0.12 `layered` (decision 06), in a worker (decision 09), with
`elk.direction: UP` — IR inheritance edges run *from* the subtype *to* the
supertype, and UML draws supertypes above subtypes, so the layering has to flow
bottom-to-top for the picture to read the conventional way. The options are in
`LAYOUT_OPTIONS` (`webview/canvas/src/elkClient.ts`), including
`considerModelOrder`, without which two runs over the same model produce two
different pictures.

Everything decidable is a pure function in `graph.ts` and is unit-tested;
`elkClient.ts` only constructs the worker and awaits a promise.

- **Sizes are computed, not measured.** elk needs a box for every node before
  anything renders, and svelte-flow needs that box to match or the edges anchor
  wrongly. `estimateNodeSize()` derives it from the text that will go in
  (header height + one row per member, width from character counts, clamped
  190–340 px) and the component is pinned to exactly that size. A bad estimate
  truncates with an ellipsis; it never overlaps. Compartments are capped at 14
  rows with a "+N more" line, so a 300-member class cannot dwarf the diagram.
- **Edge routing is svelte-flow's, not elk's.** We take elk's node *placement*
  and let a `smoothstep` path connect the boxes. Consuming elk's `sections`
  would mean re-projecting bend points through svelte-flow's viewport
  transform, for a picture that orthogonal smoothstep routing over a layered
  placement already approximates. Which pair of handles an edge uses is chosen
  from the final geometry (`chooseHandles`), so a same-layer edge goes out of
  the sides instead of looping around the box.
- **Layout is async, and says so.** A `laying out…` pill and a top-bar badge
  cover the window between "the model is on screen" and "elk has answered".
- **Re-runs on every model.** A new `model` message puts the graph on the
  *previous* layout's positions immediately and then re-plans, so nothing
  flashes at the origin.
- **Expansion is incremental.** `features/canvas-interaction.feature` asks that
  "existing nodes keep their positions". They are held *exactly* where they are
  and only the newcomers go through elk, as their own small graph, translated
  into free space to the right of everything on screen. The honest trade-off:
  the combined picture is not a globally optimal layered drawing, because a
  globally optimal one would move every node — which is the thing the scenario
  forbids. Collapsing a node does **not** re-run layout: it only ever makes the
  box smaller, and the layout it sits in was computed for the larger one.
- **Fallback.** If the worker cannot start at all, the canvas falls back to card
  09's deterministic grid and the top bar says so, rather than rendering
  nothing.

### UML nodes

`EntityNode.svelte` is a proper class box: a UML stereotype (`«interface»`,
`«enumeration»`, `«struct»`, `«trait»`; a bare box *is* a class), an italic name
for interfaces, a compartment rule, and one row per member with a visibility
glyph (`+ − # ~`, and *nothing* for `unknown` — never guess `public`), a
member-kind glyph, the name, and the server's `detail` text. Static members are
underlined and abstract ones italic, per UML. Enum members are ordinary members
of kind `enumMember` and list the same way.

> **Not in the IR:** there is no entity-level `isAbstract`. `UmlMember` has one;
> `UmlEntity` does not. Abstract *classes* therefore render like concrete ones.
> Adding the flag is an IR change and needs its own decision.

Per-node collapse is in the header chevron, and the collapsed set is persisted
through `stateChanged`/`getState` as `collapsedEntityIds` — the *exceptions* are
stored, so an entity that arrives in a later model is expanded by default.

A partial entity is badged, and the badge's tooltip names each incomplete axis
in its own sentence (`partialReasons()` in `graph.ts`) rather than saying
"partial" twice.

### UML edges

| relationship | head | line |
| --- | --- | --- |
| inheritance | hollow triangle | solid |
| implementation | hollow triangle | dashed |
| association | open arrow | solid |
| dependency | open arrow | dashed |

The heads are two SVG markers defined in `components/UmlMarkers.svelte`; the
dashes come from `edgeStyle()`. Two traps live here, both found by the headless
check and both now asserted:

1. **`markerEnd` on a svelte-flow `Edge` is a bare id, not `url(#id)`** — the
   library wraps it for you. Passing the wrapped form yields
   `url('#url(#uml-triangle)')`: valid syntax, no arrowhead, no error.
2. **A marker's contents resolve CSS variables against the marker's own place in
   the DOM**, not against the path that references it. The markers `<svg>` is a
   sibling of `.svelte-flow`, so `--xy-edge-stroke` is out of scope there; the
   stroke needs a `:root`-level fallback or every arrowhead silently vanishes
   while the `<marker>` element still exists.

**Labels are on demand.** `components/UmlEdge.svelte` draws the relationship
word on hover or selection only. A thirty-type diagram has eighty edges, and
eighty always-on "implements"/"uses" labels bury the picture they annotate —
while UML already encodes the kind in the arrowhead and the line.

### External stubs

A `UmlRelationship` endpoint may point outside `model.entities`; card 09 dropped
those edges. They are now drawn: the missing endpoint becomes a **ghost node**
with a dashed border and an `«external»` stereotype, matching the PlantUML
emitter's `<<external>>` convention. Its id is still a well-formed
`<uri>#<qualifiedName>`, so it can be clicked through to its file *and* expanded
— which is how a user grows the diagram outwards, one file at a time. Only an
endpoint whose id cannot be parsed at all is still dropped, and the top bar
counts both.

### Interactions

| Gesture | Effect |
| --- | --- |
| pan / zoom | svelte-flow; viewport persisted |
| click a node header | `revealLocation` at the type's declaration |
| click a member row | `revealLocation` at *that member's* line |
| chevron | collapse/expand the members compartment; persisted |
| `＋` on a node or a ghost | `expandEntity` → host harvests + merges → new model |
| hover/select an edge | shows the relationship word |
| drag a node | svelte-flow moves it; the position becomes the layout of record |

Node components reach these through a Svelte context (`actions.ts`) rather than
through `node.data`: svelte-flow instantiates node components itself, and
keeping callbacks out of `data` is what keeps `data` the plain, serialisable
record `graph.ts` tests against. Every handler calls `stopPropagation`, or
clicking "collapse" would also fire "go to source".

### Sessions, and keeping a layout across a refresh (card 23)

The canvas is session-backed on the same terms as the preview.
`src/app/canvasTarget.ts` is the `DiagramTarget` adapter — the mirror of
`previewTarget.ts`, taking `{ kind: 'model' }` payloads and ignoring
`{ kind: 'plantuml' }` ones — and `createCanvasCommand` adopts a session with
id `CANVAS_SESSION_ID` (`'canvas'`). Sessions are keyed by *target*, so a canvas
and a preview stay live side by side and the registry fans every save out to
both. `CanvasPanel` grew the same three members the preview gained in card 08:
`setTitle`, `onDidDispose`, `isOpen`.

A refresh sends the **whole model** at revision + 1, never a delta: the host has
never been told where any node is, so it could not compute one. Keeping the
user's arrangement is therefore entirely the webview's job, in two halves:

1. **The positions on screen are the truth.** svelte-flow mutates `node.position`
   in place when the user drags, and that array — not `state.graph` — is what
   `App.svelte`'s `livePositions()` reads. They are folded into the state
   *immediately before* the reducer sees a new model (`withPositions`), and read
   again when a layout or an export is about to run.
2. **The reducer keeps what survived and drops what did not.** `prunePositions`
   narrows the map to the ids the new graph actually has, `positionGraph` draws
   them there at once, and `planLayout` then pins them and gives elk only the
   newcomers — the same `'incremental'` path an expansion already used.

One sharp edge, found by the headless check and worth not re-introducing: the
`$effect` that seeds svelte-flow's node array re-runs on **every** change to
`view`, re-seeding from `view.graph`. Assigning `view` in response to a drag —
or for a message the reducer dropped — therefore snaps the dragged node back to
where the layout left it. `App.svelte` assigns `view` only when the reducer
produced something new, and folds live positions in as part of that same
assignment.

### The export (card 11)

The canvas exports itself as SVG or PNG through the bridge's `requestExport` /
`exportResult` pair (protocol v3). It has to be a round trip: the node
positions the user dragged live in the webview and were never sent to the host.

`webview/canvas/src/exportSvg.ts` **re-draws** the diagram from the graph data
rather than capturing the DOM. svelte-flow's nodes are HTML, so a
`<foreignObject>` capture would need every computed style inlined and would
still render as a blank rectangle in Inkscape, librsvg and most documentation
pipelines. Re-drawing from `EntityNodeData` — which is already fully computed,
never measured — makes the export a pure function, unit-testable, and portable
to anything that reads plain SVG. The cost, journalled honestly on card 11: it
is a second implementation of how a UML box looks, and it will drift from
`EntityNode.svelte` if someone restyles the node and forgets it. PNG rasterises
that same SVG (`exportRaster.ts`), so the two formats cannot disagree.

Colours are resolved to literals — an exported file has no `--vscode-*`
variables — by reading the live `@theme` tokens and falling back to a built-in
light/dark pair (`resolvePalette`). The completeness caveats are drawn into the
file as a footer block plus a per-node `partial` badge, because the canvas's own
caveat display is chrome and chrome does not get exported.

### Still open

- **Entity-level `isAbstract`** in the IR (see above).
- **Removing a node from the canvas** — `features/canvas-interaction.feature`'s
  last scenario, still `@proposed`.
- **"Copy PlantUML Source" from the canvas.**
  `features/render-targets.feature`'s last `@phase2` scenario. *Saving* `.puml`
  from the canvas works (card 11 emits it from the model on screen); the
  clipboard gesture has no button on the canvas top bar yet.
- **Switching render target without re-harvesting.** `lsp-uml.openInCanvas`
  still runs its own harvest rather than reusing the preview's model, so that
  scenario stays `@phase2`.
- **No sequence renderer.** The canvas draws entity boxes and relationship edges
  from a `UmlModel`; a `CallGraph` is neither
  (`decisions/08-sequence-call-model.md`). `lsp-uml.defaultRenderer` therefore
  steers class diagrams only, and `lsp-uml.generateSequenceDiagram` is always
  PlantUML.

## Testing

The split, and why it is where it is: the extension host can see that a webview
tab exists but not what is inside it, so a test-electron suite can only prove
the wiring. Everything the renderer actually *draws* is asserted where it can be
asserted properly.

| Layer | Covered by |
| --- | --- |
| protocol guards, both directions | `src/canvasBridge/protocol.test.ts` (vitest) |
| CSP + document shell, including `worker-src` | `src/canvas/html.test.ts` (vitest) |
| webview bridge and persistence | `webview/canvas/src/bridge.test.ts` (vitest) |
| IR → nodes/edges, ghost nodes, sizing, layout planning | `webview/canvas/src/graph.test.ts` (vitest) |
| layout phase, collapse, position pinning, position survival across a refresh | `webview/canvas/src/state.test.ts` (vitest) |
| the exported SVG — boxes, members, arrowheads, caveats, palette | `webview/canvas/src/exportSvg.test.ts` (vitest) |
| the target adapter and a canvas-backed session | `src/app/diagramSession.test.ts` (vitest) |
| command wiring, panel opens, assets ship | `src/test/integration/canvas.test.ts` (test-electron) |
| elk worker ships, host-side expand + merge | `src/test/integration/canvasRender.test.ts` (test-electron, `canvasrender` prefix) |
| refresh-on-save, pin, `lsp-uml.defaultRenderer` | `src/test/integration/canvasSession.test.ts` (test-electron, `canvassession` prefix) |
| every component's rendered states, the four node/edge interactions, both themes | Storybook stories + play functions, `npm run test:storybook` (below) |
| elk in a real worker, the export round trip, a dragged node surviving a refresh | a headless-Chromium harness (below) |

**The headless harness is a scratch tool, not a committed suite.** It serves the
real `out/media/canvas/*` over HTTP behind the real CSP from
`src/canvas/html.ts`, stubs `acquireVsCodeApi`, posts a corpus-shaped
`UmlModel`, and drives the resulting DOM. Since card 27 most of what it used to
be built for is a committed Storybook suite instead; what is left to it is the
three things a story cannot see, because a story has no worker, no host and no
bridge: **elk running for real**, **the export round trip**, and **a dragged
node surviving a refresh**. Build one when touching those.

Svelte components used to be untested on the argument that every behaviour worth
asserting had been pushed out of them into `bridge.ts`, `state.ts` and
`graph.ts`. That was true of the *logic* and is still how the code is
organised — but it left the components' own mapping tables (stereotype per kind,
glyph per visibility, which handler stops propagation, which theme token a box
paints from) covered by nothing but `svelte-check`. Storybook closes that gap.

## Storybook

`npm run storybook` opens a workbench on the canvas components;
`npm run test:storybook` renders every story headlessly and runs every play
function. Both are Storybook 10 on the vite 5 that vitest already put in the
tree — see `decisions/13-canvas-storybook-toolchain.md` for why that resolves
when card 09's Vite attempt did not, and why the shipped bundle is still
esbuild.

### Layout

```
.storybook/main.ts            framework, story glob, viteFinal (svelte + tailwind)
.storybook/preview.ts         imports the real app.css; the theme decorator
.storybook/vscode-theme.css   the --vscode-* sets VS Code would inject
scripts/testStorybook.mjs     build → serve storybook-static → test-storybook
webview/canvas/src/stories/
  fixtures.ts                 the library-lending UmlModel, and its positions
  CanvasStory.svelte          the harness: App.svelte minus the bridge
  testing.ts                  DOM query helpers shared by the play functions
  *.stories.ts                one file per component
```

### Authoring

- **Stories live beside the components**, under `webview/canvas/src/stories/`.
  That is deliberate: `webview/canvas/tsconfig.json` includes them, so
  `npm run typecheck` type-checks every story, and `eslint.config.mjs`'s
  boundary rules apply to them as `webview/**/*.ts`.
- **Render through `CanvasStory.svelte`, not the component directly.**
  `EntityNode` and `GhostNode` mount svelte-flow `<Handle>`s, which read the
  flow store out of context; on their own they throw before an assertion runs.
  The harness renders them as node types inside a real `<SvelteFlow>` with the
  same `nodeTypes`/`edgeTypes` map `App.svelte` uses, so a story cannot pass
  while the app's wiring is broken. `TopBar` takes plain props and is used
  directly.
- **The four canvas actions arrive as callback props** (`onReveal`, `onSelect`,
  `onToggleCollapsed`, `onExpandEntity`), spied with `fn()` from
  `storybook/test`. The components themselves are unchanged — they still read
  `actions.ts`'s context — and the harness is what publishes that context. No
  component was refactored for testability.
- **The harness takes a `UmlModel`, not a `CanvasGraph`**, and rebuilds through
  `buildGraph` when the collapsed set changes, exactly as `App.svelte` does. A
  harness handed a finished graph could only show the two end states of a
  collapse; this one reproduces the transition, so a play function can click the
  chevron and assert the compartment really went away.
- **Fixtures are the corpus.** `fixtures.ts` builds the same library-lending
  domain `corpus/` mirrors in six languages (docs/06-test-corpus.md), so a story
  previews what the extension really produces. Positions are a hand-authored
  layered arrangement (`LENDING_POSITIONS`) rather than a real elk run: elk
  needs a worker and would make the pictures non-deterministic.
- **Both themes.** VS Code injects `--vscode-*` into a webview and `app.css`
  maps them onto the shadcn tokens; outside a webview none of them exist and
  every token falls through to its *dark* literal fallback, so an un-themed
  Storybook silently only ever shows half the picture.
  `.storybook/vscode-theme.css` supplies both sets — on `:root`, because
  `@theme` declares the tokens there and a `var()` resolves where it is
  declared, so putting the variables on a wrapper element would change nothing.
  Pick one per story with `parameters: { vscodeTheme: 'light' }`, or browse with
  the toolbar.
- **Assert the caveat tooltip through `title`, not `textContent`.** The top bar
  paints only the first caveat; the rest live in the badge's `title`. The
  `caveats()` helper in `testing.ts` reads them.
- **Wrap edge assertions in `waitFor`.** svelte-flow draws an edge only once
  both endpoint nodes have been measured, so the paths arrive a frame after the
  boxes.

### How CI validates it

`npm run test:storybook` runs `scripts/testStorybook.mjs`: `storybook build`,
then a twenty-line node static server over `storybook-static/`, then
`@storybook/test-runner` against it in Playwright's Chromium. Every story gets a
smoke test (does it render without throwing?) and every story with a `play`
gets that function run for real.

`.gitlab-ci.yml`'s `integration:storybook` job is that command on the plain node
image, sharing `integration:render`'s lockfile-keyed Playwright cache. It needs
no artifact from the build stage — Storybook builds itself.

The runner is `@storybook/test-runner` rather than `@storybook/addon-vitest`
because the addon peers `vitest ^3 || ^4` and this repo is on vitest 2; the
test-runner peers only on `storybook` and brings its own jest and playwright, so
it validates the stories without touching the unit-test toolchain
(decisions/13).

Lint and typecheck coverage of `webview/`, and why they differ:

- **`npm run lint`** covers `webview/**/*.ts` (that is where the boundary rules
  bite) and **ignores `**/*.svelte`** — linting components needs
  `eslint-plugin-svelte` + `svelte-eslint-parser`, for rules the boundary checks
  already enforce on every `.ts` module a component can import. `**/*.mjs` is
  ignored, as `esbuild.mjs` already was.
- **`npm run typecheck`** runs `tsc --noEmit` against the root `tsconfig.json`
  (which does *not* include `webview/**` — the webview is a browser ESM target
  and the host is CommonJS-on-Node; one config cannot honestly be both) and then
  `svelte-check` against `webview/canvas/tsconfig.json`, which *does* read
  `.svelte` files, in strict mode, at `--threshold error`.
