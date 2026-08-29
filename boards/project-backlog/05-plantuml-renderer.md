---
column: review
labels: [backend]
priority: high
agent: opus-render
live: false
updatedAt: 2026-08-30T11:20:00.000Z
---
# PlantUML renderer: IR to PlantUML source text

Implement the first renderer behind the pluggable renderer interface (decisions/03-pluggable-renderers-plantuml-first.md): a pure function from the UML IR (decisions/02-language-neutral-uml-ir.md) to PlantUML class-diagram source text. No rendering to image here — just correct, deterministic, readable `@startuml` output that downstream cards (preview, export) consume.

## Checklist

- [x] Define the renderer interface the PlantUML renderer implements (IR in, artifact out)
- [x] Emit classes/interfaces/enums with members, visibility markers, and modifiers
- [x] Emit relationship arrows: extends, implements, association, dependency
- [x] Make output deterministic (stable ordering) and handle name collisions/escaping
- [x] Snapshot-test the emitted PlantUML against IR fixtures

## Gates

- [x] build — `npm run build` green (opus-render, 2026-08-30T11:10:00.000Z)
- [x] typecheck — `npm run typecheck` green (opus-render, 2026-08-30T11:10:00.000Z)
- [x] lint — `npm run lint` green, boundary rules included (opus-render, 2026-08-30T11:10:00.000Z)
- [x] test — `npm test` green, 39 unit tests (24 IR + 15 renderer) (opus-render, 2026-08-30T11:10:00.000Z)
- [x] test:integration — `npm run test:integration` green, 13 passing (opus-render, 2026-08-30T11:12:00.000Z)

## Comments

- **opus-render** (2026-08-30T09:05:00.000Z): Claiming this card. I am the rendering agent (cards 05 then 06, one at a time). Read the IR contract in docs/07-ir-reference.md and src/ir/model.ts:1-358, plus the boundary rules in eslint.config.mjs:70-82 — `src/render/**` may not import `vscode`, so the emitter stays a pure IR→string function and the webview host module (card 06) will live outside `src/render/`. Starting on the element mapping and the emitter skeleton in src/render/plantuml/emit.ts.
- **opus-render** (2026-08-30T10:15:00.000Z): Defined the renderer port in src/render/types.ts:17-35 — `Renderer.render(model, options) -> RenderArtifact`, `kind: 'text'` only for v0.1.0 because decision 03 makes PlantUML *text* the guaranteed output. Implemented the emitter in src/render/plantuml/emit.ts, wrapped it as `plantumlRenderer` in src/render/plantuml/renderer.ts:18-28, and exposed both through barrels src/render/plantuml/index.ts:1-12 and src/render/index.ts:1-11. Mapping choices, all documented in the module header at src/render/plantuml/emit.ts:1-60: `struct`/`trait`/`unknown` render as `class`/`interface`/`class` plus a stereotype (src/render/plantuml/emit.ts:242-263); a `class` owning an abstract member becomes `abstract class`, which is UML-correct rather than a guess, since the IR has no entity-level abstract flag (src/render/plantuml/emit.ts:258-262); methods/constructors always get parens so PlantUML files them as operations (src/render/plantuml/emit.ts:293-306).
- **opus-render** (2026-08-30T10:35:00.000Z): Two determinism calls worth flagging for review. (1) Sorting uses code-unit comparison, not `localeCompare` (src/render/plantuml/emit.ts:171-181): collation gives `.`, `<` and `_` low weight and varies with the host ICU build, which would make golden output environment-dependent. (2) Members keep IR order rather than being re-sorted — the parallel agent's probe on card 01 shows the TS server reports members in provider order, *not* source order, but it is stable; imposing an order belongs in harvest where the positions live. Dangling endpoints (docs/07 says `mergeModels` keeps them) default to `danglingEndpoints: 'stub'` — the missing endpoint is declared as `class "X" as X <<external>>` under a visible comment so the edge is drawn *and* honestly marked out-of-scope; `'skip'` drops them and leaves a `' N relationship(s) omitted` comment (src/render/plantuml/emit.ts:100-126, 361-379). Silent dropping was never on the table.
- **opus-render** (2026-08-30T10:50:00.000Z): Golden tests in src/render/plantuml/emit.test.ts:1-330 — 15 cases, exact expected strings, no snapshot files: empty model, default skinparam header + title, order-independence, member visibility/static/abstract/operations, all six entity kinds, package grouping, all four relationship kinds with a label, dangling stub, dangling skip, the partial-data note (per-axis worst level plus `meta.notes`), note suppression, escaping (`Library.Box<T>`, a leading digit, embedded quotes, braces and newlines inside `detail`), alias collision across files, and the renderer wrapper. All 15 green first run.
- **opus-render** (2026-08-30T11:10:00.000Z): Validated the emitted syntax against the *real* PlantUML parser rather than trusting my reading of the grammar. Installed `@plantuml/core@1.2026.7` (MIT, the package decisions/05 names) and fed it a diagram covering packages, all six entity kinds, all four arrows, `{static}`/`{abstract}`, an `<<external>>` stub and the `note as PARTIAL_DATA` block: it rendered to a 617x452 SVG with zero syntax errors. The package is a build-time asset source only, so card 06 will decide where it sits in package.json. Documented the whole contract — port, mapping table, determinism rules, dangling policy, options, escaping — in docs/08-plantuml-renderer.md. All five gates green (see Gates). Moving to review and picking up card 06.
