---
status: Proposed
date: 2026-08-30
---
# Decision 12 — Emitter output is a gate against the real PlantUML engine

## Context

`src/render/plantuml/emitSequence.ts` emitted `note as PARTIAL_DATA` to close its
partial-data disclosure. `note as <ALIAS>` declares a free-floating, named note —
a **class**-diagram construct. In a sequence diagram PlantUML does not skip the
line, it abandons the diagram and draws "Syntax Error? (Assumed diagram type:
sequence)". Because a tsserver harvest essentially always reports at least one
caveat, *every* TypeScript sequence diagram the extension produced was a syntax
error. A user found it in the preview; the repo's ~370 tests were green.

They were green because of what they tested. Both emitters are covered by golden
tests that assert the exact text we intended to write — the emitter and the
golden agree with each other, and **neither had ever met the parser**. The one
prior check against the real engine (docs/08, "Verified against the real parser")
was a one-off, by hand, on the class emitter, before the sequence emitter existed.

That is the actual defect: not a bad line of PlantUML, but a whole class of bug —
"valid-looking text the engine rejects" — that nothing in the repo could catch.
Adding the gate proved the point immediately: it found **three more** unparseable
outputs from the same file within minutes of first running.

## Decision

**Emitter output is validated against the real `@plantuml/core`, automatically,
as a standing gate: `npm run test:render`.**

- `src/render/plantuml/renderValidity.render.test.ts` renders both emitters'
  output for corpus-shaped fixtures — caveats, partial completeness, recursion,
  truncation, dangling endpoints, generics, hostile symbol names, empty and
  degenerate graphs — across **every combination of every option each emitter
  exposes**, and fails on any syntax-error marker in the SVG.
- The engine is the same `out/media/plantuml/*` the preview webview loads, served
  over HTTP to a headless Chromium driven by **Playwright** (a new
  devDependency). `@plantuml/core` is a browser build: it needs a DOM, and a Node
  shim reaches `document.createElementNS` and SVG text metrics almost
  immediately, so a real browser is the only honest option.
- It is a **separate gate**, not part of `npm test`: it needs `npm run build`
  first and it needs a browser. `npm test` stays a pure, browser-free,
  sub-second run. Hence its own `vitest.render.config.ts` and its own
  `*.render.test.ts` suffix, excluded from the default config.
- CI runs it as `integration:render`, first in the integration stage, on the
  plain node image with the browser cached under `$CI_PROJECT_DIR/.playwright`.
- The suite's first two cases assert **the gate can still fail**: it renders the
  exact broken source from the bug report and requires it to be caught. A
  validity gate that cannot fail is worse than none, because it looks like one.

Two syntax choices follow from what the gate measured rather than from taste:

- `meta.notes` closes with a `legend` … `endlegend` caption box. It is valid in
  both diagram types, it renders below the diagram frame — which is what a
  disclosure *about* a picture should look like — and it is the only footer
  construct that still renders when a diagram has no lifelines at all.
- The standing static-data caveat keeps `note across`, which spans the lifelines
  and reads as part of the conversation, **and** falls back into the legend when
  there are no lifelines to span. PlantUML keeps only the *last* `legend` in a
  diagram, so the emitter emits exactly one, ever.

## Consequences

- **Playwright is a devDependency** (~170 MB of browser on first install). That
  is the price of asking the engine instead of guessing. It is dev-only: nothing
  ships in the VSIX, and `npm test`, `npm run lint` and `npm run typecheck` are
  unaffected.
- **Contributors without the browser** get a failing `test:render` until
  `npx playwright install chromium`. The other gates still run.
- **Changing emitter syntax now costs a render.** That is the point: a golden
  test can be updated to match a broken emitter, and this cannot.
- The two prior headless harnesses (cards 06/09/10/11) stayed scratch tools
  because they tested webview *behaviour*, which is expensive and flaky to pin.
  This one tests a pure function's output and is deterministic and fast (about
  200 renders in ~2 s on one warm page), which is why it earns permanence where
  they did not. Their coverage — CSP, export round-trip, canvas interaction —
  is still deliberately not automated.
- The gate proves *parseability*, not beauty. It cannot tell you a diagram is
  ugly, laid out badly, or missing information the IR never carried.
