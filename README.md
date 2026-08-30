# LSP UML

LSP UML draws UML class, sequence, activity and use case diagrams from the language server VS Code already has running.

The outline view, "Go to Implementation" and the call hierarchy panel are all fed by a language server that has already parsed and resolved the project. LSP UML asks that same server the same questions through VS Code's built-in provider commands, maps the answers into a small language-neutral model, and draws the model. A *harvest* is one pass of that questioning over a scope you pick: a file, or a folder. Because everything goes through the provider commands, one code path covers TypeScript, Java, Python, Go, Rust and anything else you have a language extension for.

A harvest finds the types, their members with full signatures, and inheritance and implementation edges. It does **not** find association or dependency edges. Resolving a member label such as `catalog : Catalog` into an arrow between two boxes is a later harvest phase that is not built. A diagram states on the diagram itself that the rest is missing.

- **No external runtimes**: It needs no per-language parser, no Java runtime and no PlantUML server, and it makes no network call. PlantUML rendering happens offline inside the webview from a bundled engine and nothing leaves the machine.
- **One code path across languages**: A language server does the language-specific work, so there is nothing per-language in this extension to fall behind.
- **Live and interactive**: Diagrams re-harvest when a contributing file is saved, nodes can be clicked to jump to the declaration, and a `＋` button on a node grows the diagram outward one file at a time.

![Interactive dark themed canvas showing a header bar reading 11 types, 3 relationships, 1 caveat, and 11 of 11 types are partially harvested, eleven class boxes with partial badges and ＋ buttons, full member signatures on every row including checkout(member: Member, itemId: string, today: Date..., stereotypes «enumeration» LoanStatus and «interface» Notifier, two hollow-triangle inheritance arrows from Book and Dvd up to MediaItem, and one dashed implementation arrow from EmailNotifier up to Notifier](images/canvas.png)

The image shows one harvest of a small TypeScript project, a lending-library domain that this project keeps as its frozen test corpus, drawn on the interactive canvas. Every box and every row in it came back from tsserver through the same provider commands the outline view uses. The header bar counts what is on screen and badges what the harvest could not see.

## Quick start

1. Download the `.vsix` attached to the release, then install it from the Extensions view using **Install from VSIX...** in the view's `...` menu, or from a terminal with `code --install-extension` followed by the path to the file.
2. Open the project you want to diagram and give its language server a moment to finish indexing. Diagrams are drawn from what the server can answer right now, so a cold jdtls or rust-analyzer needs to finish indexing first.
3. Put the cursor in a source file and run **LSP UML: Open in Canvas** from the command palette, or right-click in the editor and pick it from the **LSP-UML** submenu.
4. The canvas opens beside your editor. Save the file and it redraws.

Right-clicking a folder in the Explorer does the same for everything inside it, under a cancellable progress notification, stopping at 500 files.

> [!TIP]
> If a diagram comes back empty or thin, open the **LSP UML** output channel (View, then Output, then pick **LSP UML** from the dropdown). It carries the full text of every run: the scope, the entity and relationship counts, and every note the harvest recorded. The usual cause is a language server that had not finished indexing.

## The canvas

The canvas is a Svelte and svelte-flow webview, laid out by elkjs in a web worker. It is themed from your VS Code colours and follows theme changes live.

Click a type's header to jump to its declaration, or click a member row to jump to that member. `▸`/`▾` folds a type's member compartment away. Nodes you drag stay where you put them, including across a refresh; only newly added nodes go through layout.

`＋`, in the corner of every node, harvests the file that type lives in and merges the result into what is already on screen. Start from the one class you care about, press `＋` on whatever it touches, and grow the diagram outward from there.

The header bar keeps a running count of types and relationships and badges every caveat. On the picture at the top of the page the header reads *eleven of eleven types are partially harvested*, and it will read the same on your code until association edges exist. That count reports completeness data; it is not a warning about your project.

![The canvas, dark themed. Header bar reading 11 types, 3 relationships, 1 caveat, and 11 of 11 types are partially harvested. Eleven Java class boxes, each with a partial badge and a ＋ button. Java parameter, field and return types on member rows, including an Optional of Loan return type and a field mapping String to a type parameter. A generic Repository box named with its type parameter. Stereotypes «enumeration» on LoanStatus and «interface» on Notifier. Two hollow-triangle inheritance arrows from Book and Dvd up to MediaItem, and one dashed implementation arrow from EmailNotifier up to Notifier.](images/java-canvas.png)

That picture is the same lending-library domain written in Java and harvested through jdtls. It and the picture at the top of the page came out of a single code path pointed at two different servers.

The difference between the two is where the member text comes from. jdtls fills in each symbol's own signature detail, so `checkout(Member, String, LocalDate) : Optional<Loan>` and `items Map<String, T> items` arrive in the same answer that produced the boxes. tsserver reports an empty detail for every member, so the TypeScript rows at the top of the page were fetched from the hover provider instead, one request per member. The rows look the same on screen and arrive by different routes.

`Repository<T>` keeps its type parameter because that is the name jdtls gives the class, and the harvest has no parser to tidy a name with.

You can point the canvas at a whole tree instead of a single folder. A tree of a couple of hundred types comes back as a couple of hundred boxes squeezed onto one screen at a zoom where no member row is readable, which is what the `＋` button is for. Sequence diagrams work on the canvas too, and there they are clickable: a message takes you to the call site, and `＋` on a call the walk stopped at harvests deeper without regenerating the diagram.

## Sequence diagrams

![PlantUML sequence diagram titled LendingService.checkout showing seven participant boxes, seven numbered messages in source order, an activation bar on Catalog, a static call sites note, and a footer note recording four omitted external calls](images/sequence-diagram.png)

Put the cursor inside a function or method and run **LSP UML: Sequence Diagram**. There is no Explorer entry for it, because a folder has no cursor in it. The call hierarchy provider hands over the outgoing calls; LSP UML walks them three levels deep by default and draws what it found. The depth comes from `lsp-uml.sequence.maxDepth`, default `3`, range 1 to 10. Participants are lifelines resolved to the owning type, declared in first-use order rather than sorted. Wherever the walk stopped, the diagram marks the spot and the reason: depth limit, recursion, or a hop into code outside the workspace. A call at the depth limit is still drawn and marked as truncated; it is never silently dropped.

Calls into code outside your workspace are left out by default, because `Date.setDate` and `Array.push` bury the collaboration you asked about. They are counted rather than hidden: the footer of the first picture is the diagram counting the four it dropped and naming the setting that brings them back (`lsp-uml.sequence.includeExternal`).

Message order is source order. There are no conditionals and no loops in the diagram, because static call data has none, and every sequence diagram carries a note saying so. It maps what can call what; it is not an execution trace.

![Interactive dark-themed canvas sequence diagram with a header bar, seven lifelines, seven numbered messages in source order, and a nested activation bar from Catalog to Repository](images/sequence-canvas.png)

Set `lsp-uml.defaultRenderer` to `canvas` and the walk opens on the canvas instead, as a live diagram. The second picture is the same walk as the first: the same seven lifelines and the same seven messages in source order, with activation bars showing what is still running while `Catalog.find` goes on to `Repository.get`. Click a message to land on the call site, and click a participant header to open that type's declaration. Nothing in this particular walk was cut short. The header counts seven participants, seven messages, depth 3, and two caveats: the standing note about static call order, and the four calls into code outside the workspace that it left out.

Where a walk *is* cut short, that message carries a `＋ expand` button that picks the walk back up from that call and merges the result in place, leaving the rest of the diagram, your scroll position and your zoom where they were.

## Activity diagrams

![PlantUML activity diagram titled LendingService.checkout showing actions in source order: Catalog.find(), a partition box labelled Catalog containing Repository.get(), MediaItem.loanPeriodDays(), Loan.Loan(), Member.addLoan(), Notifier.notify(), MediaItem.describe(), and a legend box](images/activity-diagram.png)

**LSP UML: Activity Diagram** runs from the same cursor position as the sequence command and walks the same calls, then lays them out as a flow you read top to bottom: a start node, an action per call in source order, a stop node. Each action names the callee and its owner, for example `Catalog.find()` and `Member.addLoan()`. Each call the walk expanded gets a partition box named after the entity whose code is running inside it. In the picture, the `Catalog` box is `Catalog.find` doing its work and `Repository.get` is what it did. The boxes nest as deep as the walk went.

`checkout` has an `if` in it and an early return, and neither is in the picture. A language server will tell you what a method declares and what it calls, and nothing at all about branches. There is no request that returns a method's conditionals or loops, and LSP UML has no parser to find them with, so drawing a decision diamond would mean making one up. Every activity diagram carries this in its legend, verbatim, whether or not the code branches:

> Conditional logic is not visible to the language server:
> this shows calls in source order, not branches.

The practical consequence: a method with an `if` and a method without one produce the same diagram. Fan-out is drawn one action under another rather than as a fork or join, because a fork claims things run in parallel and all the walk knows is the order the calls are written in. Recursion gets a note saying the callee was not expanded again, rather than a loop arrow back up the flow. Depth, external calls and truncation work exactly as they do for sequence diagrams, and the two views share the same two settings, `lsp-uml.sequence.maxDepth` and `lsp-uml.sequence.includeExternal`, because underneath it is the same walk. There is no separate activity setting. The activity view renders to the PlantUML preview only; `lsp-uml.defaultRenderer` does not steer it, because there is no canvas layout for it to steer to.

## Use case diagrams

![PlantUML use-case diagram showing a derived use-case view of the folder src/domain, with a boundary rectangle labelled src/domain, eight use-case ovals, actor src/services, and a legend box](images/use-case-diagram.png)

Right-click a folder in the Explorer and pick **LSP UML: Use Case Diagram (derived)**. The command palette works too and uses the folder your active editor is in, while right-clicking a file widens to that file's folder. The system boundary is the folder you pointed at, with nothing inferred about where a module begins. A use case is a callable inside the folder that receives a call from outside it, found by asking the language server's incoming-call provider about each one. An actor is a calling module: the directory the caller's file lives in, named relative to your workspace root, such as `src/services`; callers outside the workspace collapse into one `external` actor.

*Derived* in the command title is literal. This is not a requirements diagram and it never invents a human actor, drawing a measurable fact about your code in use-case notation instead. The diagram repeats this in a legend on every view: an actor here is a calling module, never a person; `src/services` is a directory, not a librarian. Visibility is never guessed because the symbol provider carries no modifiers, so "public" is not knowable. Every callable member is asked about and the evidence decides: a private method cannot be called from outside the folder, so it produces no link and never appears. That is why the wording is "receives calls from outside" rather than "public API".

Only members of types are candidates. A folder written as free functions at file scope has no use cases this way, because the symbol mapping treats a top-level function as a member of nothing; you get an honest empty answer naming that reason. A callable with no caller outside the folder is not drawn, and that is not the same as unused: framework entry points, CLI handlers, event callbacks and anything a runtime reaches by reflection are all called from somewhere no static call hierarchy can see. The view prints the size of the set it is not drawing, verbatim:

> 6 scanned callable(s) had no caller outside the boundary and are not drawn.
> That is not the same as unused.

A link carries its call-site count when there is more than one: `x3` on an arrow means three places in that module you can go and look at, while an unlabelled arrow means one. How many callables get asked about is bounded by `lsp-uml.useCase.maxCallerLookups`, default `200`, range 10 to 2000. When that bound bites, the legend says how many of how many callables were scanned. Visiting them in a stable order makes a capped run reproducible. Point it at a folder nothing calls into and you get the boundary drawn empty with a sentence explaining why, which is a real answer rather than a failure.

## Rendering to PlantUML

![PlantUML class diagram titled domain/media.ts with Book, Dvd and MediaItem class boxes, generalization arrows, and a partial-data note](images/class-diagram.png)

**LSP UML: Class Diagram** renders the same harvest as PlantUML instead of on the canvas, for when the diagram is going into a document or a review. The picture is a single file of the test corpus, `domain/media.ts`, with the two generalization arrows the harvest actually found and the standing note about what it could not see. Diagrams render offline: `@plantuml/core` is bundled into the extension and runs inside the webview under a strict content security policy. There is no jar to install, no server to point at, and nothing leaves your machine at any point.

![PlantUML preview panel with the source pane open beside the rendered diagram, toolbar buttons, and generated PlantUML text](images/preview-panel.png)

The panel has zoom controls, a source pane and a copy button. The picture has the source open beside the render at 80% so both fit. One panel of each kind is reused, so re-running a command redraws in place instead of opening another tab. `lsp-uml.defaultRenderer` decides which of the two targets **LSP UML: Class Diagram** and **LSP UML: Sequence Diagram** open. It ships as `plantuml`; set it to `canvas` if you would rather they landed there. **LSP UML: Open in Canvas** ignores the setting either way, because you named the target.

## The 3D system view (experimental)

![Dark three-dimensional scene with eleven labelled wireframe spheres, connecting lines with small glowing dots, and legend panels.](images/3d-view.png)

**LSP UML: 3D View (experimental)** harvests the same scope a class diagram does, makes a bounded second pass over the call-hierarchy provider, and draws the result in space. Spheres are types, sized by member count and coloured by kind. A wireframe sphere is a type whose harvest was incomplete, or a type that was referenced but never harvested. Lines are relationships. Drag to orbit, scroll to zoom, right-drag to pan. Click a sphere to select it and open its declaration; selecting dims everything that does not touch it. Escape clears the selection and Space pauses the animation.

The glowing dots represent call flow running from caller to callee, with higher density where more places in the source call across an edge. These pulses are **static call sites, not observed execution**, and a panel saying so stays on screen the whole time the view is open. A moving particle normally means traffic is flowing through here right now, as on an application performance dashboard, and this extension has never run your program. An edge's weight counts lines of source, so a call inside a loop counts once and a call on a branch that never runs counts the same as one on the hot path.

Experimental means narrower than the other two renderers: it does not live-update, it does not export, `lsp-uml.defaultRenderer` does not steer it, and it needs WebGL. Re-running the command is the refresh. The call pass is bounded: the first 50 callable members in scope, walked one level each, and at most 150 types are drawn. When either cap bites, or when the server has no call hierarchy at all, the caveats panel says so, so an empty-looking picture reads as "the walk stopped" rather than "nothing calls anything".

## Diagrams that keep up

An open diagram tracks the code it came from. Editing a contributing file marks the diagram stale straight away, because code stops matching the moment it is typed, not when it is saved. The same harvest re-runs when a contributing file is saved, pushing the result into the open panel. Saves are debounced and serialised, so a burst of saves collapses into one re-harvest. The canvas keeps your layout across the refresh. Saving an unrelated file changes nothing, while a folder-scoped diagram also picks up brand-new files created inside its scope. An empty or failed re-harvest never replaces a good diagram: the last good picture stays on screen and the session goes stale with the reason attached.

| Status bar | Meaning |
| --- | --- |
| `live` | up to date with the code it was generated from. |
| `refreshing` | a re-harvest is in flight. |
| `stale` | the code has changed since this diagram was generated. |
| `pinned` | saves will not refresh this diagram. |

The status-bar item is visible only while a diagram is open, and clicking it refreshes. The panel title carries the same thing as a `(stale)` or `(pinned)` suffix. Set `lsp-uml.refreshOnSave` to `false` and diagrams go stale on save instead of redrawing, waiting for **LSP UML: Refresh Diagram**, which is also a toolbar button on the diagram tab. **LSP UML: Pin / Unpin Diagram** freezes one diagram whatever that setting says, which is how you hold a "before" picture beside a refactor. Unpinning catches it up in exactly one refresh.

## Export

**LSP UML: Export Diagram** writes what is on screen, from either renderer, through a normal save dialog. The active tab decides which renderer is exported. Three formats are available: SVG, which from the canvas preserves your layout including dragged nodes; PNG, rasterised at `lsp-uml.export.pngScale`, so the two formats can never disagree; and PlantUML source. The canvas SVG is redrawn rather than screenshotted, so it opens in ordinary vector tools. Interaction affordances such as the collapse caret, the `＋` button and the selection ring are left out, because they are not part of the diagram. Colours are baked in: an export made in a light theme is a light picture. Saving the PlantUML source has its own command, **LSP UML: Save PlantUML Source (.puml)**, and it proposes the file next to the code it came from. A sequence diagram on the canvas cannot be exported yet; render it as PlantUML if you need a file.

The caveats travel with the export. The PlantUML carries its partial-data note; the canvas SVG draws its own caveat block and keeps the per-node `partial` badges. An exported diagram should not be mistaken for a complete one.

## Language support

LSP UML has no parsers, so this table lists language *servers* rather than languages. Each row was measured against one eleven-type fixture domain, implemented six times, on VS Code 1.135.0. It is not a list of languages that are supported; it is a list of servers that were measured, and of what they gave up.

| Language | Server | Result |
| --- | --- | --- |
| TypeScript | tsserver (built in) | **VERIFIED**. Eleven of eleven entities with exact kinds, all three edges, and complete members, while JavaScript rides the same server. Member signatures come from the hover provider, because tsserver reports an empty detail for every member. |
| Java | jdtls (`redhat.java`) | **VERIFIED**. The richest row: fields, methods, constructors and enum constants are all distinguished, and return types arrive in the symbol answer itself. Mind the warm-up. |
| Python | Pylance | **VERIFIED**. Everything answers, but Python has no `interface` and no `enum` declaration. A `Protocol` comes back as a class and a realization edge is drawn as inheritance. |
| Rust | rust-analyzer | **VERIFIED**. Methods live in `impl` blocks, which the harvest folds back onto the type they implement. All three edges read as implementation, because `MediaItem` and `Notifier` are traits. |
| Go | gopls | **VERIFIED, in a container**. Twelve entities rather than eleven, because `ItemDetails` is the embedded struct standing in for a base class. `LoanStatus` comes back as a class, since a named `int` is not an enum to gopls. |
| C# | Roslyn LSP (`ms-dotnettools.csharp`) | **UNVERIFIED**. Not measured, as installing without a .NET SDK on the test machine would report "no symbols" as though the server were at fault. The row's expectations are written down and light up on a machine that has the toolchain. |

> [!IMPORTANT]
> `redhat.java` defaults to a hybrid launch mode. A syntax-only server answers document symbols in about 1.3 seconds, while the real jdtls imports the project in the background, which takes minutes. Generate a diagram inside that window and you get every type and no inheritance edges. The harvest re-probes for a few seconds before giving up, and if nothing has answered by then the note says the server may still be indexing rather than making a claim about your code. Wait for the import to finish and run **LSP UML: Refresh Diagram**, or set `"java.server.launchMode": "Standard"` in your settings so the server answers nothing until it can answer everything.

Anything else with a document-symbol provider draws something. A language with no server at all produces an empty but well-formed model, plus a note that points at the server, rather than an error dialog or a stack trace.

## What these diagrams cannot show

These boundaries are properties of drawing UML from a language server rather than from a parser. Every one of them also shows up on the diagram itself, not only here.

| Boundary | What you get | Why |
| --- | --- | --- |
| Association and dependency edges | None, at all. A real harvest produces exactly two kinds of edge, inheritance and implementation, and every type reports its associations as unresolved. | Resolving a member label such as `item : MediaItem` into an arrow between two boxes is an unbuilt later harvest phase. Both renderers can already draw associations and dependencies, and the 3D legend lists them because the model has room for them, but nothing fills that room yet. |
| Member signatures | Display text on a row, for example `item : MediaItem`. | Nothing has resolved `MediaItem` to a type, so there is no edge to it and no association claim. On TypeScript the text comes from the hover provider (costing about 1.7 ms per member, capped at 500 lookups per harvest, and configurable via `lsp-uml.signatures`) because tsserver reports an empty detail, while other servers fill the detail themselves and keep their own wording. |
| Visibility, `static` and `abstract` | No `+`, `-` or `#` glyph on any member, on any language, and visibility recorded as unknown. | No provider command reports modifiers, so the harvest does not guess them from a naming convention and both renderers draw no glyph rather than a wrong one. A UML tool that shows you `+` and `-` either has a parser or is guessing. |
| Inheritance edges | Partial by scope. Diagram a subclass on its own and you get the class with no arrow. | An edge appears only when the *supertype* is inside the scope you harvested, because the harvest discovers edges by asking a supertype who implements it. A subtype named from outside that scope is dropped rather than drawn as a stub, leaving every type stamped as partially harvested and the canvas header reading *N of N*. |
| Control flow | No decision diamonds, no fork or join on fan-out, and no loop arrow on recursion. An activity diagram is the calls in source order. | There is no request that returns a method's conditionals, loops or early returns, and there is no parser here to find them with, so a diamond would be a claim with no evidence behind either half of it. The activity legend prints the gap instead. If you need the branches, the code is the only place they are. |
| 3D view sampling | Call flow walked from the first 50 callable members in scope, one level deep, and at most 150 types drawn. | One full harvest plus an unbounded call pass would cost hundreds of round trips. Both bounds are reported in the view's own caveat list when they bite, so a sparse picture reads as "the walk stopped here" rather than as "this system makes no calls". |

When a diagram is incomplete the extension says so in three places: a partial-data note inside the diagram, caveat badges on the canvas, and the full text of every run in the **LSP UML** output channel. A notification is reserved for the one case where the harvest found no types at all, because then there is no diagram to carry the explanation, and your previous diagram is left on screen.

## Requirements

VS Code `^1.90.0` and a language extension that provides document symbols are required for whatever you are diagramming. TypeScript and JavaScript work with no extra extension. Everything else needs its usual language extension installed and warmed up.

Inheritance edges also want an implementation provider, and sequence, activity and use case diagrams want a call hierarchy provider. Nothing else is needed: the PlantUML engine ships inside this extension and runs in the webview.

Bugs and requests are welcome as issues on the project's GitLab repository, wherever your organisation hosts it. The **LSP UML** output channel holds the full text of a run and is the single most useful thing to attach to an issue.

## Commands

The table below lists every command and its identifier; the same entries appear under an **LSP-UML** submenu on the editor and Explorer context menus.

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
| `lsp-uml.refreshOnSave` | `true` | Re-harvests and redraws an open diagram when a file it was generated from is saved. Setting this to off marks the diagram `(stale)` instead until refreshed with **LSP UML: Refresh Diagram**. Pinning one diagram overrides this setting for that diagram only. |
| `lsp-uml.defaultRenderer` | `plantuml` | Selects the render target opened by **LSP UML: Class Diagram** and **LSP UML: Sequence Diagram**, choosing between `plantuml` and `canvas`. **LSP UML: Open in Canvas** always opens the canvas regardless of this setting. |
| `lsp-uml.signatures` | `on` | Fills in member signatures from language server hover text when the symbol provider reports none, which occurs for every member in TypeScript. Each bare member costs one hover request, capped at 500 per diagram. Set `off` on a slow server or a very large scope. |
| `lsp-uml.useCase.maxCallerLookups` | `200` | Sets how many callables a derived use-case view queries for callers before stopping, from 10 to 2000. Each callable costs up to two call-hierarchy requests. The diagram legend reports how many of how many callables were scanned. |
| `lsp-uml.export.pngScale` | `2` | Sets the resolution multiplier for a PNG export, from 1 to 8. An image exported at `2` is legible on a high-DPI display. Export SVG instead if you want resolution independence. |
| `lsp-uml.sequence.maxDepth` | `3` | Sets how many levels of outgoing calls a sequence *or activity* diagram expands, from 1 to 10. Calls at the limit are drawn and marked as truncated rather than dropped. Both views use the same walk, so one setting governs both. |
| `lsp-uml.sequence.includeExternal` | `false` | Shows calls into code outside the workspace as `<<external>>` participants on a sequence diagram and as actions on an activity diagram. Off by default because calls such as `Date.setDate` and `Array.push` bury the requested collaboration. The diagram counts dropped calls either way. |

Two bounds are not settings and are listed here because they shape what you see. The 3D view walks call flow from the first 50 callable members in scope and draws at most 150 types.

## Development

The repository is not publicly reachable, so there is no clone command to quote here.
With a working copy checked out, run `npm install`, then `npm run build`, then press `F5` in VS Code for an Extension Development Host.

## License

MIT. The full text is in the `LICENSE` file in the repository.
