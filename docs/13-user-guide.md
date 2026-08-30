# User Guide

*Task-oriented walkthrough of lsp-uml 0.2.0 — what every gesture does, what the
diagram is telling you, and what to do when it comes back empty. Everything here
is behaviour that ships; anything on the roadmap is named as such. The
marketplace summary is `README.md`; the measured per-language results are
docs/10-language-matrix.md.*

## Before you start

lsp-uml has no parsers. It asks whichever language server VS Code already has
running for document symbols, implementations and call hierarchy, and draws what
comes back (decisions/01-lsp-data-via-vscode-provider-commands.md). Two
consequences shape everything below:

1. **Install and warm up the language extension for the code you are
   diagramming.** Open the project, let the server finish indexing, *then*
   generate. TypeScript and JavaScript need nothing extra.
2. **A thin diagram is usually a thin answer from the server, not a bug.** The
   extension always says which, in the diagram's own note and in the `LSP UML`
   output channel.

---

## Generating a class diagram

**LSP UML: Class Diagram** (`lsp-uml.generateClassDiagram`) — three ways in:

| Gesture | Scope |
| --- | --- |
| Command palette | The **active editor's file** |
| Right-click in the editor → **Class Diagram** | The **file you right-clicked in** |
| Right-click in the Explorer → **Class Diagram** | The **file or folder** you right-clicked |

A folder is harvested recursively under a cancellable progress notification, and
stops at **500 files** — the truncation is written into the diagram's note rather
than passed over.

The diagram opens beside your editor in the PlantUML preview, or on the
interactive canvas if you have set `lsp-uml.defaultRenderer` to `canvas`. One
panel of each kind is reused: re-running the command retitles and redraws in
place rather than piling up tabs.

### Member signatures — what the text on a row means

Each member row carries the signature the language server reports for it:
`checkout(member: Member, itemId: string, today: Date): Loan | undefined`,
`item : MediaItem`, `Active = "active"`. Where the server fills
`DocumentSymbol.detail` — Java, Go, Python, Rust, C# — that is its own wording,
kept verbatim. Where it does not, and on TypeScript it never does, the signature
is read from the **hover provider** and tidied down to the part that reads after
the member's name (`decisions/15-hover-display-signatures.md`).

Two things worth being clear about:

- **It is a label, not a resolved reference.** A row reading `item : MediaItem`
  does not mean the extension found the type `MediaItem` and linked to it — no
  edge is drawn, and the diagram still reports `associations: none`. Resolving
  member types to boxes is harvest phase 3 and is unbuilt.
- **On the canvas it truncates; the tooltip does not.** A long signature is
  clipped to fit the box, and hovering the row shows it in full.

The pass costs one hover request per member the symbol provider left bare, and
stops after 500 per diagram (the cap is written into the diagram's note when it
bites). Set **`lsp-uml.signatures`** to `off` to skip it entirely and go back to
bare names — worth doing on a slow server, or on a scope large enough that the
extra round trips are noticeable.

### Reading the PlantUML preview

The panel toolbar has zoom **−** / **+**, a reset button showing the current
percentage, a **Show source** pane toggle, and **Copy PlantUML source** for
pasting into a pull request or a wiki. The rendering is done by a bundled
PlantUML engine inside the webview under a strict CSP: no Java, no server, no
network call.

### Generating a class diagram on the canvas

**LSP UML: Open in Canvas** (`lsp-uml.openInCanvas`) — palette or editor context
menu — always opens the canvas, whatever `lsp-uml.defaultRenderer` says, because
you named the target. It runs its own harvest; switching an already-open diagram
between renderers without re-harvesting is roadmap.

---

## Generating a sequence diagram

**LSP UML: Sequence Diagram** (`lsp-uml.generateSequenceDiagram`) — palette or
editor context menu. It diagrams the **callable under your cursor**, so put the
cursor inside a function or method first; there is no Explorer entry, because a
folder has no cursor in it.

`lsp-uml.defaultRenderer` steers this command too: leave it at `plantuml` for the
preview, or set it to `canvas` for the interactive sequence view described in
[Sequence diagrams on the canvas](#sequence-diagrams-on-the-canvas) below. Both
render the same walk — only the presentation differs.

What you get:

- **Participants are lifelines resolved to the owning type**, declared in
  first-use order rather than sorted — the order they are reached is information.
- **Depth** comes from `lsp-uml.sequence.maxDepth` (default 3). A call at the
  limit is still drawn, followed by a note on the callee's lifeline:
  `depth limit 3 reached — calls made by charge() are not shown`. Nothing
  is silently dropped. Raise the setting and re-run the command for more.
- **Recursion** is drawn once, as a self-message with
  `note right of …: recursive call — save() is not expanded again`. Recursion is
  judged along the call *path*, so two siblings calling the same helper is
  ordinary reuse, not recursion.
- **External calls are filtered out by default.** Set
  `lsp-uml.sequence.includeExternal` to `true` to see calls into `node_modules`,
  `lib.es5.d.ts` or the standard library, drawn as ` <<external>>` participants.
- **A standing note that the data is static.** Message order follows the order
  the call sites appear in the source; conditionals, loops and actual runtime
  order are not shown, and the diagram says so rather than implying otherwise.

Three outcomes are distinct on purpose:

| What you see | What it means |
| --- | --- |
| `LSP UML: a sequence diagram needs a function or method — put the cursor inside one and try again.` | The cursor was not inside a callable. |
| `LSP UML: the active language server does not provide call hierarchy for …` | The server answered, but has no call-hierarchy provider. You never get an empty diagram here, because an empty diagram reads as "this method calls nothing". |
| `… makes no calls the language server can see` (status bar) | A real, empty answer. The diagram is correct and boring. |

### Sequence diagrams on the canvas

Set `lsp-uml.defaultRenderer` to `canvas` and **LSP UML: Sequence Diagram** opens
the interactive canvas instead of the PlantUML preview. Same walk, same caveats,
but you can click it.

| Gesture | What happens |
| --- | --- |
| Drag the background / scroll | Pan and zoom |
| Click a **message** | Opens the line where that call is written — the call site, not the callee's declaration |
| Click a **participant header** | Opens that type's declaration. An `«external»` participant has no source of yours to open, so nothing happens |
| **＋ expand** on a message | Harvests the calls made by that callee and merges them into the diagram, in place |

Reading it:

- **Lifelines run left to right in first-use order**, root first, and they cannot
  be dragged — a sequence diagram whose columns can be reordered is a lie about
  message order. There is no layout step and nothing to wait for.
- **Messages are numbered** in the order the call sites appear in the source, the
  same numbering PlantUML's `autonumber` produces.
- **Activation bars** show when each callable is doing work. Nested calls on one
  lifeline step to the right, so "checkout is still running while find runs" is
  readable.
- **A recursive call** is a loop back onto its own lifeline, marked `«recursive»`,
  drawn once and never expanded.
- **A call the walk stopped at** keeps its arrow and gains a **＋ expand** button.
  It deliberately does not claim how many calls it is hiding — the walk never
  looked, so any number would be invented. The top bar says how many calls were
  not followed and at what depth limit.

### Expanding a truncated call

**＋ expand** re-walks from that callable and folds the result into the diagram
you are looking at, using your current `lsp-uml.sequence.maxDepth` measured from
*there*. Click it again on a newly revealed message to go deeper still.

The expansion is a **merge**, not a redraw:

- every lifeline and message already on screen stays, in the same order;
- new lifelines are added to the right — the columns you were reading never
  re-sort;
- new messages are nested under their own caller rather than appended at the
  bottom, so the activation bars stay meaningful;
- your scroll position and zoom do not move.

Saving a file the diagram came from re-walks it and replays every expansion you
made, so a `Cmd+S` does not collapse your exploration back to depth 3. Pin the
diagram (**LSP UML: Pin / Unpin Diagram**) to freeze it.

Two limits worth knowing: **exporting** a sequence diagram from the canvas is not
supported yet — use the PlantUML renderer, which exports it as SVG, PNG or
`.puml` — and `＋` is disabled on an `«external»` callee, because a declaration
file has no bodies to walk into.

---

## Generating an activity diagram

**LSP UML: Activity Diagram** (`lsp-uml.generateActivityDiagram`) — palette or
editor context menu, same gesture as the sequence diagram and pointed at the same
thing: the **callable under your cursor**.

It is the same walk drawn a different way. A sequence diagram shows a
conversation between participants; an activity diagram shows the work as a flow
you read straight down — `start`, an action per call in source order, `stop`.
Both come from one call graph, one pair of settings and one set of caveats, so
you can switch between them without wondering whether they agree.

What you get:

- **An action per call**, labelled `Owner.callee()` — `:Catalog.find();`,
  `:Member.addLoan();`. The owner is on the label rather than implied, so a call
  is attributable wherever it sits in the flow.
- **A partition per expanded call**, labelled with the entity or module whose
  code is running. `:Catalog.find();` followed by
  `partition "Catalog" { :Repository.get(); }` reads as "call `Catalog.find`;
  inside `Catalog`, it calls `Repository.get`". The boxes nest as deep as the walk
  went.
- **Depth and externals from the same two settings** as the sequence view —
  `lsp-uml.sequence.maxDepth` and `lsp-uml.sequence.includeExternal`. There is
  deliberately no `lsp-uml.activity.*`: it is one walk, so it gets one set of
  knobs (decisions/18-call-flow-activity-view.md).
- **Truncation marked on the action it stopped at**:
  `note right: depth limit 3 reached — calls made by find() are not shown`. The
  action still appears, because an action with nothing under it would read as
  "this callee calls nothing".
- **Recursion annotated, not looped**: `recursive call — overdueFine() is not
  expanded again`, on an action drawn exactly once.

### What it will not show you — and why

**No decision diamonds. Ever.** This is the honest limit of the whole view, and
it is worth being blunt about: a language server exposes declarations and call
edges, and nothing at all about control flow. There is no request that returns a
method's branches. So a diamond would be an invention — a claim that the flow
splits *here* on *this* condition, every part of which we made up.

Every activity diagram therefore carries this, whether or not the code branches:

> Conditional logic is not visible to the language server:
> this shows calls in source order, not branches.

…directly under the standing static-call note the sequence view carries too. The
practical consequence: **a method with an `if` and a method without one produce
the same diagram**, and the code is the only place the difference lives.

Two more things are deliberately absent for the same reason:

- **No fork/join for fan-out.** Three calls from one caller are drawn one under
  another. A fork means "these run in parallel", and nothing observed says they
  do — all we know is the order the call sites are written in.
- **No loop arrow for recursion.** A loop is control flow too. What the walk
  knows is that it declined to expand a callee already on its path, which is a
  fact about the walk, not about the program.

The activity view is PlantUML-preview only; `lsp-uml.defaultRenderer` does not
steer it, because there is no canvas layout for it to steer to.

---

## Deriving a use-case view

**LSP UML: Use Case Diagram (derived)** (`lsp-uml.generateUseCaseDiagram`) —
right-click a **folder** in the Explorer. That is the gesture this one is built
for: a boundary is a place in the tree. The palette works too and uses the folder
your active editor is in; so does right-clicking a file, which widens to its
folder rather than answering the narrower question you did not ask.

### What it actually shows

The word *derived* in the command title is load-bearing. This is not a
requirements diagram, and it will never invent a human actor. What it draws is a
measurable fact about your code, in use-case notation:

- **The system boundary is the folder.** Nothing is inferred about where your
  module "really" begins; you pointed at a directory and that directory is the
  box.
- **A use case is a callable inside the folder that receives a call from
  outside it.** Methods and constructors, found by asking the language server's
  incoming-call provider about each one.
- **An actor is a calling module** — the directory the caller's file lives in,
  named relative to your workspace root: `src/services`, `src/api`. Callers
  outside the workspace collapse into one `external` actor.
- **A link carries its call-site count.** `x3` on an arrow means three places in
  that module you can go and look at. An unlabelled arrow means one.

So `src/domain` in the test corpus draws a boundary holding `Member.addLoan`,
`MediaItem.describe`, `Loan.constructor` and friends, with one actor:
`src/services`. Point it at `src/services` instead and you get the boundary and
nothing in it, because in that corpus nothing calls back the other way — which
is a real and useful answer, not a failure.

### What it will not show you — and why

**An actor here is a module, not a person.** The diagram says so itself, in a
legend on every single view:

> A derived use-case view, not a requirements model:
> an actor here is a calling module, never a person or an external system,
> and a use case is a callable that receives calls from outside this folder.
> Only calls a static call hierarchy can see are counted.

**A callable with no outside caller is not shown — and that is not the same as
unused.** A framework entry point, a CLI handler, an event callback, anything
invoked by a runtime or by reflection: all of them are called from somewhere no
static call hierarchy can see. The view refuses to stay quiet about it and prints
the size of the set it is not drawing:

> 26 scanned callable(s) had no caller outside the boundary and are not drawn.
> That is not the same as unused: an entry point invoked by a framework, a
> runtime or reflection is called from somewhere static call hierarchy cannot
> see.

**Only members of types are candidates.** A folder written as free functions at
file scope has no use cases this way, because the symbol mapping treats a
top-level function as a member of nothing. You get an honest empty answer naming
that reason, not a wrong one.

**Visibility is never guessed.** `DocumentSymbol` carries no modifiers, so
"public" is not knowable. Every callable member is asked about and the evidence
decides: a genuinely private method cannot be called from outside the folder, so
it produces no link and never appears. That is why the copy says "receives calls
from outside" rather than "public API".

**A call through an abstract type reaches every implementation the server names.**
Asked about `MediaItem.loanPeriodDays`, tsserver answers for the base declaration
*and* for `Book.loanPeriodDays` and `Dvd.loanPeriodDays`, because the call site
writes `item.loanPeriodDays()` against the base. All three are shown. Each really
is a callable the folder offers that the call can land on, and collapsing them
would be deciding the polymorphism away. This varies by server — see
docs/10-language-matrix.md.

### The lookup budget

`lsp-uml.useCase.maxCallerLookups` (default 200) bounds how many callables one
scan asks about, because each costs up to two call-hierarchy requests and a
whole-`src` gesture would otherwise be hundreds of round trips. The cap is never
silent — when it bites, the legend says so:

> Scanned 200 of 640 callables; the lookup budget (200) stopped the scan, so
> callers of the rest are unknown.

Callables are visited in a stable order, so a capped run is reproducible rather
than arbitrary. Narrow the folder for a complete picture, or raise the budget.

### Live update, and the one edit it misses

The view is a live diagram like the others: save a file **inside the boundary**
and it re-derives. An edit *outside* the boundary — adding a call in a caller
module — genuinely changes what the view should say, and a save there does not
trigger it; use **LSP UML: Refresh Diagram**. The session watches the files the
diagram is drawn from, and a caller's file is not one of them.

The use-case view is PlantUML-preview only; `lsp-uml.defaultRenderer` does not
steer it, because there is no canvas layout for it to steer to.

---

## Reading completeness notes

Assume every diagram is partial until it says otherwise — that is the honest
consequence of the design, not a defect. The extension tells you in four places:

1. **Inside the diagram.** The PlantUML output carries a `Partial data — this
   diagram is not a complete picture:` note listing every caveat the harvest
   recorded: a truncated folder scope, a supertype outside scope, a server that
   never woke up.
2. **On the canvas.** The header bar counts types and relationships and shows a
   `N caveats` badge whose tooltip lists them; each incompletely harvested type
   carries its own `partial` badge naming the axis that is incomplete.
3. **In the `LSP UML` output channel** — the full text of every run with entity
   and relationship counts. Open it from *View → Output → LSP UML*, or from the
   **Show Details** button on any warning the extension raises.
4. **As a notification** — reserved for the case where the harvest found no types
   at all, because then there is no diagram to carry the explanation. Your
   previous diagram is left on screen.

Things a diagram will routinely admit to:

- `inheritance: partial` on **every** entity. There is one route to an edge — ask
  a supertype for its implementors — so an edge only exists when the *supertype*
  is inside the harvested scope. Diagram a subclass alone and you get a box with
  no arrow.
- `associations: none` on every entity. Typed associations are harvest phase 3
  and are unbuilt — **including** when a member row shows a type name, which is
  display text and nothing more.
- `Signature lookup capped at 500 members` — a scope with more bare members than
  the hover pass will spend requests on. The rest keep their names; narrow the
  scope, or turn `lsp-uml.signatures` off.
- Members with `unknown` visibility and no `+`/`-` marker: no provider command
  reports modifiers, and guessing from a name was rejected as dishonest.
- `<<external>>` stubs: a relationship endpoint that was never harvested, drawn
  as a stub rather than dropped.

---

## Working on the canvas

| Gesture | What happens |
| --- | --- |
| Drag the background / scroll | Pan and zoom; the controls in the corner do the same |
| Drag a node | Moves it. Your positions are the truth and survive refreshes |
| Click a type's **header** | Reveals that type's declaration in the editor |
| Click a **member row** | Reveals that member's declaration |
| **▸ / ▾** on a node | *Show members* / *Hide members*; the collapsed set persists with the panel |
| **＋** on a node | **Expand Related Types** — harvests that type's file and merges what it finds into the canvas |
| Click an **«external»** ghost node | Opens the file it points at; its **＋** pulls the type in for real |
| Hover or select an edge | Shows the edge's label — labels are hidden otherwise, because a thirty-type diagram has enough edges to bury the picture |

Nodes are laid out by **elkjs** in a web worker (`layered`, supertypes upward); a
`laying out…` pill appears while it runs. If the worker cannot start, the canvas
falls back to a plain grid and says so as a caveat. Expanding never disturbs what
you have already arranged: existing nodes keep their exact coordinates and only
newcomers go through layout.

Member compartments show at most **14** rows, then a `+ N more` line. Static
members are underlined and abstract members italic, per UML; the canvas cannot
mark an *abstract class* as abstract, because the IR has no entity-level abstract
flag.

The canvas theme follows your VS Code colour theme live, with no reload.

---

## The 3D system view (experimental)

**LSP UML: 3D View (experimental)** (`lsp-uml.open3dView`) — palette, or the
**LSP-UML** submenu on a file or folder. It harvests the same scope a class
diagram does, then makes a bounded second pass over the call-hierarchy provider,
and draws the result in space.

| You see | It is |
| --- | --- |
| a **sphere** | one type, sized by its member count and coloured by its kind |
| a **wireframe** sphere | a type whose harvest was incomplete, or an `«external»` type that was referenced but never harvested |
| a **line** | a relationship — solid for inheritance and association, fainter for implementation and dependency |
| a **curve with moving dots** | calls from a method of one type into a method of the other. The dots run **from caller to callee**, and there are more of them where more places in the source call across that edge |

Drag to orbit, scroll to zoom, right-drag to pan. **Click a sphere** to select it
and open its declaration; selecting dims everything that does not touch it, which
is how you read one type's fan-out out of a busy scene. <kbd>Esc</kbd> clears the
selection, and <kbd>Space</kbd> pauses the animation.

### The pulses are not traffic

The view carries this sentence, permanently, in its own panel:

> **Static call sites, not observed execution.** Pulses show how many places in
> the source call across an edge, and in which direction — they are not runtime
> traffic.

Take it literally. lsp-uml has never run your program. A moving dot on a link
normally means "requests are flowing here right now"; here it means "the language
server reported that these lines of source call across this edge". A call inside
a loop counts once. A call on a branch that never executes counts the same as one
on the hot path. It is the same caveat every sequence diagram in this extension
carries, applied to a picture where the temptation to over-read is much stronger.

### What it will not show you

The call pass is bounded on purpose: the **first 50 methods** in scope, walked
**one level** each. That keeps a gesture that already costs one full harvest from
also costing six hundred call-hierarchy round trips. When the cap bites — or when
the server has no call hierarchy at all — the caveats panel in the bottom-left
says so, and an empty-looking picture means "the walk stopped", not "nothing
calls anything". At most 150 types are drawn.

### What it does not do

It is experimental, and it is narrower than the other two renderers on purpose:

- **it does not live-update** — saving a file does not redraw it, and neither
  **Refresh Diagram** nor **Pin** applies. Re-run the command instead;
- **it does not export**;
- **`lsp-uml.defaultRenderer` does not steer it** — you always name it explicitly;
- **it needs WebGL.** Where your window cannot create a context, the legend says
  so rather than showing you a black rectangle.

The full picture — layout, colour, caps, and how it is built and tested — is
`docs/14-3d-view.md`.

---

## Live update

An open diagram stays tied to the code it came from.

- **Editing** a contributing file marks the diagram **stale** immediately — code
  stops matching the moment it is typed, not when it is saved.
- **Saving** a contributing file re-runs the *same* harvest and pushes the result
  into the open panel. Saves are debounced and serialised, so a burst collapses
  into one re-harvest.
- **Saving an unrelated file** changes nothing.
- **An empty or failed re-harvest never replaces a good diagram.** The last good
  picture stays on screen and the session goes stale with the reason attached.
- A **folder-scoped** diagram also picks up brand-new files created inside its
  scope that share an extension with an existing contributor.

The status-bar item — visible only while a diagram is open, and a refresh button
when clicked — carries the state:

| Status bar | Meaning |
| --- | --- |
| `$(pulse) LSP UML: live` | Up to date with the code it was generated from |
| `$(sync~spin) LSP UML: refreshing` | A re-harvest is in flight |
| `$(circle-slash) LSP UML: stale` | The code has changed since this diagram was generated |
| `$(warning) LSP UML: stale` | …and the last refresh had something to report; the tooltip says what |
| `$(pin) LSP UML: pinned` | Saves will not refresh this diagram |

The panel title says the same thing as a `(stale)` or `(pinned)` suffix —
`UML — media.ts (stale)`. Pinned replaces stale in the label; the tooltip still
admits the drift.

**Turning it off.** Set `lsp-uml.refreshOnSave` to `false` and diagrams go stale
on save instead of redrawing, waiting for **LSP UML: Refresh Diagram**
(`lsp-uml.refreshDiagram`, also a toolbar button on the diagram tab).

**Pinning one diagram.** **LSP UML: Pin / Unpin Diagram**
(`lsp-uml.togglePinDiagram`) freezes a single diagram whatever the setting says —
the way to keep a "before" picture while you refactor. Unpinning catches it up in
exactly one refresh.

A preview and a canvas can be live at the same time; sessions are keyed by render
target, so one save reaches both.

One known gap: editing a file you have *just* pulled in with **Expand Related
Types**, before any refresh, does not mark the canvas stale. The contributing-file
set catches up on the next refresh.

---

## Exporting

**LSP UML: Export Diagram** (`lsp-uml.exportDiagram`) — palette, or the
<kbd>⤓</kbd> button on the diagram tab. It exports **whatever renderer you are
looking at**: the active tab decides, and if neither is focused, whichever panel
is open (preferring the preview). A quick pick offers:

| Choice | What you get |
| --- | --- |
| **SVG** | Vector art of the diagram exactly as rendered. From the canvas this preserves your layout, dragged nodes included. |
| **PNG** | The same picture rasterised at `lsp-uml.export.pngScale` (default 2×), so the two formats can never disagree. |
| **PlantUML source (.puml)** | The diagram as portable text. |

Notes worth knowing:

- **`.puml` has its own command** — **LSP UML: Save PlantUML Source (.puml)**
  (`lsp-uml.savePlantumlSource`) — and it proposes the file *next to the code it
  came from* (`media.puml` beside `domain/media.ts`). Sequence diagrams are named
  after the callable instead, since several can come out of one file. Image
  exports default to the last directory you exported to.
- **Colours are baked in.** An export made in a light theme is a light picture.
- **The canvas SVG is redrawn, not screenshotted**, so it opens in Inkscape and
  `rsvg-convert` rather than only in a browser. Interaction affordances — the
  collapse caret, the ＋ button, hover chrome, the selection ring — are
  deliberately left out: they are not part of the diagram.
- **The caveats travel.** PlantUML carries its `Partial data` note; the canvas SVG
  draws its own footer caveat block and keeps the per-node `partial` badges, and
  additionally counts `«external»` stubs and any edge it could not draw.
- Overwrite confirmation is VS Code's own save dialog, not a re-implementation.

---

## Troubleshooting

### "No types found in …"

`LSP UML: no types found in <name>.` with a **Show Details** button, and your
previous diagram left alone. In rough order of likelihood:

1. **The server was not ready.** Give it a moment and run **Refresh Diagram**.
   Cold jdtls, rust-analyzer and the Roslyn server can take a minute or more on
   first open.
2. **No language extension is installed or enabled** for that file type. The
   harvest cannot tell "no server" from "empty file", so the note names both
   possibilities rather than asserting one.
3. **The file genuinely declares no types** — a script, a barrel file, a module of
   free functions. A class diagram of it is correctly empty.

The output channel (*View → Output → LSP UML*) has the full run: the scope, the
entity and relationship counts, and every note.

### The language server is still warming up

lsp-uml draws what the server can answer *right now*, and the harvest retries a
cold server with backoff before giving up. If a diagram looks thin, the cheapest
fix is almost always **Refresh Diagram** thirty seconds later.

### Java: every type, no inheritance edges

This is a known bug (`boards/project-backlog/21-jdtls-hybrid-warmup-false-negative.md`),
and the reason it is worth knowing about is that the note reads like a statement
about *your code*.

`redhat.java` defaults to `java.server.launchMode: "Hybrid"`: a **syntax-only**
server answers `documentSymbol` within a second or two while the real jdtls
imports the project in the background. The harvest treats "symbols arrived" as
"server ready", so a diagram generated in the first minute of a Java session
shows every type and **no** inheritance, with a note saying no implementation
edges were found.

Two ways round it:

- Wait for the Java import to finish (the status bar stops reporting progress),
  then **Refresh Diagram**; or
- set `"java.server.launchMode": "Standard"` in your settings, so the server
  answers nothing until it can answer everything.

### Rust diagrams show fields but no methods

Expected today (`boards/project-backlog/22-rust-impl-block-members.md`). Rust puts
methods in `impl` blocks, which rust-analyzer reports as separate top-level
symbols; the mapper walks through them and their children end up belonging to
nothing. The same rule rejects Rust's trait edges, so a Rust class diagram is
currently a field list with no arrows. Methods declared in a *trait body* do show
up.

### Go diagrams show each relationship twice

Expected today (`boards/project-backlog/24-gopls-bidirectional-implementation-edges.md`).
gopls answers the implementation provider in both directions for Go's structural
interfaces, and the harvest records both hits without noticing they are one
relationship seen twice.

### Python interfaces and enums are drawn as classes

Not a bug and not fixable by guessing. Python has no `interface` and no `enum`
*declaration*: a `typing.Protocol` is a class and an `Enum` subclass is a class,
so that is what the server reports and what the diagram draws. Realization edges
consequently render as inheritance.

### A diagram will not export

`LSP UML: the diagram view did not return an image. Bring the diagram tab into
view…` means the webview was not in a state to render. Focus the diagram tab and
try again. An export requested in the first moment after a panel opens is queued
until the first render lands rather than failing.

### Nothing happens on a right-click

The menu entries are contributed for `resourceScheme == file`, so files inside an
untitled buffer, a diff view, or a virtual filesystem have no entry. From the
palette you will get
`LSP UML: open a file, or right-click a file or folder in the Explorer, …`.

---

## Where to go next

- `README.md` — the summary, the settings table, the honest limitations.
- `docs/10-language-matrix.md` — what each language server actually gave up,
  measured.
- `docs/02-architecture.md` — how a diagram is built, layer by layer.
- `boards/project-backlog/` — the roadmap, as cards.
