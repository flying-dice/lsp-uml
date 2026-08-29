# Research: Rendering Options

Researched 2026-08-29. Covers the two open rendering questions flagged in
[decisions/03](../decisions/03-pluggable-renderers-plantuml-first.md) (PlantUML execution path) and
[decisions/04](../decisions/04-canvas-ui-svelte-flow-shadcn.md) (canvas auto-layout), plus webview constraints.

## A. PlantUML execution paths

### A.1 Licensing first, because it shapes everything

PlantUML's default distribution is [GPL-3.0](https://plantuml.com/license), but the project ships the same jar
under **seven license editions** — GPL, GPLv2, LGPL, ASL, BSD, EPL, and **MIT** (see
[plantuml.com/download](https://plantuml.com/download), e.g. `plantuml-mit-1.2026.7.jar`). The non-GPL editions
lack only optional extras (ditaa, jcckit, sudoku; ELK layout is EPL-only) and generate all UML diagrams.
Two consequences:

- **Generated images are not covered work**: per the [PlantUML FAQ](https://plantuml.com/faq), diagrams belong
  to the author of the source text — no license issue for users' output, ever.
- **Bundling**: an MIT extension must not bundle the GPL jar (GPL would be viral over the distributed whole),
  but bundling the **MIT edition** is unproblematic. Invoking a user-installed jar as a subprocess, or calling a
  server over HTTP, carries no license implication at all.

### A.2 The candidate paths

**Local jar** — what [jebbs/vscode-plantuml](https://github.com/qjebbs/vscode-plantuml) does for its "Local"
render mode: it ships an integrated `plantuml.jar` and calls a user-installed Java; GraphViz is needed for most
non-sequence diagrams (newer PlantUML has the built-in Smetana port, quality slightly lower). Notably jebbs now
*recommends its server mode instead* — local render is markedly slower (their README cites ~15x slower export)
and the Java prerequisite is the top source of support issues.

**PlantUML server** — public `plantuml.com/plantuml` or self-hosted Docker (`plantuml/plantuml-server`). Fast
and zero local deps, but the public server means **every class/member name in the user's codebase leaves the
machine** — unacceptable as a default for a tool whose whole input is proprietary source structure. Also
URL-length limits on big diagrams (414 errors, noted in
[jebbs issue #255](https://github.com/qjebbs/vscode-plantuml/issues/255)). Self-hosted Docker fixes privacy but
is a heavy ask as a prerequisite.

**WASM/JS ports** — the landscape changed decisively in 2026:

- [sakirtemel/plantuml-wasm](https://github.com/sakirtemel/plantuml-wasm) and
  [plantuml/plantuml-core](https://github.com/plantuml/plantuml-core) were **CheerpJ-based**: ~10–20 MB runtime
  pulled from a CDN (offline-hostile), 10–20 s first load, and CheerpJ itself is
  [proprietary, free only for non-commercial use](https://plantuml.com/faq-licence-cheerpj). plantuml-core is
  **officially discontinued**.
- It was abandoned in favour of an **official native JavaScript build**:
  [plantuml/plantuml.js](https://github.com/plantuml/plantuml.js), compiled with TeaVM, published to npm as
  [`@plantuml/core`](https://www.npmjs.com/package/@plantuml/core) since June 2026. Current version **1.2026.7**
  (2026-08-25, tracks mainline PlantUML versioning), **license MIT** (built from the MIT edition). No Java, no
  server, runs in the browser or a web worker (the repo includes a web-worker demo). Payload: `plantuml.js`
  ~3.9 MB + `viz-global.js` ~1.4 MB (Graphviz layout via Viz.js) + optional emoji/icon data — roughly 5.3 MB of
  local assets, ~7.4 MB unpacked package. Entirely offline once bundled in the VSIX.
  **Risk**: it is ~3 months old (three releases); real-world hardening is thin.

### A.3 The Mermaid alternative

[Mermaid](https://www.npmjs.com/package/mermaid) 11.17.2 (2026-08-25, MIT) is a pure-JS renderer that would drop
into a webview trivially. Its `classDiagram` covers the basics well: visibility markers, generics (`~T~`),
`<<interface>>`/`<<enumeration>>` annotations, all UML relationship arrows with cardinalities, namespaces, and
since [11.12.2 an optional ELK layout for class diagrams](https://github.com/mermaid-js/mermaid/releases).
Fidelity gaps vs PlantUML remain real for a *generated, potentially large* model: no association classes, no
nested packages, no hide/show/remove commands for trimming views, weaker default (dagre) layout that
[degrades past ~50 nodes](https://codepic.cc/blog/mermaid-vs-plantuml), and the diagram text is less standard as
a copy-into-docs artifact for formal UML. Crucially, Mermaid's historical trump card — "pure JS, embeddable,
MIT, no Java" — is **now matched by `@plantuml/core`**, which is also MIT and also pure JS while keeping
Graphviz-quality layout and full PlantUML syntax.

### A.4 Comparison

| Path | Deps burden | Offline/privacy | Speed | Formats | License | Maturity |
|---|---|---|---|---|---|---|
| Local jar (user Java) | High: Java (+GraphViz) | Yes / private | Slow (JVM spawn) | PNG, SVG, TXT, PDF… | Invoke-only: none; bundle: use MIT jar | Very mature |
| Public PlantUML server | None | **Source leaves machine**; needs network | Fast | PNG, SVG, TXT | None (HTTP) | Very mature |
| Self-hosted server | High: Docker | Yes / private | Fast | PNG, SVG, TXT | None (HTTP) | Very mature |
| CheerpJ WASM (plantuml-core) | CDN runtime 10–20 MB | No (CDN) | 10–20 s first load | SVG/PNG | CheerpJ proprietary | **Discontinued** |
| **`@plantuml/core` (TeaVM JS)** | ~5.3 MB bundled assets | **Yes / fully private** | In-process, fast after init | SVG (canvas→PNG) | **MIT** | New (June 2026), official |
| Mermaid classDiagram | ~2–3 MB bundled | Yes / fully private | Fast | SVG | MIT | Very mature; class fidelity gaps |

### A.5 Recommendation (honest take on revisiting decisions/03)

**Stay PlantUML-first; render via `@plantuml/core` bundled in the extension**, executed in a web worker inside
the preview webview (or extension host via Node). It is the only path that is simultaneously offline, private,
zero-prerequisite, MIT-clean, and full-fidelity. Hedge its youth two ways: (1) the guaranteed output remains
PlantUML *text* (decision 03 already says so), and (2) offer an optional `plantuml.serverUrl` setting for users
who prefer a self-hosted server. Do not bundle a jar; do not default to the public server. The Mermaid pivot is
**not warranted** — its embeddability advantage evaporated in June 2026, and its class-diagram fidelity and
large-model tooling are weaker. However, a Mermaid *emitter* would be a cheap third renderer behind the same
interface later (great for pasting into GitHub READMEs, which render Mermaid natively) — worth a backlog card,
not a pivot.

## B. Interactive canvas in a VS Code webview

### B.1 Library status (verified on npm, 2026-08-29)

| Library | Version / date | License | Status |
|---|---|---|---|
| [`@xyflow/svelte`](https://www.npmjs.com/package/@xyflow/svelte) | 1.6.5, 2026-08-25 | MIT | Post-[1.0 rewrite](https://xyflow.com/blog/svelte-flow-release), **Svelte 5-native** (peer `svelte ^5.25.0`), runes-based; same team and near feature-parity with React Flow, very active |
| [`elkjs`](https://www.npmjs.com/package/elkjs) | 0.12.0, 2026-07-17 | **EPL-2.0 OR GPL-3.0+** | Active (KIELER group); `elk.bundled.js` ~1.6 MB min, `elk-worker.min.js` ~1.6 MB — [web-worker mode recommended](https://github.com/kieler/elkjs) |
| [`dagre`](https://npmtrends.com/dagre-vs-dagre-layout-vs-elkjs) | 0.8.x | MIT | **Archived/unmaintained**; still popular but a dead end |
| `d3-hierarchy` | 3.x | ISC | Maintained, but strictly for **trees** — cannot lay out general graphs |
| [`shadcn-svelte`](https://shadcn-svelte.com/docs/migration/svelte-5) | current | MIT (copied-in code) | **Svelte 5 + Tailwind 4 native**; components are vendored into our repo, so fully ownable |

### B.2 Auto-layout recommendation

**elkjs, `layered` algorithm, in a web worker.** UML class diagrams are exactly what ELK layered (Sugiyama-style)
was built for: hierarchy flows one direction, ports/edge routing are configurable, and it handles the
multi-parent, cyclic-association graphs that `d3-hierarchy` cannot represent at all. dagre would be the
lightweight choice but is unmaintained — wrong bet for a new project; the
[Svelte Flow layouting guide](https://svelteflow.dev/learn/layouting/layouting-libraries) reaches the same
conclusion. The ~1.6 MB worker file is a local webview asset (size is a load-once concern, not a network one),
and worker execution keeps 500-node layouts off the UI thread. License note: EPL-2.0 (choose it over the GPL
alternative) is weak copyleft — using unmodified elkjs as a dependency of an MIT extension is fine; we just
ship its notice.

### B.3 shadcn-svelte in a webview

Works well conceptually: components are copied into the repo (no runtime dep to fight), styled by Tailwind
tokens we control. The one real task is theming — define our Tailwind theme tokens *in terms of VS Code CSS
variables* (`--background: var(--vscode-editor-background)` etc.), which VS Code injects into every webview and
updates live on theme change. Avoid components that assume a full document (portals/dialogs work, but test
z-index inside the webview), and self-host any font (webviews block remote resources by default).

### B.4 Webview constraints (from the [webview API docs](https://code.visualstudio.com/api/extension-guides/webview))

- **CSP**: webviews should declare a strict `Content-Security-Policy`; no remote resources by default. All JS/CSS/WASM/worker
  assets must live in the extension, referenced via `webview.asWebviewUri()` and allowed by `localResourceRoots`.
  Both `@plantuml/core` and `elk-worker.min.js` are plain local files, so this is compatible — but workers must
  be spawned from a same-origin blob/data URL or an `asWebviewUri` URL allowed by the CSP (`worker-src`).
- **`retainContextWhenHidden`**: keeps the whole webview process alive when the tab is hidden — high memory
  cost; docs say use only when state can't be cheaply rebuilt. For us: use `getState`/`setState` plus IR
  re-request for the *preview*; consider retain only for the canvas if layout re-runs prove annoying, and even
  then prefer persisting layout results.
- **Message passing**: `postMessage` is structured-clone/JSON — fine for a few MB of IR. For large graphs: send
  the IR once, do layout webview-side (worker), send *deltas* on regeneration, and debounce
  webview→host messages. Chunk if a single IR message exceeds ~10 MB.
- Two build targets (extension host + webview app) as decision 04 already anticipates; Vite multi-entry handles it.

## Recommended decisions

1. **decisions/05 — PlantUML rendering via bundled `@plantuml/core`** (TeaVM JS build, MIT): render SVG
   in-extension, fully offline; optional user-configured server URL as escape hatch; never default to the public
   server; no bundled jar. Decision 03's PlantUML-first stance is *confirmed*, with a note that a Mermaid
   emitter is a cheap future third renderer (backlog, not decision).
2. **decisions/06 — Canvas auto-layout with elkjs (EPL-2.0), `layered` algorithm, in a web worker**; dagre
   rejected as unmaintained, d3-hierarchy rejected as trees-only.
3. **decisions/07 — Webview asset policy**: strict CSP, all assets local via `asWebviewUri`, no
   `retainContextWhenHidden` for the preview (state via `getState`/`setState` + IR re-request), typed
   postMessage protocol with delta updates for large graphs.
