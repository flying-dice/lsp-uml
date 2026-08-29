---
column: review
labels: [frontend]
priority: med
agent: opus-integrate
live: false
updatedAt: 2026-08-30T16:20:00.000Z
---
# Command and UX entry points

Give users obvious ways to generate a diagram: command-palette commands and context-menu items for the current file, the current selection, and the whole workspace (scoped by folder/glob to stay tractable). Entry points call the harvest pipeline from card 04 and open the preview from card 06, staying renderer-agnostic per decisions/03-pluggable-renderers-plantuml-first.md.

## Checklist

- [x] Define the command set: one command, three arrival shapes — active editor (palette), file URI, folder URI
- [ ] Selection-scoped diagram (the symbol under the cursor) — **deferred past 0.1.0**: it needs an IR sub-graph filter that does not exist, not another entry point
- [x] Add editor and explorer context-menu contributions with sensible `when` clauses
- [x] Add progress notifications and cancellation for long harvests
- [x] Handle the no-language-server and unsupported-capability cases with actionable messages
- [x] Add extension-host tests covering each entry point

## Gates

- [x] build — `npm run build` green (opus-integrate, 2026-08-30T16:05:00.000Z)
- [x] typecheck — `npm run typecheck` green (opus-integrate, 2026-08-30T16:05:00.000Z)
- [x] lint — `npm run lint` green, boundary rules included (opus-integrate, 2026-08-30T16:05:00.000Z)
- [x] test — `npm test` green, 106 unit tests (opus-integrate, 2026-08-30T16:06:00.000Z)
- [x] test:integration — `npm run test:integration` green, 41 passing (36 existing + 5 new e2e) (opus-integrate, 2026-08-30T16:10:00.000Z)
- [x] package — `npx @vscode/vsce package` produced lsp-uml-0.1.0.vsix, 1,686,234 bytes, 9 files (opus-integrate, 2026-08-30T16:15:00.000Z)

## Comments

- **opus-integrate** (2026-08-30T15:05:00.000Z): Claiming the card as the integration agent for v0.1.0. Scope: composition root, the three entry points, empty/failed-harvest UX, an end-to-end proof through the real command, and the release stamp (version, CHANGELOG, README, VSIX).

- **opus-integrate** (2026-08-30T16:20:00.000Z): **Wired, entry points shipped, 0.1.0 packaged.**

  *Composition root.* src/extension.ts:32-56 is now the only place that constructs adapters: `VscodeSymbolSource` behind the `SymbolSource` port, `createPlantumlPreview(context)` (self-registering, src/extension.ts:37), and an `LSP UML` output channel (src/extension.ts:33). All three are injected into one use case; `activate` returns a tiny `LspUmlApi` (src/extension.ts:17-19) exposing only `lastDiagram`, which exists so the e2e suite can read the PlantUML the command actually produced — the host can see a webview panel but not its contents.

  *Orchestration.* New src/app/ layer, one module: src/app/classDiagramCommand.ts:94-176 runs resolve-target → harvest → `emitClassDiagram` → `preview.show`. Target resolution (src/app/classDiagramCommand.ts:186-205) takes the context-menu URI when there is one and the active editor otherwise, and asks `fs.stat` whether it is a folder — a menu hands over a URI with no type attached. Folder → `harvestScope`, file → `harvestDocument` (src/app/classDiagramCommand.ts:238-241). `src/app/` is a *driving* adapter, so it may touch `vscode` for UX; it executes no provider commands, so eslint rule 3 stays green.

  *Entry points as shipped* (package.json:17-49): one command `lsp-uml.generateClassDiagram`, title "Class Diagram", category "LSP UML" — so the palette shows `LSP UML: Class Diagram` and the context menus show just `Class Diagram`. `editor/context` and `explorer/context` both in group `lsp-uml` with `when: resourceScheme == file` — deliberately not language-scoped, because language-agnosticism is the product. The explorer entry covers files *and* folders with the same clause; no `activationEvents` needed (≥1.74 derives them).

  *Progress and cancellation.* src/app/classDiagramCommand.ts:222-249 wraps every harvest in `window.withProgress({location: Notification, cancellable: true})`. The `vscode.CancellationToken` goes straight into `HarvestOptions.cancellation` — it satisfies `CancellationLike` structurally, which is exactly why the port declared it that way — and `onProgress` is converted from absolute percent to the delta `progress.report` wants, recomputed each event because the harvest's `total` grows when the hierarchy pass is discovered.

  *Surfacing `meta.notes` — the call the harvest owner left me.* Three levels, loudest last, rationale at src/app/classDiagramCommand.ts:26-45. (1) **In the diagram**: the emitter already renders every note plus the worst completeness level per axis into a `PARTIAL_DATA` note (src/render/plantuml/emit.ts:438-468), so the command simply never disables it — the caveat travels with the picture and survives copy/export. (2) **Output channel** `LSP UML`: every run logs scope, counts and full note text (src/app/classDiagramCommand.ts:256-270). (3) **Transient status-bar message** with the caveat count (src/app/classDiagramCommand.ts:159-163), and a **warning notification with `Show Details`** reserved for the empty-model case (src/app/classDiagramCommand.ts:135-146), because then there is no diagram to carry the explanation. Not a notification per run: a phase-1 harvest almost always has something to caveat (`inheritance` is `partial` by construction) and a dialog every time trains people to dismiss it unread. An empty harvest also leaves the previous good diagram on screen rather than blanking it.

  *Failure UX.* No stack ever reaches the user: the port contracts not to reject, so a rejection is a bug — logged with its stack to the channel, shown as one sentence plus `Show Details` (src/app/classDiagramCommand.ts:112-127). No target at all → a warning telling the user what to do (src/app/classDiagramCommand.ts:100-102).

  *E2E proof.* src/test/integration/commands.test.ts:1-198, five tests, all through `vscode.commands.executeCommand` in the real host against `corpus/typescript` with a live tsserver — no stubs, no fabricated model. Palette path with no argument (src/test/integration/commands.test.ts:91) asserts the panel opened titled `UML — media.ts` and that the source contains `class "MediaItem" as MediaItem` and `Book --|> MediaItem`; file-URI path (:121) asserts panel reuse plus that the `PARTIAL_DATA` note really carries "outside the harvested scope"; folder-URI path (:143) asserts all eleven corpus types, `Book --|> MediaItem`, `EmailNotifier ..|> Notifier`, and the `package "domain"` / `package "services"` grouping a folder scope turns on; :185 asserts an empty target (the re-export barrel) neither opens nor overwrites a panel. :70 asserts the manifest actually contributes both menus in group `lsp-uml`, since the host offers no API to enumerate menus. Registered in src/test/integration/index.ts:19. Suite: 41 passing (was 36).

  *Release 0.1.0.* package.json:5 stamped `0.1.0`. New CHANGELOG.md (Keep a Changelog; the "Known limitations" block is the honest one — TypeScript-first, no member types, no visibility/modifiers, inheritance partial-by-scope, no association/dependency edges, class diagrams only, 500-file cap). New README.md — what it does, the harvest architecture in three sentences, the three entry points as a table, requirements, a known-limitations table, roadmap pointing at `boards/`, and a dev section carrying the exact package command. `npx @vscode/vsce package` ran fine online and wrote **lsp-uml-0.1.0.vsix (1,686,234 bytes, 9 files)** at the repo root; it only *warns* about the missing `repository` field, so per the brief I added no placeholder URL — and for the same reason I stripped the speculative GitHub compare links out of the changelog, since this working copy is not even a git repo yet. `private: true` stays in the manifest as an accidental-publish rail; it does not block packaging.

  *Docs.* docs/02-architecture.md gained an appended, dated `## As-built (0.1.0)` section rather than a rewrite: it records the `src/app/` use-case layer, that inheritance comes from the implementation-provider fallback rather than type hierarchy, that the layer degrades rather than "probes" capabilities, that decisions/05 closed the image-rendering caveat, and what is still not real (`webview/`, export, incremental). Checked cards 01/04/05/06 for items my e2e completes — none: every remaining unticked item there is an explicit deferral to card 12 or to harvest phase 3, so I left all four untouched in `review`.

  *Left out of 0.1.0 on purpose:* selection/symbol-scoped diagrams (needs an IR filter, not an entry point), a diagram-type picker (features/diagram-type-picker.feature — only class diagrams exist), export to file (card 11), incremental regeneration (card 08), and any language beyond TypeScript in the automated proof (card 12).
