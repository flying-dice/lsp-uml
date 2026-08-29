---
name: ddd-hexagonal
description: >-
  Structure lsp-uml as a DDD hexagon: the UML IR and the LSP→IR mapping are the
  core domain; VS Code provider commands are driven adapters behind a symbol-
  source port in src/harvest/; PlantUML and the svelte-flow canvas are adapters
  behind a renderer port; the extension host (src/extension.ts) and the webview
  are delivery mechanisms. ALWAYS use this skill when adding a module, adapter,
  renderer, or port, moving logic between layers, or answering "where does this
  code live?". Trigger on any mention of harvest, IR, renderer, port, adapter,
  hexagonal, DDD, webview bridge, or composition root. NOTE: the source layout
  here is PLANNED — no code exists until the product owner green-lights
  scaffolding (boards/project-backlog/03).
---

# ddd-hexagonal

The module graph IS the architecture. Every type wears its layer in the folder
that owns it, and the dependency direction is enforced by lint (import-boundary
rules, once the workspace is scaffolded) and by review until then. This file is
the rulebook for this repo (a VS Code extension: TypeScript, extension host +
Svelte webview). See decisions/01 for the harvest strategy, decisions/02 for
the IR, decisions/03–04 for the renderers. All `src/`/`webview/` paths below
are the PLANNED layout — do not create them before the green light.

## The shape

```
        driving (in)                              driven (out)
  VS Code commands ──┐                      ┌─ src/harvest/
  (palette, context  │      src/ir/         │    VS Code provider commands
   menus, CodeLens)  │   UML model + the   ◀┼─   (executeDocumentSymbolProvider,
                     ├──▶ LSP→IR mapping    │    type/call hierarchy, references)
  canvas webview ────┘   nodes, edges,      │    behind the SymbolSource port
  (via the typed         IDs, locations     └─ renderers, behind RendererPort:
   message bridge)          ▼                     src/render/plantuml/
                     owns: model, ports,          webview/canvas/ (svelte-flow)
                     error vocabulary

  composition root — the ONLY file that sees concrete adapter types:
    src/extension.ts (activate())
  It wires harvest → IR → renderers, registers commands, owns webview
  lifecycle and the host side of the message bridge.
```

Dependencies point inward only: `extension.ts → adapters (harvest, render,
webview host glue) → src/ir/`. The IR imports nothing from `vscode`, from
`src/harvest/`, or from any renderer. Renderers consume the IR ONLY — never
raw LSP data, never `vscode` symbol types. The webview never imports `vscode`;
it speaks to the host exclusively through the typed message bridge. IR code
must run under bare `vitest` on any host with zero VS Code in the loop.

## Naming

| Layer | Path (planned) | Rule |
| --- | --- | --- |
| Core domain | `src/ir/` | the UML model (types, members, relationships, stable IDs, source locations) + the pure LSP-shape→IR mapping; plain TS, no `vscode` import ever |
| Driven adapter: symbols | `src/harvest/` | the ONLY place that executes VS Code provider commands; implements the `SymbolSource` port; named for the technology, not the domain |
| Driven adapter: renderers | `src/render/plantuml/`, `webview/canvas/` | each implements `RendererPort` over the IR; one folder per rendering technology |
| Delivery / composition | `src/extension.ts` | activation, command registration, webview panel + message bridge host side; nothing else constructs an adapter |
| Webview app | `webview/canvas/` | Svelte + svelte-flow + shadcn-svelte; talks to the host only through typed bridge messages |

A new renderer is a new folder implementing the existing renderer port — not a
fork of the IR, and not a reader of harvest output.

## Ports

- **Driving ports** are what delivery calls: an interface exported from
  `src/ir/` (e.g. `DiagramBuilder` — "give me the UML model for this
  symbol/file/workspace"). Commands and the bridge call the interface, never a
  concrete harvester.
- **Driven ports** are what the domain needs from the world, declared beside
  the model in `src/ir/`:

  ```ts
  // src/ir/ports.ts (planned)
  export interface SymbolSource {
    documentSymbols(uri: DocUri, token: CancelToken): Promise<HarvestResult<SymbolTree>>;
    typeHierarchy(at: Location, token: CancelToken): Promise<HarvestResult<HierarchyGraph>>;
  }
  export interface RendererPort {
    render(model: UmlModel): RenderResult;
  }
  ```

  Each port owns a **domain error vocabulary** — a discriminated union, not a
  thrown `Error` grab-bag:

  ```ts
  export type HarvestError =
    | { kind: 'no-provider'; language: string }   // language server offers no such provider
    | { kind: 'cancelled' }
    | { kind: 'stale-document' }
    | { kind: 'unexpected'; detail: string };
  export type HarvestResult<T> = { ok: true; value: T } | { ok: false; error: HarvestError };
  ```

  Callers `switch` on `error.kind` exhaustively (with a `never` check, no
  `default:`). Adapters map platform failures INTO the vocabulary — the domain
  never sees a rejected `executeCommand` promise, a `vscode.CancellationError`,
  or a PlantUML process exit code. A port that returns bare `Promise<T>` and
  lets platform rejections fly is a defect: it re-opens the boundary the
  vocabulary exists to close.
- **`throw` is for bugs only** — an exhaustiveness violation, a broken
  invariant, always with a named invariant comment at the site. Anything a
  user, a language server, or timing can cause (no server running, still
  indexing, empty file, cancelled request) is expected — put it in the
  vocabulary.
- **Absence is not failure.** A provider that legitimately returns nothing
  (`[]`, `undefined`) maps to an empty tree or `null`, not an error case. An
  empty diagram is an ordinary answer.
- **Keep the core synchronous and port-free where it can be.** The LSP→IR
  mapping, relationship inference, stable-ID derivation, and IR diffing are
  pure functions over plain data — no `async`, no injection, testable by
  calling them with fixtures. Only the ports that genuinely await (provider
  commands, a PlantUML server) are `async`.
- **The webview bridge is a port too**: one shared TS module of typed message
  definitions (host→webview and webview→host discriminated unions), imported
  by both sides. No ad-hoc `postMessage({ type: '...' })` string literals; the
  payloads that cross are IR and view-state types, never `vscode` types.
- Wiring is plain constructor/parameter injection from `activate()`. No
  service locator, no module-level singleton holding an adapter.

## Composition root duties (and ONLY its duties)

- Instantiate concrete adapters (the provider-command symbol source, the
  PlantUML renderer, the canvas panel) and inject them into the driving ports.
- Register commands, menus, and activation events; own extension lifecycle
  and disposables.
- Own the webview panel: creation, HTML, CSP, retention, and the host side of
  the message bridge — dispatching typed messages to ports and back.
- Top-level error reporting (output channel / notifications), mapping
  vocabulary errors to user-facing messages.
- Nothing else. Symbol mapping, relationship inference, and diagram text
  emission do not live in `extension.ts`; if the root grows a decision, it
  belongs in `src/ir/`.

## Tests per layer

| Layer | Test style |
| --- | --- |
| `src/ir/` | plain vitest, ZERO VS Code mocks — feed captured provider-command fixtures in, assert IR out; assert error vocabulary cases, stable-ID stability, diff behaviour |
| `src/harvest/` | @vscode/test-electron integration tests against a real language server where cheap; otherwise contract-test the MAPPING — feed the platform failure in, assert the vocabulary case out |
| `src/render/plantuml/` | vitest snapshot/golden tests: IR fixture in, PlantUML text out; no jar/server in unit tests |
| `webview/canvas/` | component tests over FAKE bridge messages (an in-memory bridge implementing the typed message contract); no extension host in the loop |
| `src/extension.ts` | stays thin enough that the smoke test is activation under @vscode/test-electron |

An IR or renderer change that needs the extension host to test is a signal the
logic is in the wrong layer.

## Adding things — the recipes

- **New renderer** (Mermaid, DOT, an image exporter): a new folder implementing
  `RendererPort` over the IR, wired in `activate()` — one line, nothing else
  moves. If the rendering path itself is a real choice (jar vs. server vs.
  WASM), that is a `decisions/NN-slug.md` (status: Proposed) FIRST.
- **New symbol capability** (call hierarchy, references-as-dependencies):
  extend `src/harvest/` and the `SymbolSource` port together; the IR gains the
  concept language-neutrally; renderers pick it up from the IR. Do not start a
  second provider-command adapter.
- **New delivery surface** (a CodeLens, a tree view, an export command): it
  calls the existing driving ports; no domain change.
- **New bounded concept in the IR** (e.g. packages/namespaces as first-class
  nodes): model + vocabulary + fixtures in `src/ir/`, then adapters catch up.
  Record a decision if the boundary is debatable.

## Smells → fixes

| Smell | Fix |
| --- | --- |
| `import * as vscode` (or any `vscode` type) in `src/ir/`, `src/render/*`, or `webview/` | move the concern behind a port in `src/harvest/` or the bridge; map to IR/domain types at the boundary |
| `executeCommand('vscode.execute…Provider')` outside `src/harvest/` | harvest is the only place that touches provider commands |
| a renderer reading `DocumentSymbol`/hierarchy items or importing from `src/harvest/` | renderers consume the IR only — extend the IR if it's missing something |
| business rule (relationship inference, ID derivation, visibility mapping) in `extension.ts`, a renderer, or a Svelte component | push it into `src/ir/` as a pure function |
| a port returning bare `Promise<T>` with platform rejections escaping | give it the `HarvestResult`/vocabulary shape — known failures belong in the signature |
| `catch (e) {}` or a blanket `catch` at a port call site | the vocabulary is a closed union — `switch` on `kind` with a `never` check |
| untyped `postMessage` string literals in webview or host | both sides import the shared typed message module |
| a concrete adapter constructed anywhere but `src/extension.ts` | inject the port |
| `utils/`, `helpers/`, `common/` grab-bag module | it's hiding a layer — name the layer or inline it |
| an IR type that only exists to please one renderer | it's that renderer's DTO — keep it in the renderer and map at the boundary |

## The enforcement

Once the workspace is scaffolded, **lint is the primary boundary**: ESLint
import-boundary rules (or dependency-cruiser) fail the build when `src/ir/`,
`src/render/*`, or `webview/` imports `vscode` or `src/harvest/` — not a
warning, not a review comment. The webview's separate tsconfig (no `@types/
vscode`) makes the compiler a second wall. Choosing that tooling is part of
the scaffolding card and gets its own decision record.

Until then, the enforcement is this file plus review: `change-review` and
`clean-code-review` treat a boundary crossing as blocking, and every planning
artifact (cards, decisions, docs) is written against these layer names so the
first line of code lands in the right place. When a change genuinely needs to
break one of these rules, that's a decision record (`decisions/`), not a
drive-by.
