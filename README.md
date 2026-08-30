# LSP UML

Generate UML class diagrams from whatever language server VS Code already has
running. No per-language parser, no Java, no PlantUML server, no network.

## How it works

lsp-uml asks VS Code's built-in **provider commands** — the same ones that power
"Go to Implementation" and the outline view — for the symbols and hierarchy of
the code you point at, so the language server you already have is the only
parser involved. It maps those answers into a small **language-neutral UML IR**
that absorbs every server quirk, and hands that IR to a **renderer**, which in
v0.1.0 emits PlantUML rendered offline inside a webview panel. The consequence
is the design's whole point: where a language server exposes less, the diagram
shows less — and says so, rather than guessing.

See `docs/02-architecture.md` for the full picture and `decisions/` for why each
layer is shaped the way it is.

## Usage

Three entry points, all running the same command
(`lsp-uml.generateClassDiagram`):

| Where | What you get |
| --- | --- |
| **Command palette** → `LSP UML: Class Diagram` | A diagram of the **active editor's file**. |
| **Editor context menu** → `Class Diagram` | A diagram of the **file you right-clicked in**. |
| **Explorer context menu** → `Class Diagram` | A diagram of the **file or folder** you right-clicked. A folder is harvested recursively under a cancellable progress notification. |

The diagram opens in a PlantUML preview beside your editor. One panel is reused,
so re-running the command retitles and re-renders in place. The panel offers
zoom, fit-to-view, a toggleable PlantUML source pane, and copy-to-clipboard.

Set **`lsp-uml.defaultRenderer`** to `canvas` to have the same command open the
interactive canvas instead. `LSP UML: Open in Canvas` always opens the canvas
whatever the setting says, and sequence diagrams are always PlantUML — the
canvas draws class models, not call graphs.

### Taking a diagram with you

`LSP UML: Export Diagram` (also a button on the diagram tab) writes what is on
screen, from either renderer, through a normal save dialog:

| Format | What you get |
| --- | --- |
| **SVG** | The rendered diagram as vector art. From the canvas it preserves your layout, dragged nodes included. |
| **PNG** | The same picture rasterised, at `lsp-uml.export.pngScale` (default 2×). |
| **PlantUML source (.puml)** | The diagram as portable text. Also on its own command, `LSP UML: Save PlantUML Source (.puml)`, which proposes the file *next to* the code it came from. |

Whatever the harvest could not see travels with the export: the `Partial data`
note is inside the PlantUML, and the canvas's SVG draws its own caveat block and
badges the incomplete types — so an exported diagram is never mistaken for a
complete picture.

### When a diagram is incomplete

It usually is, and the extension is loud about it in three places:

1. **In the diagram** — a `Partial data` note listing every caveat the harvest
   recorded (a truncated scope, a supertype outside scope, a server that never
   woke up).
2. **In the `LSP UML` output channel** — the full text of every run, with entity
   and relationship counts. Open it from the status-bar hint or from
   *View → Output → LSP UML*.
3. **As a notification** — only when the harvest found no types at all, since
   there is then no diagram to carry the explanation. Your previous diagram is
   left on screen.

## Requirements

- VS Code `^1.90.0`.
- A language extension for the code you are diagramming that provides
  **document symbols** and, for inheritance edges, an **implementation
  provider**. TypeScript and JavaScript work out of the box with VS Code's
  built-in support; other languages need their usual extension installed and
  warmed up (open the project first, so the server has indexed it).
- Nothing else. The PlantUML engine ships inside the extension and runs in the
  webview; no Java runtime, no server, no internet access.

## Known limitations (v0.1.0)

| Limitation | Why |
| --- | --- |
| TypeScript-first | The pipeline is language-agnostic, but only tsserver is validated end to end so far (card 12 adds the matrix). |
| No member types or signatures | tsserver returns an empty `detail` for document symbols; scraping hover text would mean writing a parser. |
| No visibility / `static` / `abstract` | No provider command reports modifiers. Members show as `unknown` visibility rather than a guess. |
| Inheritance is partial by scope | tsserver has no type-hierarchy provider, so edges come from asking a supertype for its implementors — an edge appears only when the supertype is in scope. |
| No association or dependency edges | Harvest phases 2 and 3 (call hierarchy, typed associations) are not implemented. |
| No component diagrams | Component diagrams are roadmap (card 18). Class and sequence diagrams ship, in the PlantUML preview and — for class diagrams — on the interactive canvas. |
| The canvas has no sequence renderer | It draws entity boxes and relationship edges from the UML IR; a call graph is a different model (`decisions/08`), so sequence diagrams stay PlantUML. |
| Folder harvests stop at 500 files | A hard cap so a big workspace cannot hang the editor; the truncation is recorded in the diagram note. |

`CHANGELOG.md` carries the same list with the release notes.

## Roadmap

The backlog is in the repository, as cards: `boards/project-backlog/`. The
interactive svelte-flow canvas (cards 09–10, 23), incremental regeneration
(card 08) and diagram export (card 11) have landed; the multi-language test
matrix (card 12) and component diagrams (card 18) are next. Architectural
choices are recorded in `decisions/`.

## Development

```bash
npm install
npm run build          # bundles src/ and copies the PlantUML engine into out/media/
npm run watch          # same, incremental
npm run typecheck
npm run lint           # includes the architectural boundary rules
npm test               # unit tests (vitest)
npm run test:integration   # real VS Code host against corpus/typescript
```

Press <kbd>F5</kbd> to launch an Extension Development Host. `npm run build`
must have run at least once, or the preview has no engine to load.

Package a VSIX (packaging only — this repo never publishes):

```bash
npx @vscode/vsce package
```

That writes `lsp-uml-<version>.vsix` to the repository root.

## License

MIT — see `LICENSE`.
