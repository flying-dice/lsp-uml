---
status: Accepted
date: 2026-08-29
---
# Decision 05 — PlantUML rendering via bundled `@plantuml/core`

## Context

Decision 03 shipped PlantUML as the first renderer but deliberately left the image-rendering path open: local jar (needs user-installed Java, ~15x slower, top support-issue source in jebbs/vscode-plantuml), a PlantUML server (the public server sends every class/member name in the user's codebase off-machine; self-hosted Docker is a heavy prerequisite), or a WASM build (the CheerpJ-based plantuml-core was 10–20 MB of CDN-loaded proprietary runtime and is now discontinued). The rendering research (docs/05-research-rendering.md) found the landscape changed in June 2026: PlantUML now publishes an official native JavaScript build — [`@plantuml/core`](https://www.npmjs.com/package/@plantuml/core), compiled with TeaVM from the MIT edition of PlantUML — that runs in a browser or web worker with no Java and no server, tracking mainline PlantUML versions (currently 1.2026.7).

## Decision

Render PlantUML with the official `@plantuml/core` npm package, bundled into the extension (~5.3 MB of local assets: `plantuml.js` ~3.9 MB plus `viz-global.js` ~1.4 MB for Graphviz-quality layout) and executed in a web worker inside the preview webview (or the extension host via Node). Rendering is fully offline and private — no Java, no GraphViz, no network.

Additionally:

- Offer an opt-in `plantuml.serverUrl` setting as a fallback for users who prefer a self-hosted PlantUML server.
- **Never** default to, or silently fall back to, the public plantuml.com server — the tool's entire input is proprietary source structure.
- Do not bundle a jar, and do not require a user-installed Java.

## Consequences

- The extension is simultaneously offline, private, zero-prerequisite, MIT-clean (the package is built from PlantUML's MIT edition; generated diagrams belong to the user per the PlantUML FAQ), and full-fidelity — no other path achieves all five.
- **Maturity risk**: `@plantuml/core` is ~3 months old (published June 2026, three releases); real-world hardening is thin. Two hedges: the renderer's guaranteed output remains PlantUML *text* (decision 03 already commits to this), and the self-hosted server URL setting provides a battle-tested alternative rendering path if the JS build misbehaves.
- **Asset size**: ~5.3 MB of local assets (~7.4 MB unpacked package) lands in the VSIX. This is a load-once local concern, not a network one, but it fattens the download and must be webpack/Vite-excluded from unnecessary bundles.
- All assets are plain local files, compatible with the webview's strict CSP via `asWebviewUri` and a `worker-src` allowance.

## See also

- [Research: Rendering Options §A](../docs/05-research-rendering.md) — licensing analysis, the full execution-path comparison, and the Mermaid-alternative assessment this decision rests on.
- [Decision 03 — Pluggable renderers, PlantUML first](03-pluggable-renderers-plantuml-first.md) — the open sub-choice this resolves.

## Amendment — 2026-08-30 (implementation of boards/project-backlog/06)

The decision above was verified empirically before building on it. It holds, with one
parenthetical corrected and two constraints now pinned down. Nothing in the body is retracted.

**The package is real and it works.** `@plantuml/core@1.2026.7` is on npm (published 2026-08-25,
MIT, zero dependencies, 7.4 MB unpacked, `plantuml.js` 3.9 MB + `viz-global.js` 1.4 MB). Fed a
class diagram covering `package` blocks, all six IR entity kinds, all four relationship kinds,
`{static}`/`{abstract}` modifiers, an `<<external>>` stub and a `note as … / end note` block, it
returned a valid 617x452 SVG with no syntax errors.

**Correction: "or the extension host via Node" is not available.** The build is browser-only.
Running it under Node 24 gets as far as `[ClassDiagramFactory] createSystem … ok!` — the *parser*
runs fine — and then fails with `java.lang.RuntimeException: (JavaScript) ReferenceError: document
is not defined`; `viz-global.js` additionally takes a `require("url")` branch that does not exist
in an ES module. Making it work host-side would mean adding jsdom purely to satisfy the engine.
So the preview renders **inside the webview**, which is what the decision names first anyway. The
practical consequence is that the extension host never sees the SVG: it posts PlantUML *text* to
the webview, and the webview owns the render.

**`'wasm-unsafe-eval'` is mandatory in the webview CSP.** Viz.js is WebAssembly. With
`script-src 'nonce-…' <cspSource>` alone it fails with `CompileError: WebAssembly.instantiate() …
violates the following Content Security policy directive`; adding `'wasm-unsafe-eval'` fixes it.
Nothing else is needed: the WASM binary is inlined as a `data:` URI, so the page issues **no
network requests at all** and needs no `connect-src`. `<cspSource>` must be in `script-src`
because an ES module's imports cannot inherit a nonce.

**Dark mode is native.** `renderToString(lines, onSuccess, onError, { dark: true })` renders
PlantUML's own dark palette (verified: `#1B1B1B`/`#313139` backgrounds versus `#F1F1F1` in light
mode), so the preview follows the VS Code theme by re-rendering rather than by filtering pixels.

**Packaging.** `.vscodeignore` excludes `node_modules/**`, so the two assets are copied into
`out/media/plantuml/` by `esbuild.mjs` and the package sits in `devDependencies` — it is a
build-time asset source, not a runtime import. The 5.3 MB lands in the VSIX exactly as this
decision anticipated.

The `plantuml.serverUrl` escape hatch is still unbuilt; it remains the hedge if the JS build
misbehaves in the field.
