# Changelog

All notable changes to this extension are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project
adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.4.7] - 2026-12-07

### Fixed
- Canvas source navigation and call expansion now send source locations correctly to VS Code. Thanks to [@xiaoyao9184](https://github.com/xiaoyao9184) for the fix.
- Overlapping sequence expansions and refreshes preserve the branches added to the current diagram.

## [0.4.6] - 2026-08-30

### Added
- GitHub Actions workflows on the public mirror to run CI on every push and automatically package and attach the .vsix to a GitHub Release on version tags.

## [0.4.5] - 2026-08-30

### Changed
- Declared the public repository mirror https://github.com/flying-dice/lsp-uml and its issue tracker in the manifest so packaging rewrites README image links for the marketplace listing page.
- Updated the README Support section to point to the public issue tracker.

## [0.4.4] - 2026-08-30

### Changed
- Changed the extension publisher from jonathanturnock to flying-dice, updating the extension identifier to flying-dice.lsp-uml.

## [0.4.3] - 2026-08-30

### Changed
- Redesigned the README storefront page through the copy desk with the processor owning both page architecture and prose.
- Reduced prose length from about 5,000 words to 1,190 words with all facts, tables, images and verbatim statuses preserved (a 122-check trace passed).

## [0.4.2] - 2026-08-30

### Changed
- The README was completely rewritten through the newly instituted copy-desk process (see `decisions/19-copy-desk-process.md`): briefs with fact sheets go to a copy processor, and returned copy is validated claim by claim.
- Removed `README_V2.md`; exactly one README survives.
- The C# language-support row now quotes its measured status verbatim: UNVERIFIED.

## [0.4.1] - 2026-08-30

### Changed

- README prose regenerated through the agy technical-writer pipeline
  (fact-sheet-per-section, verified against ground truth); opening line now
  names all four diagram types.
- CI: registry-optional pipeline (container jobs are created only when the
  instance has a registry; integration falls back to a provisioned public
  image) and vsix artifact upload disabled pending a reverse-proxy body-size
  fix. See docs/12-ci.md.

## [0.4.0] - 2026-08-30

### Added

- **Activity diagrams: `LSP UML: Activity Diagram`.** Put the cursor in a
  function or method and get the calls it makes as a flow you read straight
  down — `start`, an action per call in source order, a nested `partition` for
  each call the walk expanded, `stop`. It is the same call graph the sequence
  view walks, with the same two settings governing it
  (`lsp-uml.sequence.maxDepth`, `lsp-uml.sequence.includeExternal`), rendered by
  a new emitter into PlantUML's `activity-beta` syntax.

  **It draws no decision points, and that is the feature.** The product owner
  asked for "workflows and decision points"; a language server exposes
  declarations and call edges and says nothing whatever about control flow, so
  half of that request is buildable and half of it would have to be invented.
  Rather than draw a diamond nobody has evidence for, every activity diagram
  carries the missing half in its legend: *conditional logic is not visible to
  the language server: this shows calls in source order, not branches*. A method
  with an `if` and a method without one produce the same picture, on purpose.

  Two more absences for the same reason. **Fan-out is drawn sequentially, never
  as a fork/join** — a fork claims concurrency, and the one ordering fact the walk
  has is that the call sites are written one after another. **Recursion is a note,
  never a loop-back arrow** — the walk declined to expand a callee already on its
  path, which is a fact about the walk rather than about the program. Truncation
  keeps its action and gains a note naming the depth that stopped it, exactly as
  the sequence view does.

  `decisions/18-call-flow-activity-view.md` records the semantics, including why
  nested partitions beat swimlanes (swimlanes cannot nest, so the call tree's
  nesting — the most useful thing this view has — would be erased) and why there
  is no `lsp-uml.activity.maxDepth`.

- `src/render/plantuml/disclosures.ts`: the standing "static call sites, not
  observed execution" caveat now lives in one constant that both the sequence and
  the activity emitter read. Decision 18 requires the disclosure to carry over
  verbatim between the two views; sharing the constant is what makes "verbatim" a
  property of the code rather than a promise in a comment.

- The render-validity gate covers the new emitter across every shape it can
  produce. `activity-beta` is a different parser inside PlantUML with adjacency
  rules of its own, and a golden test cannot discover one — the lesson card 25
  paid for on the sequence side.

- **Derived use-case views: `LSP UML: Use Case Diagram (derived)`.** Right-click
  a folder in the Explorer and get the callables it offers the rest of the
  codebase, and the modules that take them up. The folder is the system boundary;
  a use case is a callable inside it that receives a call from outside; an actor
  is the directory a caller's file lives in. Links carry their call-site count,
  so `x3` on an arrow means three places you can go and look at.

  **The word "derived" is in the command title and it is doing work.** This is
  not a requirements model and it will never invent a human actor. Every view
  carries the claim it is actually making, in its legend: *an actor here is a
  calling module, never a person or an external system, and a use case is a
  callable that receives calls from outside this folder*. What the picture leaves
  out is a number rather than a silence — *26 scanned callable(s) had no caller
  outside the boundary and are not drawn; that is not the same as unused*, because
  a framework entry point is called from somewhere no static call hierarchy can
  see.

  Built on **incoming call hierarchy, not the reference provider**, and that was
  measured rather than assumed. Asked about an interface method, references
  return the real call *and* the `implements` declaration in another file; asked
  about a type, they return imports, re-exports and type annotations. Incoming
  calls return the one call, name the calling function, and carry the ranges the
  call-site count comes from. `src/test/integration/references.test.ts` stays in
  the suite as the permanent evidence.

  One measured surprise, kept on purpose: **tsserver follows virtual dispatch**.
  A call written against an abstract type resolves to the base declaration and to
  every override, so all of them appear. Each really is a callable the folder
  offers that the call can land on, and collapsing them would be deciding the
  polymorphism away.

  The scan is bounded by `lsp-uml.useCase.maxCallerLookups` (default 200) and is
  cancellable; when the cap bites, the legend says how many of how many callables
  were scanned. `decisions/17-derived-use-case-view.md` records the semantics,
  the provider measurement, and the honest limits — including that a folder of
  free functions has no use cases this way, and that visibility is never guessed
  because `DocumentSymbol` carries no modifiers.

- `src/ir/useCase.ts`: a third IR structure beside `UmlModel` and `CallGraph`,
  and a third driven port beside `SymbolSource` and `CallGraphSource`. A use-case
  model is a bipartite graph with counted edges and a boundary; folding it into
  either sibling would mean collapsing links whose counts are the point. Its
  `provenance` and `declaredName` fields are unwritten today and shaped for a
  follow-up: reading `@usecase` / `@actor` doc-comment tags is *declared author
  metadata*, not inference, so it stays inside the zero-parser rule — and it will
  show an authored name beside the derived one, never instead of it.

## [0.3.3] - 2026-08-30

The gallery is now the test corpus, all of it, and one figure is a second
language. The product owner's rule: a screenshot on the listing page is a claim
about what the extension does for *your* code, so it has no business being a
picture of this extension's own source. Two figures were, and a sweep found two
more nobody had flagged.

### Changed

- **Every screenshot is now harvested from the frozen test corpus.** The
  self-harvest figure of `src/harvest` is gone, and so is the PlantUML class
  figure of `src/preview` and the preview-panel figure that rendered the same
  source. What replaced them: `images/java-canvas.png` (below),
  `images/class-diagram.png` as the corpus file `domain/media.ts` (three types,
  two real generalization arrows, at a width a page can show), and
  `images/preview-panel.png` rendering that same source one zoom step larger, at
  80%, because the smaller scope buys back the member rows.

- **`images/sequence-canvas.png` is a corpus walk.** It was this extension's own
  `buildScene3dModel`; it is now `LendingService.checkout`, the same walk the
  PlantUML sequence figure draws, so the two renderers can be compared on one
  call graph instead of taken on trust. Seven lifelines, seven messages, a nested
  activation bar where `Catalog.find` goes on to `Repository.get`, and a header
  counting the two caveats the walk really has.

- The canvas figures are shot in a taller frame. `fitView` fits the graph to the
  viewport and a README scales by width, so height alone buys back the zoom that
  makes a member row readable.

### Added

- **`images/java-canvas.png`: the same eleven-type domain, in Java, through
  jdtls.** The listing page could say one code path covers many languages but
  could only show one of them. This is the Java corpus on the interactive canvas,
  and the member rows make the point on their own: jdtls fills in each symbol's
  signature itself, so `checkout(Member, String, LocalDate) : Optional<Loan>`
  comes back in the same `documentSymbol` answer that produced the boxes, where
  the TypeScript rows have to be fetched from the hover provider one at a time.
  `Repository<T>` keeps the type parameter jdtls puts in its name.

- `src/test/integration/matrix.test.ts` writes the model it harvested to JSON
  when `LSP_UML_CAPTURE_DIR` is set. A picture of a second language needs that
  language's server running, and the matrix profile is the only place one does;
  this is a side door onto the run that was going to harvest Java anyway, not a
  second copy of the warm-up machinery. It asserts nothing and does nothing when
  the variable is unset.

- `src/test/integration/capture.ts` dumps corpus *file* scopes as well as folder
  ones, because PlantUML cannot be told to wrap a class diagram and a single file
  is the largest scope that renders at a width a listing page can show.

### Fixed

- **A self-call with a long name no longer draws its label under its own
  activation bar.** On the canvas sequence view, a message's label sits at the
  middle of the message — but a self-call has no middle: the loop starts and
  ends on one stem, so "the middle" is the stem, which is exactly where the
  activation bar is. Anything wider than the loop therefore reached back behind
  an opaque bar and came out clipped: `participantAlias()` read as
  `ipantAlias()`. Self-call labels are now parked in a slot beside the loop, and
  the column gap is widened to hold that slot, so the label clears the bar
  without landing on the next lifeline instead. Two things that had to be sized
  properly for it: the badges a label carries (`«external»`, `«recursive»`,
  `＋ expand`) are counted into the slot, and a self-call on the *last* column,
  which has no gap to widen, now counts into the diagram's own width instead of
  hanging off the edge of it.

## [0.3.2] - 2026-08-30

A readability pass over the storefront gallery, and one figure the gallery was
missing. 0.3.1 made every screenshot true; the product owner read the result and
pointed out that true is not the same as legible. The hero was lsp-uml harvesting
its own 185-type `src/` tree, which is a real thing the extension does and, fitted
to one screen, is 185 boxes at a zoom where no member row can be read.

### Changed

- **Every figure is now scoped so that its text is readable at the width the
  listing page is read at.** The rule is the same one the extension argues for in
  its own copy: harvest a folder, not a tree. The self-harvest figure is
  `src/harvest`, 41 real types with legible member rows, in place of the whole
  `src/` tree. The PlantUML class figure is `src/preview`, four types and a real
  realization edge, in place of the seven-type corpus domain folder, which
  PlantUML lays out 2425px wide and no page can show at full size. The canvas
  figure of the eleven-type corpus harvest is now the page's opening image,
  because it is the one that shows the whole loop at full size: member
  signatures, both edge kinds, and the `＋` button the extension is built around.

- The scopes are the only thing chosen. Nothing is cropped or retouched, and the
  README now says so, and says which scope each figure is.

### Added

- **`images/sequence-canvas.png`: the sequence view on the interactive canvas.**
  The gallery had a PlantUML sequence diagram and nothing showing the canvas one,
  which is the version that is clickable. A real walk of this extension's own
  `buildScene3dModel` at the shipped defaults (depth 3, externals off): three
  lifelines, twelve messages, nested activation bars, and one message drawn
  dashed with the `＋ expand` affordance beside it because the depth limit
  genuinely stopped the walk there.

- `scripts/shoot.mjs` grew the canvas sequence shot, an `LSP_UML_SHOTS` filter so
  one figure can be recomposed without paying to boot the PlantUML engine, and
  per-figure scope and viewport overrides. `src/test/integration/capture.ts` now
  dumps narrower folder scopes and more call-graph roots, so a figure can be
  chosen from real harvests rather than sized by cropping one.

## [0.3.1] - 2026-08-30

The storefront release, and a bug it found. A first-time evaluator read the
listing page cold, checked every claim in the prose against every pixel in the
screenshots, and came back with six places where the two contradicted each other.
Reconciling them meant deciding, from the code, which side was lying. Every time,
it was the picture: the gallery had been built from Storybook fixtures and
hand-shaped models, which are free to show things this extension does not
produce. Rebuilding it from real harvests then exposed a real defect.

### Fixed

- **The canvas threw on every real harvest, and had done since it shipped.**
  `PlainDocumentSymbol` notes that a `vscode.DocumentSymbol` is *structurally*
  assignable to it, and it is, so the mapper stored the language server's own
  `vscode.Range` objects straight into the IR. In the extension host that reads
  perfectly: `range.start.line` goes through a getter and answers. A webview is a
  different process, and `webview.postMessage` serialises. `vscode.Range` carries
  a `toJSON` that answers `[start, end]`, so what arrived in the canvas was an
  array, `range.start` was `undefined`, and the first member row it tried to draw
  threw a `TypeError`. Measured, not deduced: a real host was made to deliver a
  real harvested model to a real webview, and it delivered
  `[{"line":3,…},{"line":7,…}]`.

  Every layer's tests agreed with each other and none of them met the wire. The
  unit tests build ranges as object literals, which serialise fine. The Storybook
  run drives the built bundle, but on those same literals. The integration test
  asserted `member.location.range.start.line` was finite *in the host*, where it
  always was. The 3D view and the canvas sequence view read locations the same
  way and were exposed to the same failure.

  The harvest now builds every `SourceLocation` through `makeSourceLocation`,
  which rebuilds the four numbers as plain data, so the IR really is what its
  own header claims: a value that crosses the bridge unchanged. Guarded in two
  places that would each have caught it: a unit test that maps a deliberately
  wire-hostile Range (getters that work, a `toJSON` that lies) and requires the
  output to survive `JSON.stringify`, and an integration test that serialises the
  real harvested model before asserting on it.

### Changed

- **The screenshot gallery is now captured from real harvests, end to end.** The
  0.3.0 gallery was assembled from Storybook fixtures and hand-shaped models, and
  it showed six things the product does not do: `+`/`-`/`#` visibility glyphs and
  an underlined static member (no provider command reports modifiers, so the
  harvest records visibility as unknown and both renderers draw nothing); an
  `<<external>>` stub on a class diagram (a subtype outside the harvested scope
  is dropped, not stubbed, so a phase-1 harvest cannot produce one); an
  `<<external>>` participant on a sequence diagram captioned as default output
  (`lsp-uml.sequence.includeExternal` defaults false, and the emitter filters
  them); a canvas header reading "3 of 10 partially harvested" (every type is
  partial until associations exist, so a real harvest always reads N of N); and
  two invented footer sentences that appear nowhere in the code.

  All six shots are now rendered from models a live language server actually
  produced. Four of them are the frozen corpus; the new hero is this extension
  harvesting its own `src/` tree, 184 types, which is also the "does it work on
  something real" question the review asked first.

- **The README says what the harvest can and cannot do, accurately.** The
  no-association-edges limit moved up into the opening paragraph, where
  expectations get set, and now says precisely what is true: the harvest produces
  inheritance and implementation edges, both renderers can draw associations and
  dependencies and the 3D legend lists them, and nothing emits one. "Visibility
  is unknown" is no longer hedged as a TypeScript quirk; it is every language.
  The inheritance sentence now says what happens to an endpoint outside the
  scope. The 3D view's two bounds (call flow from the first 50 callable members,
  at most 150 types) are in the limitations section rather than only in the
  changelog. The page leads with the canvas and its `＋` grow-outward loop, and
  the PlantUML render is a section of its own rather than the front door.
  Pointers into `docs/`, `boards/` and `decisions/` are gone, because a reader
  of the marketplace listing does not have the repository; a support line and a
  two-line Development section replace them, and the quick start no longer names
  a version-pinned vsix.

- **`npm run package` passes `--no-rewrite-relative-links`.** vsce's default is to
  rewrite a README's relative image paths into absolute URLs at the repository it
  can detect, and it refuses to package when it cannot detect one. Neither
  behaviour is wanted here: the details view resolves relative paths against the
  installed extension, and this repository is private, so an absolute URL would
  404 for every reader. The flag keeps the paths relative, which is the only form
  that works for a vsix handed round directly.

- **The icon has a lighter plate and a rim.** It was dark navy on a dark
  gradient, which is invisible in a VS Code dark sidebar. Same mark, checked at
  128, 64, 32 and 24 px against both a dark and a light ground.

### Added

- **A screenshot capture pipeline, in two halves.** `npm run capture`
  (`src/test/integration/capture.ts`) opens this repository, or the corpus, in a
  real VS Code and dumps what the harvest actually produced as JSON;
  `npm run shoot` (`scripts/shoot.mjs`) renders those dumps through the real
  emitters and the real webview documents, CSP and all, in a headless Chromium.
  The split is forced by the problem: only the extension host has a language
  server, and only a browser can screenshot a webview. Neither half may invent
  data for the other, which is what makes the gallery checkable. It is also what
  found the range bug above, by being the first thing ever to put a real model in
  front of the real canvas.

## [0.3.0] - 2026-08-30

### Added

- **A 3D system view, experimental.** **LSP UML: 3D View (experimental)**
  (`lsp-uml.open3dView`, in the LSP-UML submenu on a file or folder) draws the
  harvest as a starfield: types as spheres sized by member count and coloured by
  kind, relationships as lines, and calls between types as pulses running from
  caller to callee. Drag to orbit, scroll to zoom, click a sphere to select it
  and open its declaration — selecting dims everything that does not touch it.

  **The pulses are static call sites, not observed execution**, and the view says
  so in a panel that cannot be dismissed. A moving particle on a link is the
  idiom every APM dashboard uses for live traffic; this extension has never run
  your program, and an edge's weight is a count of *lines of source* — a call in
  a loop counts once, a call on a dead branch counts the same as one on the hot
  path. The disclosure travels on the scene model itself and the bridge's guard
  rejects a scene that arrives without it, so the view cannot be shipped drawing
  pulses without explaining them.

  The layout is a seeded force-directed solve run on the extension-host side, so
  **the same code always produces the same picture** — no `Math.random`, no
  clock, and a unit test that builds the same scene twice and compares
  coordinates. Position encodes calls and relationships, not your directory tree.

  Call flow comes from a *bounded* second harvest pass — the first 50 methods in
  scope, one level deep each — because fifty call-hierarchy round trips is the
  difference between a slow command and an unusable one. Every cap that bites is
  written into the on-screen caveats, so a sparse picture reads as "the walk
  stopped here" rather than as "this system makes no calls". At most 150 types
  are drawn.

  Experimental means narrower on purpose: no live update, no export, no
  `lsp-uml.defaultRenderer` integration, and no diagram session. Re-running the
  command is the refresh. `three` (pinned `0.185.1`) is bundled locally into
  `out/media/three/three-view.js` — the CSP still admits no remote origin, and is
  in fact stricter than the canvas's: no `'unsafe-inline'`, no `worker-src`, no
  `blob:`. See `decisions/16-3d-system-view.md` and `docs/14-3d-view.md`.

- **Full member signatures, return types included.** A class diagram of
  TypeScript used to show member *names* and nothing else, because tsserver
  reports `DocumentSymbol.detail` as the empty string for every member. Members
  the symbol provider leaves bare are now filled in from the language server's
  **hover** text: `checkout(member: Member, itemId: string, today: Date): Loan |
  undefined`, `item : MediaItem`, `Active = "active"` — in both renderers, and in
  the canvas tooltip in full when a row has to truncate.

  The rules are built on hover payloads **measured** from a live tsserver rather
  than assumed, and `src/test/integration/hover.test.ts` re-measures them on
  every run so a format change fails loudly instead of quietly degrading every
  diagram. The server's kind label (`(method)`, `(enum member)`) and the owner
  qualifier (`MediaItem.`) are stripped; a hover that does not match a shape we
  recognise leaves the member with its name rather than emitting something
  plausible-looking. See `decisions/15-hover-display-signatures.md` and
  `docs/04-research-lsp-capabilities.md` §"Hover measurements".

  **The text is display-only and is never parsed.** A row reading
  `item : MediaItem` draws no edge, resolves no type, and still reports
  `associations: none`: resolving member types to boxes is harvest phase 3 and
  remains unbuilt. Servers that fill `detail` themselves — jdtls, gopls, Pylance,
  rust-analyzer — keep their own wording untouched and issue no hover requests at
  all; the language matrix pins their exact strings so that cannot regress.

  Cost is one hover per bare member: about 1.7 ms each against a warm tsserver
  (a folder harvest of `corpus/typescript/src` went from 278 ms to 363 ms for 47
  members), bounded by a 500-lookup cap per diagram whose truncation is written
  into the diagram's note.

- **Setting `lsp-uml.signatures`** (`on` | `off`, default `on`) — turns the
  hover pass off for a slow server or a very large scope, going back to bare
  member names and issuing no hover requests.

- **Sequence diagrams on the interactive canvas.** `lsp-uml.defaultRenderer` now
  steers **LSP UML: Sequence Diagram** as well as **Class Diagram**; set it to
  `canvas` and a sequence diagram opens as lifeline columns, numbered message
  arrows and activation bars instead of a PlantUML image. Clicking a message
  opens the line where that call is written; clicking a participant header opens
  its declaration. Recursion is drawn once as an annotated self-message, and a
  call the walk stopped at keeps its arrow and gains a **`＋ expand`** button.

  The layout is computed in pure code, not by elk: lifeline columns are the
  participants in first-use order, message rows are the harvest's own call order,
  and activation spans fall out of the call nesting — so there is no layout step,
  no worker, and no "laying out…" wait. Only the column pitch is solved for, by a
  single deterministic pass that makes room for every message label. See
  `decisions/14-canvas-sequence-layout.md` and
  `docs/11-canvas-architecture.md` §"As built: the sequence view".

- **Expanding a truncated call from inside the diagram.** `＋ expand` re-walks
  from that callable with your current `lsp-uml.sequence.maxDepth` measured from
  *there*, and merges the result into the diagram in place: every lifeline and
  message already on screen stays in the same order, new lifelines are appended
  to the right rather than re-sorting the columns you were reading, new messages
  are nested under their own caller rather than dumped at the bottom, and your
  scroll position does not move. A save re-walks and replays every expansion, so
  `Cmd+S` no longer collapses your exploration. This implements
  `features/generate-sequence-diagram.feature`'s "Expanding depth from within the
  diagram", which `decisions/08` had left enabled but unbuilt.

  The affordance deliberately does not claim how many calls it is hiding — the
  walk never looked, so any number would be invented. The count that *is*
  knowable ("2 calls were not followed — the depth limit of 1 stopped the walk")
  is on the top bar, alongside the standing note that message order reflects
  static call sites and not observed execution.

- **31 new Storybook stories** covering the sequence view — a full walk,
  truncation, the expanded result, recursion, externals, a cancelled walk and an
  empty diagram, each in both themes — with play tests asserting that a message
  click reveals *that* call site and `＋` asks the host for *that* callable.
  `npm run test:storybook` is now 104 stories.

- **Storybook for the canvas components, with interaction tests that actually
  run.** `npm run storybook` opens a workbench over `EntityNode`, `GhostNode`,
  `UmlEdge`/`UmlMarkers`, `TopBar` and `FitView`, plus composed graph states
  built from the same library-lending domain `corpus/` mirrors in six
  languages: a fully harvested model laid out layered, a partial harvest, a
  graph with `«external»` stubs and a dropped edge, and the empty canvas —
  each in both the dark and the light VS Code theme. `npm run test:storybook`
  renders all 73 stories headlessly in Chromium and runs every play function,
  and CI runs it as `integration:storybook`. The play functions assert the
  interactions `features/canvas-interaction.feature` specifies — a member row
  reveals *that member's* line, the header reveals the declaration, the chevron
  really empties the compartment, `＋` asks the host to harvest — as well as the
  two silent arrowhead traps (`markerEnd` is a bare id; a marker's stroke must
  resolve outside `.svelte-flow`). No component changed: the harness publishes
  the same `actions.ts` context `App.svelte` does. See
  `decisions/13-canvas-storybook-toolchain.md` and
  `docs/11-canvas-architecture.md` §Storybook. Development-only — nothing is
  added to the packaged extension.

### Changed

- **`lsp-uml.defaultRenderer` no longer excludes sequence diagrams.** The
  setting's "sequence diagrams are always PlantUML" limit was a statement about
  what the canvas could draw, and it stopped being true — the description, the
  docs and the integration test that asserted it have all been updated. The
  canvas message bridge moves to protocol version 4 (`callGraph` in,
  `expandCall` out); both halves ship together in one VSIX, so there is nothing
  to migrate.

- **Editor and Explorer right-click entries now live under one "LSP-UML"
  submenu** instead of appearing as flat, ungrouped entries in the context
  menu. Class Diagram, Sequence Diagram, and Open in Canvas are unchanged in
  behavior and `when`-clause (`resourceScheme == file`) — just grouped.
  Diagram-tab title-bar icons (refresh/pin/export) are untouched; they are
  toolbar affordances, not context-menu entries.

- **The 3D view's static-call disclosure is now painted from the scene**, not
  from a copy of the sentence baked into the page. The scene model carries
  `meta.staticCallDisclosure` precisely so that a view cannot draw pulses
  without it, and the bridge rejects a scene that arrives without it — but the
  page had the sentence hard-coded, so the caveat showed up whether or not the
  scene supplied one and the guard could never actually bite. The panel is now
  empty until a scene fills it. Nothing looks different; the difference is that
  the guarantee is real.

### Removed

*Internal API only — nothing here is user-visible.*

- **The pluggable renderer port** (`Renderer<TOptions>`, `RenderArtifact`,
  `plantumlRenderer`, `PLANTUML_MIME_TYPE`). Decision 03 specified it and it was
  built, but no call site ever went through it: the commands, the preview and
  the export path all call `emitClassDiagram` / `emitSequenceDiagram` directly,
  and the two interactive renderers never produce an artifact at all — they
  receive the IR over a bridge and draw it in a webview. "Text, image, or
  webview" was never one return type; what renderers share is their *input*,
  which decisions/02 already guarantees. `src/render/` now exports the two
  emitters and nothing else. See the dated amendment on
  `decisions/03-pluggable-renderers-plantuml-first.md`.
- **Seven emitter options no production caller ever set** —
  `danglingEndpoints`, `skinparams`, `completenessNote` on the class emitter;
  `skinparams`, `activation`, `staticNote`, `notesFooter` on the sequence
  emitter. Two of them could only make the output less honest: `'skip'` dropped
  relationship endpoints the merge deliberately keeps, and `staticNote: false`
  suppressed the standing "static call sites, not observed execution" caveat —
  the one disclosure a static call graph can never truthfully omit. Defaults are
  now the behaviour.
- **Eight write-only fields on the 3D scene model** — `SceneSphere.group`,
  `qualifiedName` and `memberCount`, `SceneLink.label`, `Scene3dMeta`'s
  `sceneVersion` / `irVersion` / `scope`, and `CallBudget.rootCap` — plus
  `SCENE3D_VERSION`. All were written by the builder and read by nothing; bridge
  compatibility is negotiated by `THREE_PROTOCOL_VERSION`, which is checked.
  `group` was the one decisions/16 promised would become a directory hue family;
  it is dropped rather than wired, because the legend paints one swatch per
  entity *kind* from the same palette the spheres use, and a second meaning for
  hue would make that legend lie. Recorded as a dated amendment on
  `decisions/16-3d-system-view.md`.
- **`UmlModelMeta.phases`** and the `HarvestPhase` union — written by the
  harvest passes, merged by `mergeModels`, read by nobody. Per-entity
  `completeness` is what renderers and the partial-data footer actually consult,
  and it answers the more useful question.
- **Six speculative IR query helpers** (`findEntity`, `findParticipant`,
  `participantOf`, `qualifiedCallName`, `callsFrom`,
  `isExternalParticipantId`), six unused barrel re-exports, and
  `RetryOptions.factor` / `RetryOutcome.attempts` / `RetryOutcome.errors`.

### Fixed

- **Sequence diagrams rendered as "Syntax Error?" instead of a diagram.** The
  sequence emitter closed its partial-data disclosure with `note as
  PARTIAL_DATA` — a class-diagram construct, which PlantUML rejects outright in
  a sequence diagram, discarding the whole picture. A TypeScript harvest almost
  always reports at least one caveat, so in practice *every* TypeScript sequence
  diagram failed. The disclosure is now a `legend` caption box under the
  diagram, which is valid in both diagram types.
- Three further ways a sequence diagram could come back unparseable, all found
  by the new render-validity gate below and none by any existing test:
  - a truncated call's `...` delay marker landed next to the `activate` /
    `deactivate` of the caller's bar ("You cannot Activate/Deactivate just after
    a ..."), which broke every diagram that hit the depth limit with activation
    bars on — the default. Truncation is now a note on the callee's lifeline,
    like recursion already was;
  - `autonumber` on a call graph with no messages made PlantUML guess "class
    diagram" and then reject the directive. It is now emitted only when there
    are messages to number;
  - `note across` with no lifelines to span, on an empty call graph. Those
    caveats now go into the legend, along with a visible explanation of why the
    picture is empty — which used to be a PlantUML comment nobody could see.

### Added

- **`npm run test:render` — a render-validity gate.** Both PlantUML emitters'
  output, for corpus-shaped models with caveats, partial completeness,
  recursion, truncation, dangling endpoints, generics and hostile symbol names,
  across **every combination of every option each emitter exposes**, rendered
  through the real `@plantuml/core` in a headless Chromium and failed on any
  syntax-error marker in the SVG. Golden tests could only ever agree with the
  emitter about the text; this asks PlantUML whether the text is a diagram.
  Runs in CI as `integration:render` (`docs/08-plantuml-renderer.md`,
  `docs/12-ci.md`).

## [0.2.0] - 2026-08-30

Diagrams you can explore, that keep up with your code, and that leave the
editor. Class diagrams gain an interactive canvas; sequence diagrams arrive; and
six language servers are now measured rather than assumed.

### Added

- **Sequence diagrams.** `LSP UML: Sequence Diagram` takes the callable under
  the cursor, walks the language server's **call hierarchy**, and renders the
  collaboration as PlantUML. Participants are resolved to their owning type and
  declared in first-use order; recursion is drawn once as an annotated
  self-message; calls at the depth limit are drawn and marked truncated, never
  dropped. The diagram carries a standing note that message order reflects
  static call sites, not observed execution. Built on its own `CallGraph` model
  rather than a widened `UmlModel` (`decisions/08-sequence-call-model.md`).
- **Interactive canvas renderer.** `LSP UML: Open in Canvas` draws the same UML
  IR as a Svelte + svelte-flow graph, laid out by **elkjs** in a web worker and
  themed live from your VS Code colours. Pan, zoom and drag; click a type or a
  member row to jump to its declaration; collapse and expand member
  compartments; and **Expand Related Types** (`＋`) harvests that type's file and
  merges it in — the gesture that grows a diagram outward one file at a time,
  including from `«external»` stubs. A header bar counts what is on screen and
  badges every caveat; incompletely harvested types badge themselves.
- **`lsp-uml.defaultRenderer`.** `plantuml` (default) or `canvas` — which target
  `LSP UML: Class Diagram` opens. `Open in Canvas` ignores it, because you named
  the target. Sequence diagrams are always PlantUML.
- **Live update.** An open diagram tracks the code it came from through a
  *diagram session*: editing a contributing file marks the diagram `(stale)`
  immediately, and saving one re-runs the same harvest into the same panel —
  debounced and serialised, so a burst of saves collapses into one re-harvest.
  A status-bar item shows `live` / `refreshing` / `stale` / `pinned` and
  refreshes on click. An empty or failed re-harvest never replaces a good
  diagram. `lsp-uml.refreshOnSave` turns the whole behaviour off;
  `LSP UML: Pin / Unpin Diagram` freezes one diagram regardless. A preview and a
  canvas can be live at the same time, and one save reaches both. The canvas
  keeps your dragged layout and your expansions across a refresh.
- **Export.** `LSP UML: Export Diagram`, from **either** renderer, writes **SVG**,
  **PNG** (at the new `lsp-uml.export.pngScale`, default 2×) or **PlantUML
  source (.puml)** through a normal save dialog. `LSP UML: Save PlantUML Source
  (.puml)` proposes the file next to the code it came from. The canvas SVG is
  re-drawn rather than screenshotted, so it preserves your layout and opens
  outside a browser. Every caveat travels with the export.
- **New settings**: `lsp-uml.defaultRenderer`, `lsp-uml.export.pngScale`,
  `lsp-uml.sequence.maxDepth` (default 3), `lsp-uml.sequence.includeExternal`
  (default off), joining `lsp-uml.refreshOnSave`.
- **New commands**: `lsp-uml.generateSequenceDiagram`, `lsp-uml.openInCanvas`,
  `lsp-uml.refreshDiagram`, `lsp-uml.togglePinDiagram`, `lsp-uml.exportDiagram`,
  `lsp-uml.savePlantumlSource` — the last four also as buttons on the diagram
  tab.
- **Language conformance results.** Six language servers measured against one
  eleven-type fixture domain and published in `docs/10-language-matrix.md`:
  **TypeScript**, **Java** and **Python** verified; **Rust** verified but
  degraded; **Go** measured with a known issue; **C#** written and pending its
  first green run. Reproducible three ways — `npm run test:matrix` on a bare
  host, `npm run conformance [lang…]` in per-language Docker images, and six
  strict `matrix:<lang>` CI jobs on those same images
  (`decisions/11-containerized-conformance.md`, `docs/12-ci.md`). Nobody needs a
  JDK, a Go toolchain or a .NET SDK installed to run any of it.
- **User documentation.** `docs/13-user-guide.md` — a task-oriented walkthrough
  of every gesture, the completeness notes, and troubleshooting — and a rewritten
  `README.md`.

### Changed

- The IR is no longer the single contract between harvest and rendering: class
  diagrams use `UmlModel`, sequence diagrams use `CallGraph`. Both are still
  language-neutral, and no renderer sees raw LSP data.
- `npm run typecheck` now covers the canvas webview (`svelte-check`) as well as
  the extension; `npm run build` builds both bundles.

### Removed

- **The Mermaid emitter, before it was written.**
  `decisions/09-no-mermaid-emitter.md` (Accepted) drops it: PlantUML and the
  canvas are the two renderers. The renderer port is unchanged, so a third
  emitter remains a small piece of work for anyone who wants one.

### Known issues

Open, reproduced, and tracked as cards — not surprises:

- **Java's first minute lies** (`boards/project-backlog/21`). `redhat.java`
  defaults to a Hybrid launch mode where a syntax-only server answers document
  symbols while the real jdtls imports the project. The harvest reads that as
  "ready", so a Java diagram generated too early shows every type and **no**
  inheritance — with a note that reads like a statement about your code. Wait for
  the import and refresh, or set `java.server.launchMode` to `Standard`.
- **Rust shows fields, not methods** (`boards/project-backlog/22`). Rust puts
  methods in `impl` blocks, which rust-analyzer reports as separate top-level
  symbols; the mapper walks through them and drops their children. The same rule
  rejects Rust's trait edges, so a Rust class diagram is currently a field list
  with no arrows.
- **Go draws each relationship twice** (`boards/project-backlog/24`). gopls
  answers the implementation provider in both directions for structural
  interfaces, and the harvest records both hits without noticing they are one
  relationship seen twice. The `matrix:go` job is honestly red until this is
  reconciled.

### Still not in this release

Carried forward from 0.1.0 and unchanged: no member types on TypeScript
(tsserver returns an empty `detail`; jdtls and gopls do carry them); no
visibility, `static` or `abstract` from any server, so members show as `unknown`
rather than a guess; inheritance partial by scope, because an edge only exists
when the supertype is inside the harvest; no association or dependency edges
(harvest phase 3 is unbuilt); no component diagrams
(`boards/project-backlog/18`); no sequence renderer on the canvas; and folder
harvests still stop at 500 files, recording the truncation in the diagram note.

## [0.1.0] - 2026-08-30

First release. A class diagram of your code, drawn from whatever language
server VS Code already has running — no per-language parser, anywhere.

### Added

- **Class diagrams from the active language server.** `LSP UML: Class Diagram`
  harvests document symbols and implementation edges through VS Code's built-in
  provider commands, maps them into a language-neutral UML IR, and renders the
  IR as PlantUML.
- **Three entry points.** The command palette (diagrams the active editor), the
  editor context menu, and the explorer context menu on a file *or* a folder.
  A folder harvest runs under a cancellable progress notification.
- **Offline PlantUML preview.** A webview panel renders the diagram with a
  bundled PlantUML engine (`@plantuml/core`) under a strict CSP — no network
  call at any point, no Java, no PlantUML server. Zoom, fit-to-view, a source
  pane, and copy-to-clipboard.
- **Honest partial data.** Anything the harvest could not see is written into
  the model's notes and rendered as a `Partial data` note inside the diagram
  itself; the `LSP UML` output channel keeps the full text of every run.
  Relationship endpoints outside the harvested scope are drawn as
  `<<external>>` stubs rather than dropped.
- **Graceful degradation.** A missing, slow, or capability-poor language server
  produces a sparser diagram plus an explanation — never an error dialog or a
  stack trace. An empty harvest leaves the previous diagram on screen.

### Known limitations

This release is deliberately narrow. Each of these is a measured behaviour of
the phase-1 harvest, not a bug to report:

- **TypeScript-first.** The pipeline is language-agnostic, but v0.1.0 is only
  validated end to end against tsserver. Other languages work as far as their
  server's `documentSymbol` and `implementation` providers go; a per-language
  matrix is card 12.
- **No member types or signatures.** tsserver returns an empty `detail` for
  document symbols, so members render as bare names.
- **No visibility, `static`, or `abstract`.** No provider command reports
  modifiers, so every member is `unknown` visibility and carries no `+`/`-`
  marker. Guessing from names was rejected as dishonest.
- **Inheritance is partial by scope.** tsserver has no type-hierarchy provider,
  so edges are found by asking a supertype for its implementors. An edge appears
  only when the *supertype* is inside the harvested scope: diagram a subclass on
  its own and you get the class with no arrow, and the diagram says so.
- **No association or dependency edges.** Typed associations (harvest phase 3)
  and call-derived dependencies (phase 2) are not implemented.
- **Class diagrams only, PlantUML only.** The interactive canvas renderer,
  sequence and component diagrams, image/file export, and incremental
  regeneration are all roadmap.
- **Folder harvests stop at 500 files** and record the truncation in the
  diagram note.
