# Canvas architecture

The interactive canvas is the second render target (decisions/04). This page
covers the *scaffold* delivered by
`boards/project-backlog/09-canvas-webview-scaffold.md`: how it is built, how the
two halves talk, what the CSP allows, and what card 10 adds on top. For the
diagram semantics themselves, see `docs/07-ir-reference.md` — the canvas
consumes the UML IR and nothing else.

## The shape

```
                       src/canvasBridge/protocol.ts
                  (shared source: types + guards, no vscode, no DOM)
                              ▲               ▲
                              │               │
  extension host              │               │            webview
  ────────────────            │               │            ───────
  src/app/canvasCommand.ts    │               │   webview/canvas/src/bridge.ts
        │ harvests            │               │            │
        ▼                     │               │            ▼
  src/canvas/canvasPanel.ts ──┘               └──── webview/canvas/src/state.ts
        │  createWebviewPanel                              │  reduce()
        ▼                                                  ▼
  src/canvas/html.ts  ──── writes ────►  out/media/canvas/{canvas.js,canvas.css}
     (nonce + CSP shell)                   built by webview/canvas/build.mjs
```

Three rules hold this together, and all three are lint-enforced
(`eslint.config.mjs`):

1. `webview/**` and `src/canvasBridge/**` may not import `vscode`.
2. Neither may import from `src/harvest/**` — the canvas consumes the IR.
3. All host↔webview traffic goes through `src/canvasBridge/protocol.ts`.

## Build pipeline

`npm run build` builds both halves. `esbuild.mjs` bundles the extension host as
before and then calls `buildCanvas()` from `webview/canvas/build.mjs`, so
`--production` and `--watch` mean the same thing for both.

| Script | What it does |
| --- | --- |
| `npm run build` | extension host **and** canvas, one shot |
| `npm run watch` | both, in watch mode |
| `npm run build:canvas` / `npm run watch:canvas` | the canvas alone |
| `npm run typecheck` | `tsc --noEmit` (host) **and** `svelte-check` (canvas) |
| `npm test` | vitest over `src/**` and `webview/**` pure logic |

The canvas build is two passes producing two fixed filenames:

1. **`@tailwindcss/cli`** compiles `webview/canvas/src/app.css` →
   `out/media/canvas/canvas.css`. Tailwind v4 is CSS-first, so there is no
   `tailwind.config.js`: the `@theme`, `@source` and `@layer` directives live in
   `app.css`. svelte-flow's own stylesheet is `@import`ed there, into a layer
   declared *before* Tailwind's, so our utilities still win.
2. **esbuild + `esbuild-svelte`** bundles `webview/canvas/src/main.ts` →
   `out/media/canvas/canvas.js`, one ES module, no code splitting, no dynamic
   imports. ~270 KB minified.

Assets land under `out/media/` because `.vscodeignore` ships `out/` but excludes
`node_modules/**` — the same reason the PlantUML engine lives there.

### Why esbuild rather than Vite

Decision 04 assumed Vite. We did not use it, for a version reason rather than a
philosophical one: current Vite (8.x) needs `@sveltejs/vite-plugin-svelte` 7,
whose peer range is `vite ^8`, while this repo's vitest 2 depends on `vite ^5`.
Adopting Vite meant either pinning it three majors back (5.4 +
vite-plugin-svelte 4.0.4) or upgrading vitest across the whole repo. We need
exactly one thing from a webview bundler — "compile this Svelte app into one
self-contained JS file and one CSS file" — and esbuild is already this repo's
bundler, already has the watch story, and `esbuild-svelte` peers cleanly with
everything installed. Revisit if the canvas ever wants HMR or route splitting.

### Pinned versions

| Package | Version | Why pinned exactly |
| --- | --- | --- |
| `svelte` | 5.57.0 | runes mode; `@xyflow/svelte` peers on `^5.25.0` |
| `@xyflow/svelte` | 1.6.5 | Svelte-5-native post-1.0 rewrite (decision 04) |
| `tailwindcss` / `@tailwindcss/cli` | 4.3.3 | CSS-first v4, matching shadcn-svelte |
| `esbuild-svelte` | 0.9.5 | peers `esbuild >=0.17`, `svelte <6` |
| `svelte-check` | 4.7.6 | the canvas half of `npm run typecheck` |
| `clsx` / `tailwind-merge` | 2.1.1 / 3.3.1 | the vendored shadcn `cn()` helper |

`elkjs` is **not** installed yet — it arrives with card 10 (decision 06).

### Dev loop

```
npm run watch          # both halves
# or, canvas only:
npm run watch:canvas
```

A webview does not hot-reload: VS Code caches `webview.html`. After a rebuild,
run **Developer: Reload Webviews** from the command palette in the Extension
Development Host (or just close and reopen the canvas). Host-side changes still
need **Developer: Reload Window**.

## Bridge protocol

`src/canvasBridge/protocol.ts` — one file, imported by both sides, `vscode`-free
so it compiles into the CommonJS host bundle, the browser bundle, and bare
vitest. Every message carries `protocolVersion` (currently `1`) and both guards
reject a mismatch.

**Host → webview** (`isCanvasInbound`)

| Message | Payload | Notes |
| --- | --- | --- |
| `model` | `{ model: UmlModel, revision: number }` | `revision` is monotonic; the webview drops anything not strictly newer |
| `theme` | `{ kind: 'light' \| 'dark' \| 'high-contrast' \| 'high-contrast-light' }` | mapped from `vscode.ColorThemeKind` |

**Webview → host** (`isCanvasOutbound`)

| Message | Payload | Handled by |
| --- | --- | --- |
| `ready` | — | the panel replies with `theme` then `model` |
| `revealLocation` | `{ location: SourceLocation }` | opens the document at the range in `ViewColumn.One` |
| `stateChanged` | `{ state: { viewport?, selectedEntityId? } }` | webview-side persistence only; the host keeps no copy |

Messages are built through constructors (`modelMessage`, `readyMessage`, …) so
the version stamp cannot be forgotten at a new call site.

**Validation is asymmetric on purpose.** Webview → host is the real trust
boundary — `revealLocation` makes the host open a file — so it is validated
field by field, down to `line`/`character` being finite numbers. Host → webview
is a shape check only: `model` is a `UmlModel` the host just built, and
deep-validating a few thousand entities on every delivery would cost more than
it could catch.

### Lifecycle

`retainContextWhenHidden` is **off**. Unlike the PlantUML preview — which bakes
its source into `webview.html` and has to rewrite that HTML when a hidden panel
returns stale — the canvas HTML is a constant shell and the model only ever
arrives over the bridge. So there is exactly one delivery path: the app posts
`ready`, and the panel answers with the current theme and the current model.
First open, reveal-after-hide and reload all take it.

Viewport and selection survive a hide through `getState`/`setState`. A restore
that does not match the expected shape (an older build's blob) is discarded
rather than trusted — the canvas must still boot.

## CSP posture

`src/canvas/html.ts` writes `default-src 'none'` plus:

```
img-src    <cspSource> data:
font-src   <cspSource>
style-src  <cspSource> 'unsafe-inline'
script-src 'nonce-…'
```

- **No remote origin appears anywhere**, and there is **no `connect-src`** — the
  page cannot reach the network at all.
- `script-src` is the nonce and nothing else. The bundle is self-contained, so
  unlike the preview it needs neither `<cspSource>` (no ES-module sub-imports)
  nor `'wasm-unsafe-eval'` (no WebAssembly).
- **The one concession is `'unsafe-inline'` in `style-src`**, and it is
  unavoidable: svelte-flow positions every node and the viewport with inline
  `style="transform: …"` attributes, which CSP counts as inline styles. Without
  it the graph renders as a pile of nodes at 0,0. Svelte components are compiled
  with `css: 'injected'`, which also produces nonce-less `<style>` elements.
  Note this is `style-src`, not `script-src` — no script can be injected by it.
- **No `worker-src` yet.** Card 10 runs elkjs in a web worker (decision 06) and
  will need `worker-src <cspSource> blob:` at that point. It is deliberately
  absent until something actually needs it.

The policy is asserted, directive by directive, in `src/canvas/html.test.ts` —
including the negative assertions (no `connect-src`, no `*`, no remote origin,
no `worker-src`).

## Theming

VS Code injects `--vscode-*` custom properties into every webview and rewrites
them live on theme change. `webview/canvas/src/app.css` maps them onto the
shadcn token names inside Tailwind's `@theme` block
(`--color-background: var(--vscode-editor-background, …)`) and onto svelte-flow's
own `--xy-*` variables. The result is that the whole canvas — chrome, nodes,
edges, controls — restyles with the editor with no JS and no reload, which is
what `features/canvas-interaction.feature`'s theme scenario asks for. Every
mapping carries a literal fallback. The `theme` message exists for the few
decisions CSS cannot make (svelte-flow's `colorMode`).

## Testing

| Layer | Covered by |
| --- | --- |
| protocol guards, both directions | `src/canvasBridge/protocol.test.ts` (vitest) |
| CSP + document shell | `src/canvas/html.test.ts` (vitest) |
| webview bridge, reducer, model→graph | `webview/canvas/src/*.test.ts` (vitest) |
| command wiring, panel opens, assets ship | `src/test/integration/canvas.test.ts` (test-electron) |

Svelte **components are not unit-tested**. Every behaviour worth asserting was
deliberately pushed out of the components into `bridge.ts`, `state.ts` and
`graph.ts`, which are plain TypeScript and need no DOM; what is left in
`App.svelte` is wiring, and testing it would mean adding a Svelte-aware vitest
environment for assertions no stronger than `svelte-check` already gives.

Lint and typecheck coverage of `webview/`, and why they differ:

- **`npm run lint`** covers `webview/**/*.ts` (that is where the boundary rules
  bite) and **ignores `**/*.svelte`** — linting components needs
  `eslint-plugin-svelte` + `svelte-eslint-parser`, for rules the boundary checks
  already enforce on every `.ts` module a component can import. `**/*.mjs` is
  ignored, as `esbuild.mjs` already was.
- **`npm run typecheck`** runs `tsc --noEmit` against the root `tsconfig.json`
  (which does *not* include `webview/**` — the webview is a browser ESM target
  and the host is CommonJS-on-Node; one config cannot honestly be both) and then
  `svelte-check` against `webview/canvas/tsconfig.json`, which *does* read
  `.svelte` files, in strict mode, at `--threshold error`.

## What card 10 inherits, and adds

Card 09 stops at a scaffold that boots, receives a real model, and clicks
through to source. Everything below is card 10's
(`boards/project-backlog/10-canvas-renderer-ir.md`):

- **Auto-layout.** `gridPosition()` in `webview/canvas/src/graph.ts` is a
  placeholder square grid. Replace it with elkjs `layered` in a web worker
  (decision 06) — and add `worker-src` to the CSP when you do.
- **Real UML nodes.** `EntityNode.svelte` shows a name, a kind badge and a member
  count. Card 10 gives it compartments, members with visibility markers, and
  expand/collapse.
- **Real edges.** Edges are default bezier edges with a word for a label; UML
  arrowheads (hollow triangle for inheritance, dashed for implementation) are
  card 10's.
- **On-demand expansion.** "Expand Related Types" needs a fourth outbound
  message and a host handler that re-harvests and merges.
- **`lsp-uml.defaultRenderer`.** `features/render-targets.feature`'s
  "Default render target is a user setting" scenario stays **`@proposed`** for
  now, and `lsp-uml.generateClassDiagram` still opens the PlantUML preview
  unconditionally. The setting only makes sense once the canvas is a peer of the
  preview rather than a scaffold; wiring it now would let a user set
  `defaultRenderer: canvas` and get a worse diagram than the default.
