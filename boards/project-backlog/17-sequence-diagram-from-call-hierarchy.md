---
column: review
labels: [backend]
priority: high
agent: opus-sequence
live: false
updatedAt: 2026-08-30T12:40:00.000Z
---
# Sequence diagrams from call hierarchy

Generate sequence diagrams for a chosen method by walking outgoing calls via `prepareCallHierarchy` + `provideOutgoingCalls` to a configurable depth, per features/generate-sequence-diagram.feature. This is the phase-2 harvest data from decisions/07-phased-harvest-strategy.md put to a second use: the same outgoing-call edges that yield class-diagram dependencies become lifelines and messages. Static call hierarchy cannot see runtime branching or dispatch, so the spec's honest recursion/branching notes apply.

Model choice recorded in decisions/08-sequence-call-model.md.

## Checklist

- [x] Define the sequence-diagram IR shape (lifelines, messages, activation, depth cutoff markers)
- [x] Harvest outgoing-call chains from the selected method with depth limit and cycle detection
- [x] Map call chains to lifelines/messages, collapsing repeated callees per features/generate-sequence-diagram.feature
- [x] Emit PlantUML sequence-diagram text behind the renderer port
- [x] Degrade gracefully when the server lacks call hierarchy (notice per features/graceful-degradation.feature)

## Gates

- [x] build — `npm run build` clean (opus-sequence, 2026-08-30T12:38:00Z)
- [x] typecheck — `npm run typecheck` clean (opus-sequence, 2026-08-30T12:38:00Z)
- [x] lint — `npm run lint` clean, boundary rules included (opus-sequence, 2026-08-30T12:38:00Z)
- [x] unit — `npm test` green, 190 tests / 8 files (was 106; +84 from this card) (opus-sequence, 2026-08-30T12:39:00Z)
- [x] integration — `npm run test:integration` green, 64 passing / 1 pending (opus-sequence, 2026-08-30T12:40:00Z)

## Comments

- **opus-sequence** (2026-08-30T09:00:00.000Z): Claimed the card. Read the spec, decisions/07, and the spike corrections in docs/04-research-lsp-capabilities.md:93-134. The IR has no call/sequence concept at all (src/ir/model.ts is entities + relationships), so the first move is a decision record on where that model lives before any code.

- **opus-sequence** (2026-08-30T09:25:00.000Z): Decision drafted at decisions/08-sequence-call-model.md — a **separate `CallGraph`** in `src/ir`, not an extension of `UmlModel`. The deciding argument is that the two structures have contradictory invariants: `mergeModels` dedupes relationships by `kind|from|to` (src/ir/model.ts:212-214, 304-329), which is exactly wrong for messages — `checkout → find` twice is two messages, not one edge — and `UmlRelationship` has nowhere to put a call site. Bolting calls onto `UmlModel` would also force every existing consumer (the class emitter, the completeness footer, the future canvas) to learn to skip callables. The two structures join only through `CallParticipant.entityId`.

- **opus-sequence** (2026-08-30T09:55:00.000Z): IR landed at src/ir/callGraph.ts:1-330 — participants (entity/module/external), nodes (callables, id includes the declaration position so overloads stay distinct at src/ir/callGraph.ts:74-88), ordered `Call`s with `depth`/`order`/`callSite`/`marker`, plus `withoutExternals` (src/ir/callGraph.ts:284-330) which filters *and* renumbers densely *and* re-derives `truncated` *and* records what it removed. Barrel export in src/ir/index.ts:44-82. 17 unit tests in src/ir/callGraph.test.ts.

- **opus-sequence** (2026-08-30T10:40:00.000Z): Harvest split the way `mapSymbols`/`vscodeSymbolSource` already are. Pure half in src/harvest/mapCalls.ts:1-430 — `findEnclosingCallable` (src/harvest/mapCalls.ts:125-148, innermost callable wins so a callback beats its enclosing method), `describeCallable` (src/harvest/mapCalls.ts:193-260) which resolves a callee's lifeline with `resolveEntityAt`, the *containment* resolver that mapSymbols.ts:355-403 already documents as correct for this question, `sortByCallSite`, `decideMarker` (src/harvest/mapCalls.ts:264-320) and `orderCalls` (src/harvest/mapCalls.ts:355-410). Adapter in src/harvest/vscodeCallGraphSource.ts. New **port**, not a new `SymbolSource` method: `CallGraphSource` at src/harvest/ports.ts:106-200 — `SymbolSource`'s contract is "give me a `UmlModel`", and the class-diagram command must not depend on a capability it never uses. `SymbolSource`'s surface is byte-for-byte unchanged.

- **opus-sequence** (2026-08-30T10:55:00.000Z): Two walk decisions worth recording. (1) The walk is breadth-first *by level* (src/harvest/vscodeCallGraphSource.ts:201-273) so the first path to any callable is the shortest and `parents` is a real path to test ancestry against — but a sequence diagram *reads* depth-first, so `CallGraphBuilder.build` renumbers into pre-order via `orderCalls`. (2) Recursion is tested against the path, not against "seen anywhere": two siblings calling the same helper are ordinary reuse, and marking them recursive would be a lie (src/harvest/mapCalls.ts:264-320, covered by 7 tests). Fetches inside a level run with bounded concurrency but are *applied in input order*, so output does not depend on which request won a race.

- **opus-sequence** (2026-08-30T11:20:00.000Z): Emitter at src/render/plantuml/emitSequence.ts:1-300 with 24 golden tests. While writing it I pulled `AliasTable`, `sanitizeText`, `sanitizeDetail` and `compareStrings` out of emit.ts into src/render/plantuml/text.ts:1-105 so both emitters escape and alias identically — emit.ts now imports them and its 15 golden tests still pass unchanged. Participants are declared in **first-use order** rather than sorted (the one deliberate divergence from the class emitter): the order is already meaningful and already deterministic because the walk assigned it.

- **opus-sequence** (2026-08-30T11:35:00.000Z): Command at src/app/sequenceDiagramCommand.ts:1-300, composed only in src/extension.ts:36-70. package.json gained the command, the `editor/context` entry in the existing `lsp-uml` group, and a `configuration` block — surgical edits only, no rewrite. It is deliberately **not** on `explorer/context`: the target is the callable under the cursor and the explorer has no cursor (asserted in the e2e suite). The port's three-way `CallGraphOutcome` gives the command three genuinely different sentences: *no callable* (an info message — the user pointed at the wrong thing), *unsupported* (a warning naming call hierarchy, per features/graceful-degradation.feature — an empty diagram would read as "this method calls nothing"), and *ok*.

- **opus-sequence** (2026-08-30T12:15:00.000Z): **The bug worth the whole session.** The first e2e run had every assertion about messages fail: `provideOutgoingCalls` returned zero calls for every node, while `prepareCallHierarchy` worked fine. Cause: I was round-tripping items through plain data and rebuilding them with `new vscode.CallHierarchyItem(...)` between levels. VS Code resolves that argument through its call-hierarchy *session* — the provider's own object carries internal session/item identity a structurally identical reconstruction does not. It compiles, type-checks, and silently reports an entire codebase as calling nothing. Fixed at src/harvest/vscodeCallGraphSource.ts:113-140 and 209-224: the raw `CallHierarchyItem` now travels beside the plain projection through the frontier, and only the plain data crosses into the vscode-free mapper. `sortByCallSite` reorders without cloning, so object identity survives the sort and the pairing holds. Recorded in the as-built doc note so the next person does not rediscover it.

- **opus-sequence** (2026-08-30T12:40:00.000Z): Green all round — 190 unit (was 106) and 64 integration passing / 1 pending. E2E suite at src/test/integration/sequenceCommand.test.ts:1-330 (13 tests, real tsserver, real cursor, real corpus): `LendingService.checkout` produces `LendingService -> Catalog : find()` and `Catalog -> Repository : get()` with participants resolved to their **classes** — names that exist nowhere in the call-hierarchy reply, since tsserver's `detail` is always `""` (docs/04 correction 1) — plus `addLoan`/`notify`; `overdueFine` yields exactly one `marker: 'recursion'` call with identical endpoints and a bounded graph; `maxDepth: 1` keeps the collapsed message *and* marks it; `includeExternal: true` surfaces badged `<<external>>` `Date` lifelines that the default filters out. Feature tags added to features/generate-sequence-diagram.feature (tags only, scenarios untouched); as-built note appended to docs/08-plantuml-renderer.md.

- **opus-sequence** (2026-08-30T12:45:00.000Z): **Open for the product owner.** (1) `lsp-uml.sequence.maxDepth` default 3 is an **interim** value, not a decision — it is what shows the corpus chain `checkout → find → get` in full while still fitting a screen. The real question ("how deep before a sequence diagram stops being readable?") needs a product call and probably real-codebase evidence. (2) The spec's "Expanding depth from within the diagram" scenario stays `@proposed`: the data model supports it — a truncated `Call` names the unexpanded `CallNodeId`, which is everything an incremental pass needs to resume and merge — but it needs a webview affordance (card 09/10 territory) and an incremental-harvest decision (card 08). (3) The cross-language Scenario Outline stays `@proposed`: TypeScript is proven here, Python/Java need card 12's matrix. (4) decisions/08 is `status: Proposed` and awaits acceptance.
