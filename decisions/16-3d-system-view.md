---
status: Proposed
date: 2026-08-30
---
# Decision 16 — An experimental 3D system view (three.js)

## Context

The product owner asked for a three.js model of the harvested system: entities
as spheres, lines between them, and "calls between them rendered as flowing
traffic". `boards/project-backlog/30-threejs-3d-system-view.md` is the card.

Two things make this more than a rendering exercise.

**1. The honesty problem.** The extension harvests *static call sites* from the
language server's call-hierarchy provider. It has never observed a running
program. A moving particle on an edge is the single most loaded visual idiom in
software visualisation — every APM dashboard on earth uses it to mean "requests
are flowing through this link right now". Rendering static call sites with that
idiom, unlabelled, would be a lie of exactly the kind
`features/generate-sequence-diagram.feature` and
`decisions/08-sequence-call-model.md` were written to prevent. The sequence view
already carries a standing "static call sites, not observed execution" caveat;
this view needs the same disclosure, and needs it to be *unmissable*, not
tucked in a tooltip.

**2. There is no layout to inherit.** The canvas has elk (decision 06) for class
diagrams and a determined geometry for sequence diagrams (decision 14). Neither
generalises to three dimensions: elk is a 2D layered-graph algorithm, and a
sequence diagram's geometry is one-dimensional by construction. A 3D view needs
a positioning rule of its own, and it needs to be **deterministic** — the same
model must produce the same picture across opens, or a user who reopens a view
cannot recognise the system they were just looking at, and a screenshot in a
review means nothing.

Three further constraints are inherited rather than chosen. The CSP forbids
remote origins, so three.js is bundled locally (as `@plantuml/core` and elkjs
already are). The canvas protocol is at version 4 and is shared by a shipped,
tested webview; this view must not perturb it. And this is an *experiment* — it
should be able to be deleted in one commit without unpicking the canvas.

## Decision

### Scope: an experimental fourth render target

A new command `lsp-uml.open3dView` — **"LSP UML: 3D View (experimental)"** — in
the existing LSP-UML submenu (editor and explorer context menus, same
`resourceScheme == file` when-clauses as the other three). It is *not* reachable
through `lsp-uml.defaultRenderer`: that setting picks between two peers, and
this is not a peer yet. The user has to name it.

The picture it draws:

| Data | Rendered as |
| --- | --- |
| `UmlEntity` | a **sphere**, radius scaled by member count, colour and material by `EntityKind` |
| `UmlEntity.completeness` (any axis not `full`) | the sphere is drawn **wireframe** rather than solid |
| an endpoint outside `model.entities` | a **ghost sphere** — small, dim, wireframe, `«external»` — the same convention the canvas's ghost nodes use |
| `UmlRelationship` | a **line**, styled by `RelationshipKind` (dashed for `implementation`/`dependency`, solid for `inheritance`/`association`, coloured per kind) |
| aggregated call sites between two entities | a **flow edge** — a curve carrying animated pulses, whose density and speed rise with the number of call sites |

Everything is labelled with the entity's name; clicking a sphere reveals its
declaration in the editor.

### The honesty framing: pulses are static structure

The pulses encode **direction and fan-out of static call sites**, and nothing
else. Concretely:

- A flow edge exists because the call-hierarchy provider reported at least one
  call site from a method of A to a method of B. Its `weight` is the **number of
  distinct call sites**, which is a count of *lines of source*, not of
  invocations.
- Pulse density and speed are a monotone, saturating function of that weight.
  They say "more places in A call into B", never "more traffic".
- **The disclosure is chrome that cannot be dismissed**: a permanent line in the
  legend panel, in the same words the sequence view uses —
  *"Static call sites, not observed execution. Pulses show call-site count and
  direction; they are not runtime traffic."* It is rendered in the panel, is part
  of the DOM the headless check asserts on, and has no close button.
- The panel's legend also states the harvest bounds that produced the flow
  edges, so a sparse picture reads as "the walk stopped here" rather than as
  "this system has no calls".

This is the same rule decision 08 applies to truncation: where the data stops,
the picture says so rather than simply ending.

### Layout: seeded force-directed in a bounded sphere

**A force-directed (spring-electrical) layout, run to a fixed iteration count,
seeded from a hash of the model.**

- Initial positions come from a **seeded PRNG** (a mulberry32 on a 32-bit FNV-1a
  hash of the sorted entity ids). `Math.random` is never called. Identical
  models therefore produce byte-identical layouts across opens, across machines,
  and in the headless check — which is what makes a screenshot a regression test
  rather than a decoration.
- Forces: repulsion between every pair (Coulomb), attraction along every
  relationship and every flow edge (Hooke, flow edges weighted by call-site
  count so heavy collaborators sit closer), and a weak centring pull. A fixed
  **300 iterations** with a linearly decaying step, then a rescale into a bounded
  sphere so the camera framing is model-independent.
- It is **O(n²) per iteration and deliberately so.** A Barnes-Hut tree is the
  right answer above a few thousand nodes; a class diagram of a folder is tens
  of entities, and the honest engineering choice is the simple algorithm that
  runs in single-digit milliseconds at the sizes this view actually sees. The
  entity cap (below) is what keeps that true.
- The layout runs **in the pure builder, on the host**, not in the webview. That
  makes it unit-testable without a browser, makes determinism assertable in
  vitest, and means the webview receives finished coordinates and only has to
  draw.

The two alternatives considered and rejected:

- **Layered shells by package/directory** is more legible for a system with a
  clean package structure and is trivially deterministic — but it encodes the
  *directory tree*, which is a fact about the filesystem, while the thing the
  card asks to see is the *call and relationship structure*. It also degrades
  badly on the flat single-directory scopes this extension is most often pointed
  at. Directory grouping survives as the sphere **hue family**, not as position.
  *(It did not — see the 2026-08-31 amendment at the end of this record.)*
- **elk in 3D** does not exist; elk is 2D by construction.

### Data: a bounded second pass for call edges

The command harvests exactly as the class-diagram path does (`SymbolSource`,
file or folder scope, same settings, same progress and cancellation), and then
runs a **bounded call-graph pass** over the result:

- Roots are the **method and constructor members** of the harvested entities,
  in model order, capped at **50 roots**.
- Each root is walked at **`maxDepth: 1`** — "the calls this method makes" —
  with `includeExternal: false`.
- Every resulting call is projected from callee/caller *callables* onto their
  owning **entities** via `CallParticipant.entityId`, and call sites between the
  same ordered pair are aggregated into one flow edge whose `weight` is the
  count. Self-edges (a method of A calling another method of A) are dropped:
  they would render as a degenerate zero-length curve and say nothing the sphere
  does not already say.

The caps are the point. 50 roots × depth 1 is fifty `prepareCallHierarchy` +
`provideOutgoingCalls` round trips through the existing `CallGraphSource` port —
which already carries this repo's retry and concurrency bounds — on top of a
harvest the user already pays for on every class diagram. Uncapped, a folder of
40 classes with 15 methods each would be 600 walks and would make the command
unusable on jdtls. Every cap that bites is written into `Scene3dModel.notes` and
shown in the legend.

Entities are capped at **150 spheres**; above that the model is truncated (in
model order) and says so. The cap is a legibility bound as much as a performance
one.

### A separate protocol, at version 1

`src/threeBridge/protocol.ts` — its own tiny module, its own version constant,
its own guards. `src/canvasBridge/` is untouched and stays at version 4.

Four messages in (`scene`, `theme`) and out (`ready`, `revealLocation`,
`stateChanged`) and no more. Folding this into the canvas protocol would push it
to version 5 and force a shipped, tested webview to re-validate for a feature it
does not have; keeping it separate means the experimental surface can change
freely, and can be deleted, without touching anything that ships.

### No sessions, no live update

The 3D view is **not** session-backed: saving a contributing file does not
re-harvest it, and neither **Refresh Diagram** nor **Pin** applies. Re-running
the command is the refresh. This is deferred rather than rejected — the session
machinery is target-shaped (`DiagramTarget`) and would take a `Scene3dModel`
payload readily — but a live-updating experiment would also have to answer what
happens to the camera and to a layout that reshuffles under the user on every
save, and that is a design question this card does not need to settle.

### Prior art: the product owner's own force-graph view

The product owner has an earlier 3D graph view they like —
`flying-dice/pseudoscript`, `web-ide/src/lib/components/ForceGraph.svelte` at
`b9faaee` — and its mechanics are proven in practice rather than guessed at.
Where they fit, they are adopted verbatim.

**Adopted:**

- one shared `SphereGeometry(1, 24, 16)` in `InstancedMesh`es for every sphere,
  per-instance scale and colour;
- selection dims by multiplying instance **colour** by 0.18, never by opacity —
  transparency on an instanced mesh forces a per-instance depth sort every frame;
- all pulses in one `THREE.Points` with a hand-drawn radial-gradient dot texture,
  ~2 resting beads per edge, phase-staggered, constant-ish speed, a gentle
  opacity breath;
- **additive blending on a dark ground, normal on a light one**, chosen from the
  measured background luminance rather than from the theme's name — additive glow
  is invisible on white;
- hiding a bead by parking its position at `NaN`, which the GPU discards;
- per-edge hue from an FNV-1a hash into a sixteen-colour categorical palette
  (their `flow-color.ts` idea), with an added avalanche step because FNV-1a's low
  bits are its weakest and `% 16` uses nothing else;
- their hue family — warm red-orange, teal, amber, periwinkle — mapped onto
  entity kinds;
- hemisphere + key + fill lighting, and fog matched to the background;
- billboarded sprite labels sized relative to node radius;
- their two named anti-patterns, avoided: the whole view is **not** one giant
  `onMount` closure (everything decidable is a pure, unit-tested module), and GPU
  disposal is a registry per resource type, not a scene traversal that guesses.

**Deviated, deliberately:**

- **Layout.** They use `d3-force-3d`, baked for ~400 ticks and cached by a
  topology signature. We keep the seeded solver above, on the host: it is
  *deterministic* rather than merely cached, which is the stronger property the
  card actually asks for, it needs no extra dependency, and running it host-side
  means the webview never blocks its main thread on a simulation at all — so the
  problem the signature cache exists to mitigate does not arise.
- **The grid floor.** Their infinite fading grid is a custom `ShaderMaterial`
  re-centred under the camera each frame. We take a plain `GridHelper` faded by
  the scene's own fog: most of the depth anchoring, three lines, and no GLSL to
  maintain in an experimental view.
- **Containment-gateway edge routing** (structure edges routed child→parent→child
  through package nodes) is **not** adopted. It is a genuinely better picture for
  a system with a clean package tree, and `SceneSphere.group` carried the
  directory grouping it would need (until the 2026-08-31 amendment removed it) — but it also changes what an edge *is*, which
  is more than an experimental first cut should decide. Recorded as the first
  follow-up if this view graduates.

## Consequences

- **A fourth webview bundle.** `webview/three/` builds to `out/media/three/`
  with its own entry, wired into `esbuild.mjs` beside `buildCanvas()`. three.js
  is a pinned exact dependency, bundled (not copied) so tree-shaking drops the
  two thirds of the library this view never touches.
- **The VSIX grows** by the bundled three.js — around half a megabyte minified.
  That is the price of an offline, CSP-clean 3D renderer; the alternative is a
  CDN, which the CSP forbids and decision 05 already refused for PlantUML.
- **Labels are sprites, not CSS2D.** `CSS2DRenderer` positions labels with
  inline `style="transform: …"`, which needs `'unsafe-inline'` in `style-src`.
  Canvas-texture sprites need nothing beyond `default-src 'none'` plus the
  nonce, so the 3D view's CSP is **stricter than the canvas's** — no
  `'unsafe-inline'` anywhere, no `worker-src`, no `blob:`. Worth the loss of
  crisp text at extreme zoom.
- **The picture is only as good as the harvest.** A server with no call
  hierarchy produces spheres and relationship lines and no pulses at all. That
  is the correct degradation, and the legend says which of the two it is.
- **Determinism is a tested property, not a hope.** `scene3d.test.ts` builds the
  same model twice and asserts identical coordinates, which is what stops a
  future contributor reaching for `Math.random` in the layout.
- **Animation pauses when the panel is hidden** (`visibilitychange`), so a
  backgrounded 3D view costs no frames. `retainContextWhenHidden` stays off, as
  it is for the canvas.

## Amendment — 2026-08-31: `SceneSphere.group` was dropped, not wired

*(boards/project-backlog/31, the wave-2 clean-code sprint. Appended, not a rewrite.)*

Two places above promise something for the directory grouping: "Directory grouping survives as the sphere **hue family**, not as position", and the containment-gateway note's "`SceneSphere.group` already carries the directory grouping it would need". The field was built and written — a first-appearance-order index per source directory — and **nothing ever read it**. Neither promise was kept: the sphere's colour is `palette.entity[sphere.kind]` (`webview/three/src/sceneGraph.ts:484`), and no edge routing was adopted.

Given the choice between wiring it and dropping it, this amendment drops it, because **the hue-family promise conflicts with a stronger commitment this view already made**. The legend paints one swatch per entity kind from the same palette the spheres are drawn from (`webview/three/src/chrome.ts:38-53`), *specifically* so "a swatch cannot keep claiming 'class is orange' after someone changed `palette.entity.class`". Varying a sphere's hue by its directory breaks exactly that: the legend would say "class = this colour" while classes in four directories rendered in four shades, and the reader would have no way to tell a directory family from a wireframe partial or a ghost. Hue on this screen is already spoken for — kind on the spheres, hash-per-edge on the flows — and a third meaning for it is not a few surgical lines, it is a legend redesign.

So `SceneSphere.group` is deleted, along with the `groupOf` bookkeeping and `directoryOf` in the builder. Nothing observable changes; the picture never used it. If the containment-gateway routing above is ever taken up, or a directory encoding is wanted for its own sake, the index is three lines to re-derive from `SceneSphere.location.uri`, which the sphere still carries — and it should arrive **with** the legend change that makes it readable, not before it.

Dropped in the same pass, for the same reason (written, never read): `SceneSphere.qualifiedName` and `memberCount` — the webview labels with `name` and sizes with `radius`; `SceneLink.label` — the 3D view draws lines, not captioned edges; `Scene3dMeta.sceneVersion` / `irVersion` / `scope` and the now-unused `SCENE3D_VERSION` — bridge compatibility is negotiated by `THREE_PROTOCOL_VERSION`, which `isThreeInbound`/`isThreeOutbound` actually check, and two unchecked version strings beside one checked one is worse than none; and `CallBudget.rootCap` — `rootsSkipped > 0` is the only question the notes ask.
