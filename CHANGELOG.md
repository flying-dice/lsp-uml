# Changelog

All notable changes to this extension are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project
adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

Nothing yet. The roadmap lives in `boards/project-backlog/`.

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
