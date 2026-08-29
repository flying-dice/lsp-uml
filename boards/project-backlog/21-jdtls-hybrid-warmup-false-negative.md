---
column: backlog
labels: [bug, backend]
priority: high
updatedAt: 2026-08-30T01:30:00.000Z
---
# Harvest treats jdtls syntax-server answers as warm

jdtls in Hybrid launch mode serves documentSymbol from a syntax-only server within ~1.3s while the real server is still importing the project, so src/harvest/vscodeSymbolSource.ts:211-227 concludes "warm" and produces an edge-free Java diagram whose completeness note reads like a statement about the user's code. Found by the card-12 matrix work (see its journal); fixed in the test harness only — the product path still has the bug. Likely fix direction: don't treat first symbols as readiness when an implementation/hierarchy probe still returns empty; consider a per-language readiness probe or a delayed re-harvest.

## Checklist

- [ ] Reproduce outside the harness (open corpus/java, first diagram)
- [ ] Design readiness detection that distinguishes syntax-server answers from real ones
- [ ] Fix in src/harvest with tests (matrix must stay green)
- [ ] Consider a "still indexing — diagram may be incomplete, will improve on refresh" note
