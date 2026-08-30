---
column: review
labels: [bug, backend]
priority: med
agent: claude
live: false
updatedAt: 2026-08-30T04:45:00.000Z
---
# Rust: members in impl blocks are dropped and hierarchy hits rejected

rust-analyzer puts methods inside impl-block symbols, which src/harvest/mapSymbols.ts:261-269 walks through and drops, so Rust entities show struct fields only (no methods); and resolveDeclarationAt rejects real implementation-provider hits because they land on impl items rather than type identifiers — 0/3 hierarchy edges on the Rust corpus. Both gaps are pinned by test:matrix assertions (fixing them must flip those tests deliberately). Found by card 12; see docs/10-language-matrix.md Rust row.

## Checklist

- [x] Map impl-block children onto the impl'd type's entity (associate by target type name/location, zero-parser rules apply)
- [x] Accept implementation hits that resolve to an impl item's target type
- [x] Flip the pinned test:matrix expectations for Rust and keep all other rows green

## Comments

- **claude** (2026-08-30T04:45:00.000Z): Measured before designing. Added an `LSP_UML_MATRIX_DUMP=1` diagnostic to the matrix harness (src/test/integration/matrix.test.ts:301-338, env passthrough at src/test/integration/runTests.ts:257) that prints a server's raw symbol tree plus the implementation provider's answer per top-level symbol, and ran it against live rust-analyzer. Two facts came out that no doc records: an `impl` block is a **top-level `SymbolKind.Object` (18)**, and its `selectionRange` is **the target type's name token in the header line** (`impl MediaItem for Book` selects 25:19-25:23, i.e. `Book`). The implementation hits land on exactly that range — `implementations(MediaItem)` answered `media.rs@25:19`, `media.rs@56:19`.
- **claude** (2026-08-30T04:46:00.000Z): Fixed in the pure mapper. `mapDocument` is now two passes (src/harvest/mapSymbols.ts:277-400): `ASSOCIATED_BLOCK_KINDS` (src/harvest/mapSymbols.ts:117-135) defers every `Object` symbol, and pass 2 folds its member children onto the type it names, re-sorting members by source position so `memberAnchors` stays index-aligned. The target is chosen by `resolveAssociatedTarget` (src/harvest/mapSymbols.ts:441-471) — the **last whole-word** harvested type name occurring in the *server's own symbol name*, never in file text. Rejected two alternatives, both measured: slicing the name by `selectionRange` columns (exact for `impl MediaItem for Book`, wrong for `impl<T> Repository<T>` whose name drops the `<T>` the line has) and location containment (the `Book` token in the header lies outside `Book`'s declaration range). Deferral is load-bearing because an `impl` may precede its type.
- **claude** (2026-08-30T04:47:00.000Z): For the edges, `MappedDocument` gained `declarationRanges` (src/harvest/mapSymbols.ts:231-244) — every range that *names* an entity, its own identifier first, then each folded impl header — and `resolveDeclarationAt`/`relationshipsFromImplementations` now resolve against it (src/harvest/mapSymbols.ts:487-520, 566-587). `anchors` keeps its single-range meaning because that is where provider commands must be *aimed*; the two jobs were conflated before. A hit inside an impl *body* is still rejected, so the `Member ──▷ Loan` guard from card 04 is untouched (regression test at src/harvest/mapSymbols.test.ts). Adapter wiring at src/harvest/vscodeSymbolSource.ts:259-296.
- **claude** (2026-08-30T04:48:00.000Z): Flipped the pins deliberately (src/test/integration/matrixLanguages.ts:307-360): `expectedEdges` `[]` → the three trait impls, all `implementation` (both supertypes are traits, so `hierarchyKindFor` never says `inheritance` here); `memberGap` removed and replaced by a stronger `implBlockProbe` that asserts `Book`'s **complete ordered** member list. Ordered and exhaustive rather than a name→kind map on purpose: `Book` honestly has a field `id` and a method `id()`, and a map would let one hide the other. New harness assertion at src/test/integration/matrix.test.ts:520-533.
- **claude** (2026-08-30T04:49:00.000Z): Verified. `LSP_UML_MATRIX_ONLY=rust npm run test:matrix` → 10 passing; `[matrix] Rust edges: ["Book --implementation--> MediaItem","Dvd --implementation--> MediaItem","EmailNotifier --implementation--> Notifier"]` and `Book` members `field id/title/year/author/pages, method id/title/year/loan_period_days/describe`. Full local gate green: build, typecheck, test 612, test:integration 124+1, test:render 25, test:matrix 37+14, test:storybook 107. 19 new unit tests in src/harvest/mapSymbols.test.ts (impl folding, anchor alignment, declaration ranges, the Object-symbol-that-is-really-a-JSON-object guard, `resolveAssociatedTarget` including the generics case). docs/10-language-matrix.md Rust row and section rewritten with the measurement.
