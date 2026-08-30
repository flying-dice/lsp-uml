# LSP UML

Generate UML **class** and **sequence** diagrams from whatever language server
VS Code already has running. No per-language parser, no Java runtime, no
PlantUML server, no network call.

## The insight

Your language server already understands your code. It knows every class,
member, supertype, implementor and call site — that is what powers the outline
view, "Go to Implementation" and the call-hierarchy panel. lsp-uml never parses
a line of source: it asks VS Code's built-in **provider commands** for what the
server already knows, maps the answers into a small **language-neutral UML IR**
that absorbs each server's quirks, and hands that IR to a renderer. One
pipeline, every language — and a hard ceiling that the extension is honest
about: **where a language server exposes less, the diagram shows less, and says
so rather than guessing.**

Architecture and the reasoning behind each layer: `docs/02-architecture.md` and
`decisions/`.

## Quick start

1. Install the extension (or `code --install-extension lsp-uml-0.2.0.vsix`).
2. Open the project you want to diagram and let its language server warm up —
   lsp-uml draws what the server can answer *right now*, so give jdtls or
   rust-analyzer a moment to finish indexing.
3. Put the cursor in a file and run **LSP UML: Class Diagram** from the command
   palette, or right-click in the editor and pick **Class Diagram**.
4. A diagram opens beside your editor. Save the file and it redraws itself.

The full walkthrough — every interaction, and what to do when a diagram comes
back empty — is `docs/13-user-guide.md`.

## The three diagrams

| Diagram | How you get it | Renderer |
| --- | --- | --- |
| **Class diagram** | **LSP UML: Class Diagram** — palette, editor context menu, or the Explorer context menu on a **file or folder** | PlantUML preview, or the canvas if `lsp-uml.defaultRenderer` is `canvas` |
| **Class diagram, interactively** | **LSP UML: Open in Canvas** — palette or editor context menu | Always the interactive canvas |
| **Sequence diagram** | **LSP UML: Sequence Diagram**, with the cursor inside a function or method | PlantUML preview, or the canvas if `lsp-uml.defaultRenderer` is `canvas` |

A folder harvest runs under a cancellable progress notification and stops at 500
files, recording the truncation in the diagram's note.

### The PlantUML preview

The diagram is rendered offline by a bundled PlantUML engine (`@plantuml/core`)
running inside the webview under a strict CSP. The panel has zoom in / out /
reset, a **Show source** pane, and **Copy PlantUML source**. One panel is reused,
so re-running a command retitles and redraws in place.

### The interactive canvas

A Svelte + svelte-flow webview laid out by **elkjs** in a worker, themed from
your VS Code colours:

- **Pan and zoom** the graph; nodes you drag stay where you put them.
- **Click a type's header** to jump to its declaration; **click a member row**
  to jump to that member's declaration.
- **▸ / ▾** collapses and expands a type's member compartment.
- **＋ (Expand Related Types)** harvests the file that type lives in and merges
  the result into the canvas — the way you grow a diagram outward from one class.
- A header bar counts the types and relationships on screen and badges every
  caveat the harvest recorded; incompletely harvested types carry their own
  `partial` badge.

Sequence diagrams stay on PlantUML: the canvas draws entity boxes and
relationship edges from a `UmlModel`, and a call graph is a different model
(`decisions/08-sequence-call-model.md`).

### The 3D system view (experimental)

**LSP UML: 3D View (experimental)** draws the same harvest as a starfield —
types as spheres sized by member count, relationships as lines, and calls between
them as pulses flowing from caller to callee — with a permanent on-screen caveat
that those pulses are **static call sites, not observed runtime traffic**. The
layout is seeded, so the same code always produces the same picture. See
`docs/14-3d-view.md`.

## Live update

An open diagram tracks the code it came from. Editing a contributing file marks
the diagram **stale** immediately; saving one re-runs the *same* harvest and
pushes the result into the open panel — debounced, and serialised so a burst of
saves collapses into one re-harvest. The canvas keeps your layout across the
refresh.

A status-bar item shows which of the four states the diagram is in — `LSP UML:
live`, `stale`, `refreshing`, or `pinned` — and clicking it refreshes. The panel
title carries the same news as a `(stale)` or `(pinned)` suffix.

- Turn `lsp-uml.refreshOnSave` off and diagrams go stale on save instead of
  redrawing, waiting for **LSP UML: Refresh Diagram**.
- **LSP UML: Pin / Unpin Diagram** freezes *one* diagram whatever the setting
  says — useful when you want a before-and-after while you refactor.

## Export

**LSP UML: Export Diagram** (also a button on the diagram tab) writes what is on
screen, from **either** renderer, through a normal save dialog:

| Format | What you get |
| --- | --- |
| **SVG** | The diagram as vector art. From the canvas it preserves your layout, dragged nodes included. |
| **PNG** | The same picture rasterised at `lsp-uml.export.pngScale` (2× by default). |
| **PlantUML source (.puml)** | The diagram as portable text. Also its own command, **LSP UML: Save PlantUML Source (.puml)**, which proposes the file *next to* the code it came from. |

Whatever the harvest could not see travels with the export: the `Partial data`
note is inside the PlantUML, and the canvas's SVG draws its own caveat block and
badges the incomplete types. An exported diagram is never mistaken for a
complete picture.

## Commands

| Command | Id |
| --- | --- |
| LSP UML: Class Diagram | `lsp-uml.generateClassDiagram` |
| LSP UML: Sequence Diagram | `lsp-uml.generateSequenceDiagram` |
| LSP UML: Open in Canvas | `lsp-uml.openInCanvas` |
| LSP UML: Refresh Diagram | `lsp-uml.refreshDiagram` |
| LSP UML: Pin / Unpin Diagram | `lsp-uml.togglePinDiagram` |
| LSP UML: Export Diagram | `lsp-uml.exportDiagram` |
| LSP UML: Save PlantUML Source (.puml) | `lsp-uml.savePlantumlSource` |

## Settings

| Setting | Type | Default | What it does |
| --- | --- | --- | --- |
| `lsp-uml.refreshOnSave` | boolean | `true` | Re-harvest and re-render an open diagram when a contributing file is saved. Off means the diagram is marked `(stale)` and waits for **Refresh Diagram**. Pinning overrides this for one diagram. |
| `lsp-uml.defaultRenderer` | `plantuml` \| `canvas` | `plantuml` | Which render target **Class Diagram** and **Sequence Diagram** open. **Open in Canvas** ignores it. On the canvas a sequence diagram is interactive: click a message to jump to the call site, click `＋` on a call the walk stopped at to harvest deeper in place. |
| `lsp-uml.signatures` | `on` \| `off` | `on` | Fill in member signatures (parameters and return types) from the language server's hover text where the symbol provider reports none — which on TypeScript is every member. Display text only; never parsed for types or relationships. One hover request per bare member, capped at 500 per diagram. |
| `lsp-uml.export.pngScale` | number 1–8 | `2` | Resolution multiplier for a PNG export. Export SVG instead if you want resolution independence. |
| `lsp-uml.sequence.maxDepth` | integer 1–10 | `3` | How many levels of outgoing calls a sequence diagram expands. Calls at the limit are still drawn, marked truncated — never silently dropped. |
| `lsp-uml.sequence.includeExternal` | boolean | `false` | Show calls into code outside the workspace (`lib.es5.d.ts`, `node_modules`, the standard library) as `<<external>>` participants. Off by default, because `Array.push` buries the collaboration you asked about. |

## Language support

lsp-uml has no parsers, so this is not a list of languages *we* support — it is a
list of languages whose **servers** were measured, against one eleven-type
fixture domain implemented six times. Summary of `docs/10-language-matrix.md`:

| Language | Server | Result |
| --- | --- | --- |
| **TypeScript** | tsserver (built in) | **Verified.** All entities and edges, members complete with full signatures — read from the hover provider, because tsserver's `DocumentSymbol.detail` is always empty. JavaScript rides the same server and is not separately measured. |
| **Java** | jdtls (`redhat.java`) | **Verified, richest row.** Members carry return types; fields, constructors and enum constants are all distinguished. See the warm-up caveat below. |
| **Python** | Pylance (`ms-python.python`) | **Verified.** Everything answers — but Python has no `interface` and no `enum` declaration, so a `Protocol` is drawn as a class and realization edges read as inheritance. |
| **Rust** | rust-analyzer | **Verified, degraded.** Structs come back as fields only: methods live in `impl` blocks the harvest walks past, and trait edges resolve to those `impl` blocks rather than to the type. A Rust class diagram is currently a field list (card 22). |
| **Go** | gopls | **Measured in a container, one known issue.** All twelve entities with exact kinds and member types; gopls answers implementations in *both* directions, so every relationship currently appears twice, once reversed (card 24). |
| **C#** | Roslyn (`ms-dotnettools.csharp`) | **Pending.** The row and its expectations are written; it lights up on the first green CI image run. |

Anything else with a `documentSymbol` provider draws *something*. A language with
no server at all degrades to an empty, well-formed model plus a note that blames
the server — never an error dialog or a stack trace.

Read `docs/10-language-matrix.md` for the measured numbers, the per-server
findings, and how to reproduce them.

## Honest limitations

Each of these is a measured behaviour, not a bug to report:

| Limitation | Why |
| --- | --- |
| **Member signatures are labels, not resolved types** | A row reading `item : MediaItem` is display text. Nothing has resolved `MediaItem` to a type, so there is no edge to it and no `associations` claim — that is harvest phase 3, and it is unbuilt. On TypeScript the text comes from the *hover* provider, because tsserver's `DocumentSymbol.detail` is always empty; every other server fills `detail` itself and keeps its own wording. Turn it off with `lsp-uml.signatures` if you would rather not spend one hover request per bare member. |
| **Visibility, `static` and `abstract` are unknown** | No provider command reports modifiers. Members show as `unknown` visibility rather than a guess inferred from a name. |
| **Inheritance is partial by scope** | There is one route to an edge — ask a supertype for its implementors — so an edge appears only when the *supertype* is inside the harvested scope. Diagram a subclass on its own and you get the class with no arrow, and the diagram says so. Every entity is therefore stamped `inheritance: partial`. |
| **No association or dependency edges** | Harvest phase 3 (typed associations from semantic tokens and definitions) is unbuilt. Every entity honestly reports `associations: none`. |
| **A sequence diagram on the canvas cannot be exported** | `exportSvg.ts` serialises a class graph, and a sequence layout is not one. Render it as PlantUML to export it as SVG, PNG or `.puml`. |
| **No component diagrams** | Roadmap — `boards/project-backlog/18-component-diagram-from-workspace-symbols.md`. |
| **A sequence diagram is static call data** | Message order follows the order calls appear in the source; conditionals and loops are not shown, and the diagram carries a note saying so. Recursion is drawn as an annotated self-message, not expanded. |
| **Java's first minute lies** | `redhat.java` defaults to a Hybrid launch mode where a syntax-only server answers document symbols while the real jdtls imports the project. A Java diagram generated too early shows every type and no inheritance (card 21). Wait for the import to finish, or set `java.server.launchMode` to `Standard`. |
| **Folder harvests stop at 500 files** | A hard cap so a large workspace cannot hang the editor; the truncation is recorded in the diagram note. |

When a diagram is incomplete the extension says so in three places: a
`Partial data` note inside the diagram (caveat badges on the canvas), the full
text of every run in the **LSP UML** output channel (*View → Output → LSP UML*),
and a warning notification reserved for the case where the harvest found no types
at all — because then there is no diagram to carry the explanation, and your
previous diagram is left on screen.

## Requirements

- VS Code `^1.90.0`.
- A language extension for the code you are diagramming, providing **document
  symbols** and — for inheritance edges — an **implementation provider**, and for
  sequence diagrams a **call-hierarchy provider**. TypeScript and JavaScript work
  out of the box; other languages need their usual extension installed and warmed
  up.
- Nothing else. The PlantUML engine ships inside the extension and runs in the
  webview: no Java runtime, no server, no internet access at any point.

## Development

```bash
npm install
npm run build              # bundles src/ + the canvas, and the PlantUML engine into out/media/
npm run watch              # same, incremental
npm run typecheck          # tsc + svelte-check
npm run lint               # includes the architectural boundary rules
npm test                   # unit tests (vitest)
npm run test:integration   # a real VS Code host against corpus/typescript
npm run test:matrix        # every language server this machine happens to have
npm run conformance        # every language, each in its own Docker image
npm run package            # writes lsp-uml-<version>.vsix to the repo root
```

Press <kbd>F5</kbd> to launch an Extension Development Host. `npm run build` must
have run at least once, or the preview has no engine to load.

`npm run conformance [lang…]` needs **only Docker** — no JDK, no Go toolchain, no
.NET SDK. `.devcontainer/<lang>/devcontainer.json` opens those same images
interactively, so "works in my devcontainer" and "passes CI" cannot drift apart.
The pipeline is `.gitlab-ci.yml`, documented in `docs/12-ci.md`.

## Roadmap

The backlog is in the repository, as cards: `boards/project-backlog/`. Landed for
0.2.0: sequence diagrams (17), the interactive canvas (09/10/23), live update
(08), export (11), the language matrix (12) and containerized CI (13). Next up:
component diagrams (18), Rust `impl` blocks (22), the gopls edge duplication
(24), and the jdtls warm-up ladder (21). Architectural choices are recorded in
`decisions/`.

## License

MIT — see `LICENSE`.
