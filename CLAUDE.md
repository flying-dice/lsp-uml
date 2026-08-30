# lsp-uml

A VS Code extension that harvests information from the **active language server** (via VS Code's built-in provider commands — documentSymbol, type/call hierarchy, references) and turns it into UML diagrams. Language-agnostic by design.

**Architecture:** LSP harvest layer → language-neutral UML IR → pluggable renderers. Renderer #1 is PlantUML; renderer #2 is a rich canvas webview (Svelte + svelte-flow + shadcn-svelte). See `docs/02-architecture.md` and `decisions/01`–`04`.

## Project state

**Shipped: v0.2.0 (2026-08-30) — class + sequence diagrams, interactive canvas, live update, export; six-language conformance suite (TS/Java/Python verified, Rust degraded, Go issue card 24, C# pending CI).** Open bugs live on the board (cards 21/22/24). The repo root *is* the extension package: `npm run build | watch | typecheck | lint | test | test:integration | test:matrix | conformance | package`. `conformance` runs each language row inside its own Docker image (`ci/docker/`, `decisions/11`) so no developer needs a JDK, Go or .NET installed; `conformance:run` is the command *inside* the container and is the same line CI runs. `package` is `vsce package` — the .vsix. CI runs exactly those scripts and nothing else: `.gitlab-ci.yml`, documented in `docs/12-ci.md`. Real code lives in `src/extension.ts` (composition root), `src/ir/` (the UML IR — see `docs/07-ir-reference.md`), `src/harvest/`, and `src/render/plantuml/`. `webview/canvas/` is the Svelte + svelte-flow canvas app (card 09 scaffold — see `docs/11-canvas-architecture.md`), built by `npm run build` alongside the extension and talking to the host only through `src/canvasBridge/`.

**Carve-out (product-owner approved, 2026-08-29):** `corpus/` holds per-language test fixture projects (mirrored library-lending domain — see `docs/06-test-corpus.md`). It is test *data* for validating language servers, exempt from the no-bootstrapping gate. Never add a per-language parser — where a language server exposes less, diagrams show less (zero-parser rule). What each server actually yields from those fixtures is measured by `npm run test:matrix` and published in `docs/10-language-matrix.md`.

## How work happens

- **RepoDoc workflow** (`.claude/skills/repodoc-workflow/SKILL.md`): work is tracked as cards in `boards/project-backlog/`; journal progress in each card's `## Comments` with `path:line` refs; humans pull cards from `backlog` and move `review → done`.
- **Decision-first:** significant technical choices get a `decisions/NN-slug.md` (status: `Proposed`) *before* implementation. Known open decisions: PlantUML rendering path (jar/server/WASM), canvas auto-layout, IR versioning.
- **Tech-lead mode:** set the outline in the main session, delegate authoring/implementation to subagents with precise briefs; keep the main context clean.
- **Copy desk (mandatory):** no Claude agent drafts public-facing prose — README, user guide, listings, release notes, captions all go through `.claude/skills/copy-desk/SKILL.md`: brief the copy processor (google antigravity via `agy`) with intent/audience/tone + a fact sheet, validate the returned copy claim-by-claim, amend via the same channel. See `decisions/19-copy-desk-process.md`.

## Hard boundaries (enforced in review)

1. Renderers consume **only the UML IR** — never raw LSP data.
2. Only the harvest layer (`src/harvest/`, planned) touches VS Code provider commands.
3. The webview talks to the extension host **only** through the typed message bridge.
4. **`src/app/` is the use-case layer** — one module per user gesture, owning the *sequence* of a gesture and nothing else. It may import `vscode` (progress, notifications, the active editor, settings — all UX), the driven-side **ports** and the IR from `src/ir/`, the delivery panels (`src/preview/`, `src/canvas/`, `src/three/`) through their barrels, and the renderers' **emitters** (`src/render`'s `emitClassDiagram` / `emitSequenceDiagram`). It must **not** import `src/harvest/` concretes — a use case states the contract (`src/ir/ports.ts`) and the composition root decides which adapter satisfies it — nor reach past `src/render`'s barrel into an emitter's internals, nor import anything from `webview/`, which is a different bundle on the other side of the bridge. It constructs no adapters: `src/extension.ts` does that and injects them.

Boundaries 1, 2 and the no-harvest-concretes half of 4 are now enforced by lint (`npm run lint`) — see the rule-by-rule note at the top of `eslint.config.mjs` for exactly what the checks catch and what they cannot.

See `.claude/skills/ddd-hexagonal/SKILL.md` for the full ports-and-adapters mapping, and the other skills in `.claude/skills/` for review/commit discipline.
