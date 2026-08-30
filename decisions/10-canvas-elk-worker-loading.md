---
status: Accepted
date: 2026-08-30
---
# Decision 10 — Loading the elk layout worker past the webview CSP

## Context

Decision 06 chose elkjs 0.12 `layered`, "executed in a web worker inside the
canvas webview", and noted the open question: *"Worker spawning must satisfy the
webview CSP: same-origin blob/data URL or an `asWebviewUri` URL allowed via
`worker-src`."* Implementing card 10 forced that question.

Three facts collide.

1. **A VS Code webview's document and its assets are different origins.** The
   page is served from `vscode-webview://<uuid>/`; `asWebviewUri` rewrites local
   files onto `https://file+.vscode-resource.vscode-cdn.net/`. `new Worker(url)`
   is origin-restricted by the browser *before* CSP is consulted, so pointing a
   `Worker` straight at the `asWebviewUri` of `elk-worker.js` throws a
   `SecurityError` regardless of what `worker-src` says. This is
   microsoft/vscode#87282 and it is still the state of the world.
2. **elk is big.** `elk-worker.js` is ~1.4 MB. The canvas bundle is ~270 KB.
   Folding elk into `canvas.js` (so a `blob:` worker can be built from an inlined
   source string) makes every canvas open pay 1.7 MB before a single node is
   drawn, for a payload only needed once layout actually runs.
3. **The canvas CSP is currently the strictest in the repo** — `script-src` is
   the nonce and nothing else — and card 09 documented that deliberately.

## Decision

Ship elk as **its own bundle**, `out/media/canvas/elk-worker.js` (esbuild IIFE,
classic worker script, built by `webview/canvas/build.mjs` alongside
`canvas.js`), and start it from a **`blob:` shim worker that `importScripts()`
the `asWebviewUri` of that bundle**:

```js
const shim = `importScripts(${JSON.stringify(workerUrl)});`;
new Worker(URL.createObjectURL(new Blob([shim], { type: 'text/javascript' })));
```

A `blob:` worker inherits the creating document's origin *and* its CSP, so the
cross-origin restriction disappears and `importScripts` is governed by the
document's `script-src`. The canvas CSP therefore gains two things:

```
worker-src  <cspSource> blob:
script-src  'nonce-…' <cspSource>
```

`<cspSource>` in `script-src` is the same allowance the PlantUML preview already
makes (src/preview/html.ts:70) and it is narrower than it looks: the panel's
`localResourceRoots` is `out/media/canvas` alone, so the only scripts that origin
can serve to this page are the two files we built. `<cspSource>` is kept in
`worker-src` as well, so the day VS Code allows a direct worker the shim can be
deleted without touching the policy.

If the shim cannot be constructed at all (no `Worker`, no `Blob`, no
`createObjectURL`), the canvas falls back to the deterministic grid placement
that card 09 shipped, rather than rendering nothing.

## Consequences

- The canvas bundle stays ~270 KB; the 1.4 MB of elk is fetched lazily, on the
  first layout, and cached by the webview thereafter.
- `elk-worker.js` is a real, inspectable, shipped artifact rather than a string
  baked into another file — and `.vscodeignore` already ships `out/`.
- Two CSP directives widen. Both are `<cspSource>`-scoped, which is
  extension-local; no remote origin appears in the policy and there is still no
  `connect-src`, so the page cannot reach the network. `src/canvas/html.test.ts`
  asserts the new posture directive by directive, including that `blob:` appears
  only in `worker-src` and nowhere else.
- A `blob:` URL leaks unless revoked; the client revokes it after the worker
  starts and terminates the worker with the canvas.
- Rejected: **inlining elk into `canvas.js`** (1.7 MB eager payload for a
  once-per-session computation) and **a direct `new Worker(asWebviewUri)`**
  (does not work — see fact 1; keeping it as a "try first" branch would be dead
  code that only ever throws).

## See also

- [Decision 06 — Canvas auto-layout with elkjs](06-canvas-auto-layout-elkjs.md)
- [Canvas architecture](../docs/11-canvas-architecture.md) — the as-built CSP and
  build pipeline.
