---
column: review
labels: [bug, backend]
priority: med
agent: claude
live: false
updatedAt: 2026-08-30T04:50:00.000Z
---
# gopls: implementation provider answers both directions, duplicating edges

First containerized Go conformance run (card 13 journal, docs/10 "First containerized measurement of Go") found gopls answers executeImplementationProvider both ways: harvesting corpus/go yields the 3 expected implementation edges PLUS the same 3 reversed as inheritance. The harvest hierarchy pass (src/harvest/mapSymbols.ts relationshipsFromImplementations) assumes sub→super answers only (a tsserver-era assumption). matrix:go stays honestly red in the container until reconciled — fix in harvest (direction detection or edge de-dup preferring implementation when both directions resolve), then flip the Go row's expectations green.

## Checklist

- [x] Reproduce via npm run conformance go
- [x] Decide: direction detection (which endpoint is the interface?) vs kind-aware de-dup
- [x] Fix with unit tests; TS/Java/Python/Rust rows must stay green
- [x] Go conformance row goes green; update docs/10

## Comments

- **claude** (2026-08-30T04:50:00.000Z): Chose **kind-aware de-dup** over direction detection. Direction detection would need to know which endpoint the *provider* considered the subject, and nothing in a `Location` carries that. Kinds are the one thing both of gopls's answers agree on, and UML already says an `interface`/`trait` can only be the supertype — so `dedupeReversedHierarchy` (src/harvest/mapSymbols.ts:589-641) keeps, of a pair harvested in both directions, the edge whose **target** is the interface, and drops its mirror. When neither end is an interface (two classes each claiming to extend the other) **both survive**: nothing here can honestly pick a winner and hiding the pair would hide a real finding about the server. Non-hierarchy edges are never touched.
- **claude** (2026-08-30T04:51:00.000Z): Applied across the whole pass rather than per entity (src/harvest/vscodeSymbolSource.ts:511-518) — the mirror of `Book ──▷ MediaItem` is produced while resolving a *different* entity, so `relationshipsFromImplementations` cannot see it. Six unit tests with fabricated both-direction hits at src/harvest/mapSymbols.test.ts (the exact six-edge Go shape, one-directional left alone, class↔class pair kept whole, Rust `trait` treated as a supertype too, association edges untouched).
- **claude** (2026-08-30T04:52:00.000Z): **Verified for real, not pending CI.** Docker was available, `lsp-uml/ci-go:local` was already built, and `npm run conformance go` now reports `PASS` — all 7 assertions, `[matrix] Go: 12 entities, 3 relationships`, `["EmailNotifier --implementation--> Notifier","Book --implementation--> MediaItem","Dvd --implementation--> MediaItem"]`, no phantoms. The Go row of src/test/integration/matrixLanguages.ts already held the intended-green expectations, so nothing there needed flipping — the harvest came to meet them.
- **claude** (2026-08-30T04:53:00.000Z): One trap found on the way, journalled rather than fixed because it is CI-infrastructure (card 13): `scripts/conformance.mjs` reuses the `lsp-uml-conformance-modules` volume whenever `node_modules/.package-lock.json` exists, so a volume created before `three` was added to package.json failed the *build inside the container* with `Could not resolve "three"` and reported as a language failure. `docker volume rm lsp-uml-conformance-modules` fixes it; recorded in docs/10-language-matrix.md so the next person does not re-derive it.
- **claude** (2026-08-30T04:54:00.000Z): docs/10-language-matrix.md updated: Go promoted to **VERIFIED, in a container** in the matrix table, gopls added to the provider-capabilities table with the both-directions note, the "pending reconciliation" section rewritten as "reconciled", and a new "Bidirectional implementation answers" subsection carrying the six-edge evidence and the tie-break reasoning. Full local gate green after this batch.
