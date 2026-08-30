# 3D System View (experimental)

**LSP UML: 3D View (experimental)** draws the types in a file or folder as
spheres in space, the relationships between them as lines, and the calls between
them as animated pulses.

It is **experimental**: it is not a peer of the PlantUML preview and the
interactive canvas, `lsp-uml.defaultRenderer` does not steer it, it has no
export, and it does not live-update. Scope, layout and the honesty framing are
`decisions/16-3d-system-view.md`; the card is
`boards/project-backlog/30-threejs-3d-system-view.md`.

## What the picture means

| You see | It is |
| --- | --- |
| a **sphere** | one harvested type |
| its **size** | how many members that type has (area-proportional, so a 40-member class is not forty times the volume of a 1-member one) |
| its **colour** | the entity kind — class, struct, interface, trait, enum, or "the server did not say" |
| a **wireframe** sphere | a type whose harvest was incomplete on some axis, or an `«external»` type that was referenced but never harvested |
| a **solid line** | inheritance or association |
| a **faint line** | implementation or dependency |
| a **curve with moving dots** | one or more static call sites from a method of the sphere at one end into a method of the sphere at the other. The dots move **from caller to callee** |
| **more dots, moving slightly faster** | more distinct call sites on that edge — saturating, so past about sixteen every edge looks alike |

The legend on screen says the same thing, and reads its colours from the same
palette the spheres do, so the two cannot drift apart.

## What the pulses are **not**

> **Static call sites, not observed execution.** Pulses show how many places in
> the source call across an edge, and in which direction — they are not runtime
> traffic.

This sentence is on screen the whole time you have the view open, in its own
panel, with no way to dismiss it. That is deliberate, and it is the single most
important thing on this page.

A moving particle on a link is the standard idiom of every APM dashboard in
existence, where it means *requests are flowing through here right now*. This
extension has never run your program. It asked the language server's
call-hierarchy provider which lines of source call which other lines, exactly as
the sequence diagram does (`features/generate-sequence-diagram.feature`,
`decisions/08-sequence-call-model.md`), and the animation encodes **direction and
fan-out of that static structure**.

Concretely, an edge's weight is a count of *lines of code*, not of invocations.
A call inside a loop counts once. A call on a branch that never executes counts
the same as one on the hot path. A call made through an interface reference is
attributed to whatever the server resolved statically, which may not be the type
that runs.

The disclosure is carried on the **data**: the scene model has a
`meta.staticCallDisclosure` field, and the bridge's guard rejects a scene that
arrives without it. A future contributor cannot ship a version of this view that
draws pulses without saying what they are.

*(Updated 2026-08-31, boards/project-backlog/31.)* The panel is painted **from
that field**, by `paintDisclosure` in `webview/three/src/chrome.ts`. It used to
be interpolated into the host shell from the `STATIC_CALL_DISCLOSURE` constant,
which quietly defeated the mechanism: the caveat appeared whether or not the
scene carried one, so the guard could never actually bite. The shell now writes
the panel empty and the scene fills it.

## Layout

A seeded force-directed layout, run to a fixed 300 iterations and rescaled into
a bounded ball.

**The same model always produces the same picture.** Initial positions come from
a small seeded PRNG whose seed is a hash of the entity ids; `Math.random` is
never called, no clock is read, and every loop is a fixed-length scan in array
order. Reopen the view on unchanged code and you are looking at the arrangement
you learned last time. `src/ir/scene3d.test.ts` asserts this by building the same
scene twice and comparing coordinates.

Position encodes **relationships and calls**, not your directory tree — types
that call each other heavily sit closer together. Directory membership is
carried as a colour family, not as a position: layering by folder would draw a
picture of the filesystem, which is not what this view is for.

The layout runs on the extension-host side, not in the webview, so the view
receives finished coordinates and has no solver, no worker, and no "laying out…"
phase. That is the opposite of the canvas's elk arrangement
(`decisions/06`, `decisions/09`), and the reason is testability: determinism can
be asserted in a unit test here, and only through a browser there.

## Controls

| Gesture | Effect |
| --- | --- |
| drag | orbit |
| scroll | zoom |
| right-drag | pan |
| click a sphere | select it, dim everything else, and open its declaration in the editor |
| `Escape` | clear the selection |
| `Space` or `P` | pause / resume the pulse animation |

Selecting a sphere dims every other sphere and every call edge that does not
touch it, which is how you read one type's fan-out out of a crowded scene.

The animation stops on its own whenever the tab is hidden, so a backgrounded 3D
view costs no frames.

## What it harvests, and what it costs

Two passes, under one cancellable progress notification:

1. **Structure** — the same `SymbolSource` harvest the class diagram runs, on
   the same file or folder scope, honouring `lsp-uml.signatures`.
2. **Call flow** — a *bounded* second pass. The methods and constructors of the
   harvested types, in model order, capped at **50 roots**, each walked **one
   level deep** with externals excluded. Calls are then lifted from callables
   onto their owning types and aggregated per ordered pair.

Both caps are fixed, not settings. Fifty depth-1 walks is roughly fifty
call-hierarchy round trips on top of a harvest you already pay for; uncapped, a
folder of forty classes would be six hundred, which on jdtls is minutes. The
walks are sequential — a language server is one process.

**Every cap that bites is written into the caveats panel**, so a sparse picture
reads as "the walk stopped here" rather than as "this system makes no calls".
Likewise, a scene with types but no pulses at all means either that the server
provides no call hierarchy, or that the types on screen genuinely do not call
each other; the panel says which.

The view draws at most **150 spheres**. Past that it truncates in model order and
says so.

## Limits, in plain terms

- **No live update, no refresh, no pin.** Saving a file does not redraw the view.
  Re-running the command is the refresh. (`decisions/16` defers this rather than
  rejecting it.)
- **No export.** A WebGL framebuffer is not a vector picture, and "export the 3D
  view" is not something this card claims.
- **No `lsp-uml.defaultRenderer` integration.** That setting picks between two
  peer renderers; an experiment is not a peer, so you name this one explicitly.
- **Labels can overlap** where two types sit close in screen space. Labels are
  staggered onto three heights to reduce it, but a label is a billboard and
  billboards collide. Orbit slightly and they separate.
- **Text softens at extreme zoom.** Labels are canvas-texture sprites, drawn at
  2× and no more. They are sprites rather than `CSS2DRenderer` labels because
  `CSS2DRenderer` positions with inline styles, which would force
  `'unsafe-inline'` into this view's CSP.
- **It needs WebGL.** Where the window cannot create a context, the view says so
  in the legend rather than showing a black rectangle. The legend is still on
  screen because it is written into the document before any script runs, and the
  disclosure is still on screen because `createStage` degrades rather than
  throwing — the bundle runs, and `draw()` paints the chrome from the scene
  before it touches the renderer.

## How it is built

```
                    src/threeBridge/protocol.ts        (version 1, its own surface)
                              ▲            ▲
  extension host              │            │             webview
  ────────────────            │            │             ───────
  src/app/threeViewCommand.ts │            │   webview/three/src/bridge.ts
        │ harvest + call pass │            │            │
        ▼                     │            │            ▼
  src/ir/scene3d.ts ──────────┘            └──── webview/three/src/main.ts
        │ buildScene3dModel (pure: layout, sizing, aggregation)
        ▼
  src/three/threePanel.ts
        │  createWebviewPanel
        ▼
  src/three/html.ts ──── writes ────►  out/media/three/three-view.js
     (nonce + CSP shell + legend)         built by webview/three/build.mjs
```

The bridge is **its own module at version 1**, not a fifth version of the canvas
protocol. `src/canvasBridge/` is untouched by this feature and stays at version
4: a shipped, tested webview should not have to re-validate for an experiment,
and keeping the surfaces separate is what makes this one deletable in a single
commit.

### The bundle

One esbuild pass, one file: `out/media/three/three-view.js`, ~585 KB minified.
three.js is **bundled** rather than copied beside the app the way elkjs's worker
and `@plantuml/core` are — those are finished self-contained scripts loaded
lazily, while three.js is a module tree this view uses perhaps a third of, and
nothing renders until it is in memory anyway. `three` is pinned exactly
(`0.185.1`), as every webview dependency in this repo is.

`npm run build` builds it alongside the extension and the canvas;
`npm run build:three` / `npm run watch:three` build it alone;
`npm run typecheck:three` type-checks it (plain `tsc`, not `svelte-check` —
there are no components here).

### CSP

Stricter than the canvas's:

```
default-src 'none'
img-src    <cspSource> data:
font-src   <cspSource>
style-src  'nonce-…'
script-src 'nonce-…'
```

No `'unsafe-inline'`, no `worker-src`, no `blob:`, no `connect-src`, no remote
origin, no `wasm-unsafe-eval`. The canvas needs three of those; this view needs
none of them, because there is no worker to start and nothing in a WebGL scene
is positioned with an inline style. `src/three/html.test.ts` asserts each
absence, so acquiring one is a test failure rather than a quiet regression.

### Drawing

Everything is instanced or batched, so a 150-type scene is a handful of draw
calls:

- **two `InstancedMesh`es** over one shared `SphereGeometry(1, 24, 16)` — solid
  and wireframe — carry every sphere. Size is the instance matrix, colour is
  `instanceColor`.
- **Selection dims through colour**, multiplying unselected instances by 0.18,
  never through opacity: transparency on an instanced mesh would force a
  per-instance depth sort every frame for a purely cosmetic effect.
- **All pulses are one `THREE.Points`** with a hand-drawn radial-gradient dot
  texture, its position buffer rewritten in place each frame from precomputed
  quadratic curves. Beads that should be hidden are parked at `NaN`, which the
  GPU discards.
- **Blending follows the background, not the theme name.** Additive on a dark
  ground (which is what makes a bead read as a travelling light) and normal on a
  light one — additive glow is invisible on white, so the view measures the
  resolved `--vscode-editor-background` and decides from that.
- **Per-edge hue** comes from a hash of the edge id into a sixteen-colour
  categorical palette, so two flows crossing the same region stay tellable apart
  and keep the same colour on every open.

The mechanics above — instancing, colour-dimming, `NaN` parking, the dot texture,
the hashed categorical palette — follow the product owner's earlier force-graph
view (`flying-dice/pseudoscript`, `web-ide/src/lib/components/ForceGraph.svelte`).
What is deliberately *not* followed is that view's structure: everything
decidable here is a pure module with unit tests
(`palette.ts`, `visual.ts`, `sceneGraph.ts`), and GPU resources are disposed from
one registry per resource type rather than by traversing the scene and guessing.

## Testing

| Layer | Covered by |
| --- | --- |
| scene model: sizing, ghosts, dedupe, call-site aggregation, caps, **determinism** | `src/ir/scene3d.test.ts` (vitest) |
| protocol guards, both directions, and the disclosure rule | `src/threeBridge/protocol.test.ts` (vitest) |
| CSP + document shell + the legend text | `src/three/html.test.ts` (vitest) |
| colour, blending, the saturating bead mapping, label geometry | `webview/three/src/{palette,visual}.test.ts` (vitest) |
| bridge persistence and restore | `webview/three/src/bridge.test.ts` (vitest) |
| **the real bundle rendering a real picture** | `src/three/threeView.render.test.ts` (`npm run test:render`) |
| command wiring, both ports driven, the bundle ships, no session | `src/test/integration/threeView.test.ts` (test-electron) |

The render suite is the one that matters most and the one with no substitute. A
three.js scene has no DOM to assert on — no nodes, no paths, no text — so every
other test could pass while WebGL threw, the camera pointed at empty space, or
every material compiled to black. It serves the real bundle over HTTP behind the
real CSP, stubs `acquireVsCodeApi`, posts a corpus-shaped scene, introspects the
scene graph through a test hook the bundle only publishes when a flag is set,
clicks a sphere and checks the host was asked to reveal *that sphere's* location,
and reads the framebuffer back with `gl.readPixels` to assert the image is not
uniform. It asserts no pixel values, so a driver difference cannot make it flake.
