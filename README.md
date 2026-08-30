# LSP UML

UML class and sequence diagrams drawn from the language server VS Code already
has running. No per-language parser, no Java runtime, no PlantUML server, no
network call.

Your editor already understands your code. The outline view, "Go to
Implementation" and the call hierarchy panel are all fed by a language server
that has parsed and resolved the whole project. lsp-uml asks that server the
same questions through VS Code's built-in provider commands, maps the answers
into a small language-neutral model, and draws it. One *harvest* is one pass of
that questioning over a scope you picked: a file, or a folder. That's the whole
trick, and it's why one code path covers TypeScript, Java, Python, Go and
anything else you have a language extension for.

It also sets the ceiling, and the ceiling is worth knowing before you install.
A harvest finds the types, their members with full signatures, and inheritance
and implementation edges. It does **not** yet find association or dependency
edges: resolving `catalog : Catalog` from a label into an arrow between two
boxes is a later phase and it isn't built. So a diagram tells you what exists
and what extends what, and it says on its own face that the rest is missing.

![The interactive canvas showing eleven harvested types with full member signatures, two inheritance arrows and one implementation arrow, and a header reading eleven of eleven types are partially harvested](images/canvas.png)

That is one harvest of a small TypeScript project, a lending-library domain this
repository keeps as its test corpus, drawn on the interactive canvas. Every box
and every row in it came back from tsserver, through the same provider commands
the outline view uses. The header bar counts what is on screen and badges what
the harvest could not see.

## Quick start

1. Install the extension from the Extensions view, or from wherever your
   organisation distributes it.
2. Open the project you want to diagram and give its language server a moment.
   Diagrams are drawn from what the server can answer *right now*, so jdtls and
   rust-analyzer need to finish indexing first.
3. Put the cursor in a file and run **LSP UML: Open in Canvas** from the command
   palette, or right-click in the editor and pick it from the LSP-UML menu.
4. A canvas opens beside your editor. Save the file and it redraws.

Right-clicking a folder in the Explorer does the same for everything inside it,
under a cancellable progress notification, stopping at 500 files. If a diagram
comes back empty, the **LSP UML** output channel has the full text of the run:
usually the server had not finished indexing.

## The canvas, and the button that earns its keep

The canvas is a Svelte and svelte-flow webview, laid out by elkjs in a worker and
themed from your VS Code colours. Click a type's header to jump to its
declaration, click a member row to jump to that member. Nodes you drag stay where
you put them, including across a refresh. `▸`/`▾` folds a type's member
compartment away.

The button that earns its keep is `＋`, in the corner of every node. It harvests
the file that type lives in and merges the result into what is already on screen.
That is the loop this extension is built around: start from the one class you
actually care about, hit `＋` on whatever it touches, and grow the diagram
outward until the shape of the thing shows up.

The header bar keeps a running count of types and relationships and badges every
caveat. On the picture at the top it reads *eleven of eleven types are partially
harvested*, and it will read *all of them* on your code too, until association
edges exist. That is the honest reading of the completeness data, not a warning
about your project.

![The canvas showing the same eleven-type domain written in Java and harvested through jdtls: Java field and return types on every member row, two inheritance arrows and one implementation arrow, and a header reading 11 of 11 types are partially harvested](images/java-canvas.png)

That is the same lending-library domain again, written in Java this time and
harvested through jdtls. Nothing in the extension knows which one it is looking
at: that picture and the one at the top of this page came out of a single code
path pointed at two different servers.

The difference worth noticing is in the member rows. jdtls fills in each symbol's
signature itself, so `checkout(Member, String, LocalDate) : Optional<Loan>` and
`items Map<String, T> items` arrive in the same answer that produced the boxes.
tsserver reports an empty signature for every member, so the TypeScript rows at
the top of this page had to be fetched from the hover provider instead, one
request per member. Same rows on screen, two quite different routes to them.
`Repository<T>` keeps its type parameter because that is the name jdtls gives the
class, and the harvest has no parser to tidy a name with.

You can point either one at a whole tree instead of a folder. It works, and a
tree of a couple of hundred types comes back as a couple of hundred boxes
squeezed to fit one screen, at a zoom where no member row is readable. That is
the argument for the `＋` button in one sentence: a diagram you grew is a diagram
you can read.

Sequence diagrams work on the canvas too, and there they are clickable: a message
takes you to the call site, and `＋` on a call the walk stopped at harvests
deeper without regenerating the diagram.

## Sequence diagrams

![A sequence diagram of LendingService.checkout with seven participants, the standing static-call note, and a footer recording four call targets omitted because they lie outside the workspace](images/sequence-diagram.png)

Put the cursor inside a function or method and run **LSP UML: Sequence Diagram**.
The call hierarchy provider hands over the outgoing calls, lsp-uml walks them
three levels deep by default, and draws what it found. Wherever the walk stopped,
the diagram says where and why: depth limit, recursion, a hop into
`node_modules`. Nothing gets dropped quietly.

Calls into code outside your workspace are left out by default, because
`Date.setDate` and `Array.push` bury the collaboration you asked about. Left out
is not hidden: the footer of the shot above is the diagram counting the four it
dropped and naming the setting that brings them back
(`lsp-uml.sequence.includeExternal`).

Message order is source order. There are no conditionals and no loops in there,
because static call data doesn't have any, and every sequence diagram carries a
note saying so. It's a map of what can call what, not a trace.

![The canvas sequence view of LendingService.checkout: seven lifelines, seven numbered messages in source order, and a nested activation bar where the call into Catalog.find goes on to Repository.get](images/sequence-canvas.png)

Set `lsp-uml.defaultRenderer` to `canvas` and the walk lands there instead, as a
live diagram rather than a picture. That is the same walk as the diagram above,
drawn by the other renderer: the same seven lifelines and the same seven messages
in source order, with activation bars showing who holds the floor while
`Catalog.find` goes on to `Repository.get`. Click a message to land on the call
site.

Nothing in this walk was cut short, and the header counts what it does have:
seven participants, seven messages, depth 3, and two caveats. Those two are the
standing note about static call order and the four calls into code outside the
workspace it left out. Where a walk *is* cut short, that message is drawn dashed
and carries a `＋ expand` that picks the walk back up from that call and redraws
in place, so the rest of the diagram and your scroll position both stay put.

## Activity diagrams, and the diamonds that aren't there

![An activity diagram of LendingService.checkout: a start node, seven actions in source order labelled with their owner and callee, a partition box named Catalog wrapping the call into Repository.get, a stop node, and a legend carrying the static-call note, the no-branches caveat and the four omitted external calls](images/activity-diagram.png)

Same cursor, same walk, different picture. **LSP UML: Activity Diagram** takes the
calls the method makes and lays them out as a flow you read top to bottom. Each
action says who it calls and who owns them. Each call the walk followed gets a
box named after the class whose code is running inside it, so the `Catalog` box
above is `Catalog.find` doing its work, and `Repository.get` is what it did.

Now the part worth being upfront about. `checkout` has an `if` in it and an early
return, and neither is in that picture. They can't be: a language server will tell
you what a method declares and what it calls, and it will not tell you anything at
all about branches. Drawing a diamond would mean making one up. So the diagram
says what it doesn't know, in the legend, on every single one:

> Conditional logic is not visible to the language server:
> this shows calls in source order, not branches.

The practical version: a method with an `if` and a method without one give you the
same diagram. Fan-out is drawn one action under another rather than as a
fork/join, because a fork claims things run in parallel and all we actually know
is the order the calls are written in. Recursion gets a note saying it wasn't
expanded again, not a loop arrow back up the flow. Depth, external calls and
truncation work exactly as they do for sequence diagrams, and they share the same
two settings, because underneath it is the same walk.

## Use case diagrams, honestly labelled

![A derived use-case view of the corpus folder src/domain: a boundary rectangle holding eight use-case ovals, one stick-figure actor named src/services with an arrow to each of them, and a legend stating that an actor here is a calling module rather than a person and that six scanned callables had no caller outside the boundary](images/use-case-diagram.png)

Right-click a folder and pick **LSP UML: Use Case Diagram (derived)**. The folder
becomes the system boundary. Everything inside it that something outside it
actually calls becomes a use case. The modules doing the calling become the
actors, named after their directory.

That is a genuinely useful picture of a package's surface, and it is not a
requirements diagram. The word *derived* is in the command name for a reason, and
the diagram repeats it in a legend you cannot miss: an actor here is a calling
module, never a person. `src/services` is not a librarian. Nothing in a language
server knows about people, so nothing here pretends to.

The other thing it tells you is what it left out, as a number rather than a
shrug. A method with no caller outside the folder is not drawn, and that is not
the same as saying nobody calls it. Framework entry points, CLI handlers, event
callbacks, anything a runtime reaches by reflection: all of them are called from
somewhere no static call hierarchy can see. So the legend counts them:

> 6 scanned callable(s) had no caller outside the boundary and are not drawn.
> That is not the same as unused.

An arrow carries the number of call sites behind it when there is more than one,
so `x3` means three places you can go and look. Which callables get asked about is
bounded by `lsp-uml.useCase.maxCallerLookups`, and when that bound bites the
legend says how many of how many were scanned. Point it at a folder nothing calls
into and you get the boundary drawn empty with a sentence explaining why, which
is a real answer rather than a failure.

One thing that surprised us and stayed in. Ask about `MediaItem.loanPeriodDays`
and TypeScript reports the call site as reaching `Book.loanPeriodDays` and
`Dvd.loanPeriodDays` as well, because the caller writes `item.loanPeriodDays()`
against the abstract base. All three are shown above. Each one really is a
callable the folder offers that the call can land on, and hiding two of them
would be deciding the polymorphism away on your behalf.

## Rendering to PlantUML

![A PlantUML class diagram of one corpus file, domain/media.ts: three types with full signatures, two generalization arrows, and a partial-data note](images/class-diagram.png)

**LSP UML: Class Diagram** renders the same harvest as PlantUML instead, which is
what you want when the diagram is going into a document or a review. That one is
a single file of the corpus, `domain/media.ts`, with the two generalization
arrows the harvest actually found and the note it always carries about what it
could not see. Diagrams render offline: `@plantuml/core` is bundled into
the extension and runs inside the webview under a strict CSP, so there is no jar
to install, no server to point at, and nothing leaves your machine at any point.

![The PlantUML preview panel with the source pane open beside the rendered diagram, the toolbar reading 80 percent with buttons to hide the source and copy the PlantUML](images/preview-panel.png)

The panel has zoom controls, a source pane and a copy button, and the shot above
has the source open beside the render at 80% so both fit. One panel gets reused,
so re-running a command redraws in place rather than burying you in tabs.
`lsp-uml.defaultRenderer` decides which of the two targets **Class Diagram** and
**Sequence Diagram** open, and it ships as `plantuml`. Set it to `canvas` if you
would rather they landed there; **Open in Canvas** ignores it either way.

## The 3D system view (experimental)

![The 3D system view: eleven types as spheres, relationships as lines, call flow as pulses, with the static-call caveat pinned on screen](images/3d-view.png)

**LSP UML: 3D View (experimental)** draws the same harvest as a starfield.
Spheres are types, sized by member count and coloured by kind. Lines are
relationships. The moving dots are call flow, running from caller to callee.
Drag to orbit, scroll to zoom, click a sphere to open it.

The dots are the part that needs a warning label, and the label stays on screen
the whole time the view is open: they are **static call sites, not observed
execution**. Every APM dashboard on earth uses a moving particle to mean "traffic
is flowing through here right now", and this extension has never run your
program. An edge's weight counts lines of source. A call in a loop counts once. A
call on a branch that never runs counts the same as one on the hot path.

The legend lists line styles for association and dependency as well. Those are
kinds the renderer knows how to draw, waiting for a harvest phase that can
produce them; nothing in the picture is one today.

Experimental means narrower on purpose: no live update, no export, no diagram
session. Re-running the command is the refresh.

## Diagrams that keep up

An open diagram tracks the code it came from. Editing a contributing file marks
it stale straight away. Saving one re-runs the same harvest and pushes the result
into the panel, debounced and serialised so a burst of saves collapses into a
single re-harvest. The canvas keeps your layout across the refresh.

A status bar item shows which of four states the diagram is in (`live`, `stale`,
`refreshing`, `pinned`), and clicking it refreshes. Set `lsp-uml.refreshOnSave`
to `false` if you'd rather diagrams went stale on save and waited to be told.
**LSP UML: Pin / Unpin Diagram** freezes one diagram whatever that setting says,
which is what you want when you're holding a before and after side by side
through a refactor.

## Export

**LSP UML: Export Diagram** writes what is on screen, from either renderer,
through a normal save dialog: SVG (the canvas preserves your layout, dragged
nodes and all), PNG at `lsp-uml.export.pngScale`, or PlantUML source. Saving the
`.puml` has its own command as well, and it proposes the file next to the code it
came from.

Whatever the harvest could not see travels with the export. The partial-data note
is inside the PlantUML, and the canvas draws its caveat block into the SVG. An
exported diagram should not be mistaken for a complete one.

## What these diagrams cannot show

This is the section to read before you rely on any of it. None of it is a bug to
report. These are measured behaviours, and every one of them shows up on the
diagram itself rather than only down here.

**There are no association or dependency edges, at all.** Resolving member types
to boxes is a later harvest phase and it isn't built, so every type honestly
reports its associations as unresolved. A real harvest produces exactly two kinds
of edge: inheritance, and implementation. Both renderers can draw associations
and dependencies, and the 3D legend lists them, because the model has always had
room for them. Nothing fills that room yet.

**Member signatures are labels, not resolved types.** A row reading
`item : MediaItem` is display text. Nothing has resolved `MediaItem` to a type,
so there is no edge to it and no association claim. On TypeScript that text comes
from the hover provider, because tsserver reports an empty `detail` for every
member; other servers fill `detail` themselves and keep their own wording. The
hover pass is capped at 500 lookups per harvest and says so in the diagram when
it runs out. Turn it off with `lsp-uml.signatures` if you would rather not spend
a request per bare member.

**A use-case view shows calling modules, and only the calls it can see.** An
actor is a directory, not a person, and a callable with no caller outside the
boundary is not drawn even though plenty of them are entry points a framework
calls. The view counts what it omitted so the gap is a number you can act on.
Free functions at file scope can never become use cases either, because the
symbol mapping treats them as members of nothing, so a folder written that way
gives you an honest empty answer with the reason named.

**Visibility, `static` and `abstract` are unknown, on every language.** No
provider command reports modifiers, so the harvest records visibility as unknown
rather than guessing it from a naming convention, and both renderers draw no
glyph rather than a wrong one. If you are looking at a UML tool that shows you
`+` and `-`, it either has a parser or it is guessing.

**Inheritance is partial by scope.** There is exactly one route to an edge, which
is to ask a supertype who implements it. So an edge appears only when the
*supertype* is inside the scope you harvested, and a subtype the server names
from outside that scope is dropped rather than drawn as a stub: an endpoint we
did not harvest has no honest name to put on the diagram. Diagram a subclass on
its own and you get the class with no arrow, and the diagram says as much. That
is why every type is stamped as partially harvested, and why the canvas header
always reads *N of N*.

**No control flow, so an activity diagram has no branches in it.** There is no
LSP request that returns a method's `if`s, loops or early returns, and lsp-uml has
no parser to find them with. So the activity view draws the calls in source order
and prints the gap in its own legend rather than filling it with a diamond nobody
has evidence for. Same reason there is no fork/join on fan-out and no loop arrow
on recursion. If you need the branches, the code is the only place they are.

**The 3D view samples.** Call flow is walked from the first 50 callable members
in scope, one level deep, and at most 150 types are drawn. Both bounds are
reported in the view's own caveat list when they bite, so a sparse picture reads
as "the walk stopped here" rather than as "this system makes no calls".

**Java's first minute is misleading.** `redhat.java` defaults to a hybrid launch
mode where a syntax-only server answers document symbols within a second or two,
while the real jdtls is still importing the project in the background. Generate a
diagram in that window and you get every type and no edges. The harvest re-probes
for a few seconds before it gives up, and if nothing has answered by then it says
the server may still be indexing instead of pinning the blame on your code.
Refresh once the import finishes, or set `java.server.launchMode` to `Standard`.

Two smaller ones: a sequence diagram on the canvas cannot be exported (render it
as PlantUML if you need a file), and there are no component diagrams yet.

When a diagram is incomplete the extension says so in three places: a partial-data
note in the diagram itself, caveat badges on the canvas, and the full text of
every run in the **LSP UML** output channel. A popup is reserved for the one case
where the harvest found no types at all, because then there's no diagram to carry
the explanation and your previous one is still on screen.

## Language support

lsp-uml has no parsers, so this is not a list of languages *we* support. It is a
list of language *servers* that were measured, against one eleven-type fixture
domain implemented six times, on VS Code 1.135.0.

| Language | Server | Result |
| --- | --- | --- |
| TypeScript | tsserver (built in) | **Verified.** Every entity and edge, members complete with full signatures from the hover provider. JavaScript rides the same server. |
| Java | jdtls (`redhat.java`) | **Verified**, and the richest row: return types, fields, constructors and enum constants all distinguished. Mind the warm-up. |
| Python | Pylance | **Verified.** Everything answers, but Python has no `interface` and no `enum` declaration, so a `Protocol` draws as a class and realization reads as inheritance. |
| Rust | rust-analyzer | **Verified.** Methods live in `impl` blocks, which the harvest folds back onto the type they implement. All three edges read as implementation, since `MediaItem` and `Notifier` are traits. |
| Go | gopls | **Verified, in a container.** Twelve entities rather than eleven, because `ItemDetails` is the embedded struct standing in for a base class, and `LoanStatus` draws as a class since a named `int` is not an enum to gopls. |
| C# | Roslyn | **Pending.** The row and its expectations are written and light up on the first green CI image run. |

Anything else with a `documentSymbol` provider draws something. A language with
no server at all degrades to an empty but well-formed model, plus a note that
points at the server. Not an error dialog, and not a stack trace.

## Requirements

VS Code `^1.90.0`, and a language extension for whatever you're diagramming. It
has to provide document symbols. Inheritance edges also want an implementation
provider, and sequence diagrams want a call hierarchy provider. TypeScript and
JavaScript work out of the box; everything else needs its usual extension
installed and warmed up.

That's the whole list. The PlantUML engine ships inside this extension and runs
in the webview.

Bugs and requests are welcome as issues on the project's GitLab repository,
wherever your organisation has it hosted. The **LSP UML** output channel holds
the full text of a run and is the single most useful thing to paste into one.

## Commands

| Command | Id |
| --- | --- |
| LSP UML: Class Diagram | `lsp-uml.generateClassDiagram` |
| LSP UML: Sequence Diagram | `lsp-uml.generateSequenceDiagram` |
| LSP UML: Activity Diagram | `lsp-uml.generateActivityDiagram` |
| LSP UML: Use Case Diagram (derived) | `lsp-uml.generateUseCaseDiagram` |
| LSP UML: Open in Canvas | `lsp-uml.openInCanvas` |
| LSP UML: 3D View (experimental) | `lsp-uml.open3dView` |
| LSP UML: Refresh Diagram | `lsp-uml.refreshDiagram` |
| LSP UML: Pin / Unpin Diagram | `lsp-uml.togglePinDiagram` |
| LSP UML: Export Diagram | `lsp-uml.exportDiagram` |
| LSP UML: Save PlantUML Source (.puml) | `lsp-uml.savePlantumlSource` |

## Settings

| Setting | Default | What it does |
| --- | --- | --- |
| `lsp-uml.refreshOnSave` | `true` | Re-harvest and redraw an open diagram when a contributing file is saved. Off marks it `(stale)` instead. |
| `lsp-uml.defaultRenderer` | `plantuml` | Which renderer **Class Diagram** and **Sequence Diagram** open. `canvas` is the other option. **Open in Canvas** ignores it. |
| `lsp-uml.signatures` | `on` | Fill in member signatures from hover text where the symbol provider reports none. Display text only, capped at 500 lookups per harvest. |
| `lsp-uml.useCase.maxCallerLookups` | `200` | How many callables a derived use-case view asks "who calls you?" about, 10 to 2000. Each costs up to two call-hierarchy requests. The cap is never silent: the legend says how many of how many were scanned. |
| `lsp-uml.export.pngScale` | `2` | Resolution multiplier for a PNG export, 1 to 8. Export SVG if you want resolution independence. |
| `lsp-uml.sequence.maxDepth` | `3` | How many levels of outgoing calls a sequence *or activity* diagram expands, 1 to 10. Both are the same walk, so one setting governs both. Calls at the limit are drawn and marked, never dropped. |
| `lsp-uml.sequence.includeExternal` | `false` | Show calls into `node_modules` and the standard library, as `<<external>>` participants on a sequence diagram and as actions on an activity diagram. Off, because `Array.push` buries the collaboration you asked about. The diagram counts what it dropped either way. |

Two bounds are not settings, and are listed here because they shape what you see:
the 3D view walks call flow from the first 50 callable members in scope and draws
at most 150 types.

## About the screenshots

None of them are mock-ups, and none of them are Storybook fixtures. Every model
behind them was harvested by a real language server inside a real VS Code, dumped
to JSON, and rendered through the emitters and the webview bundles this extension
ships (`npm run capture`, then `npm run shoot`). That pipeline is the reason this
page could be checked rather than trusted, and writing it found a bug: on a real
harvest the canvas was throwing, because the model was carrying the language
server's own range objects and they do not survive the trip into a webview. Fixed
in 0.3.1.

All of them are the same test corpus: an eleven-type lending-library domain,
written once per language and frozen, which is small enough to read on a page and
public enough to check. The Java figure is that corpus harvested by jdtls in the
profile the compatibility matrix runs in, because a picture of a second language
needs that language's server actually running.

What is chosen rather than captured is the *scope*. Every figure is one folder or
one file harvested whole, or one call walk from one cursor position, and the
scope was picked so that the picture is readable at the width this page is read
at. Nothing is cropped, retouched or rearranged, and no diagram was made tidier
by leaving something out of it: what the server answered for that scope is what
is on screen, arrows and gaps and caveat badges included.

## Development

Clone the repository, `npm install`, `npm run build`, then <kbd>F5</kbd> for an
Extension Development Host. The contributor guide, the architecture notes and the
decision records all live in the repository.

## License

MIT, see `LICENSE`.
