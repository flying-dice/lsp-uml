---
column: backlog
labels: [bug, backend]
priority: med
updatedAt: 2026-08-30T16:40:00.000Z
---
# gopls: implementation provider answers both directions, duplicating edges

First containerized Go conformance run (card 13 journal, docs/10 "First containerized measurement of Go") found gopls answers executeImplementationProvider both ways: harvesting corpus/go yields the 3 expected implementation edges PLUS the same 3 reversed as inheritance. The harvest hierarchy pass (src/harvest/mapSymbols.ts relationshipsFromImplementations) assumes sub→super answers only (a tsserver-era assumption). matrix:go stays honestly red in the container until reconciled — fix in harvest (direction detection or edge de-dup preferring implementation when both directions resolve), then flip the Go row's expectations green.

## Checklist

- [ ] Reproduce via npm run conformance go
- [ ] Decide: direction detection (which endpoint is the interface?) vs kind-aware de-dup
- [ ] Fix with unit tests; TS/Java/Python/Rust rows must stay green
- [ ] Go conformance row goes green; update docs/10
