---
column: review
labels: [bug, backend]
priority: high
agent: claude
live: false
updatedAt: 2026-08-30T06:00:00.000Z
---
# Harvest treats jdtls syntax-server answers as warm

jdtls in Hybrid launch mode serves documentSymbol from a syntax-only server within ~1.3s while the real server is still importing the project, so src/harvest/vscodeSymbolSource.ts:211-227 concludes "warm" and produces an edge-free Java diagram whose completeness note reads like a statement about the user's code. Found by the card-12 matrix work (see its journal); fixed in the test harness only — the product path still has the bug. Likely fix direction: don't treat first symbols as readiness when an implementation/hierarchy probe still returns empty; consider a per-language readiness probe or a delayed re-harvest.

## Checklist

- [x] Reproduce outside the harness (open corpus/java, first diagram)
- [x] Design readiness detection that distinguishes syntax-server answers from real ones
- [x] Fix in src/harvest with tests (matrix must stay green)
- [x] Consider a "still indexing — diagram may be incomplete, will improve on refresh" note

## Comments

- **claude** (2026-08-30T05:58:00.000Z): Located the bug precisely before touching it. `warm` was never the damage: it only gates whether the cold-start ladder is paid when a whole scope comes back *empty*, and under Hybrid the scope is not empty — the syntax server fills it. The damage is one layer down, in the hierarchy pass, which asked every type for its implementors, heard `[]` from a server with no implementation provider registered, and wrote a note that reads as a fact about the user's code. So the fix belongs at the hierarchy pass, not at the symbol read, and the flag's meaning is now documented as "some documentSymbol query answered — and that is all it means" (src/harvest/passes/structure.ts:24-33).
- **claude** (2026-08-30T05:58:30.000Z): The rule, in a new pure module src/harvest/readiness.ts: **an empty answer proves nothing, a non-empty answer proves a lot.** A leaf class genuinely has no subtypes, so `[]` is uninformative; but any non-empty reply proves the provider is registered *and* indexed. Readiness for the hierarchy pass is therefore `HierarchyObservation.answered` — "some hierarchy query, anywhere in this harvest, came back non-empty" (src/harvest/readiness.ts:38-56). Recorded from the raw provider reply *before* hits are filtered (src/harvest/passes/hierarchy.ts:152-157), because tsserver's self-hit is discarded as an edge yet still proves the provider is up.
- **claude** (2026-08-30T05:59:00.000Z): Bounded re-probe, never a spin. `reprobeUntilAnswered` (src/harvest/readiness.ts:100-141) waits on a finite ladder — `HIERARCHY_REPROBE_DELAYS_MS = [750, 2500]`, ~3.2s total — and each round asks only `HIERARCHY_REPROBE_SAMPLE = 3` types "is anything answering yet?"; only a yes buys a second full sweep. Three exits and none of them is "keep going": the observation stops looking cold, the delays run out, or the harvest is cancelled. Deliberately in the *pure* module rather than the pass: a wait loop that only runs against a live jdtls is a loop nobody can test.
- **claude** (2026-08-30T05:59:30.000Z): The honest note (src/harvest/readiness.ts:157-181). Two texts, and the difference is the whole card. Server demonstrably answered → the old text, because "no edges" is then a fact about the code and the scope. Server answered nothing → "…the language server answered no hierarchy query at all — it may still be indexing this project, in which case refreshing the diagram may improve it. Otherwise the code has no hierarchy, every supertype lies outside the harvested scope, or this server has no implementation provider." "No provider" survives as one alternative after *Otherwise*, never as the diagnosis, because after a bounded wait we genuinely cannot tell it from indexing. A cold jdtls takes minutes, so in that case it is the note and not the patience that does the work — and the diagram is still published, unchanged.
- **claude** (2026-08-30T06:00:00.000Z): Tested with the cold window simulated rather than waited for — the matrix harness cannot give this, because a real Hybrid window is minutes wide and depends on how fast a Maven import runs. 15 cases in src/harvest/readiness.test.ts: a probe that starts answering on round 2 re-sweeps and stops spending delays; a probe that never answers publishes the cold result untouched after exactly the budget; a first sweep that already heard something never waits at all; cancellation stops the ladder; a scope with no queryable types does nothing. Also asserted: the budget is finite by construction, and neither note text can leak an error name or a stack frame (features/graceful-degradation.feature:44).
- **claude** (2026-08-30T06:00:30.000Z): Verified green with no measurable cost. `npm run test:integration` is unchanged at **124 passing + 1 pending in 34s** — the re-probe never fires on TypeScript because tsserver's self-hit makes `answered` true on the first sweep, which is exactly the design intent. `npm run test:matrix` 37 passing + 14 pending, Java row still 11 entities / 3 relationships. docs/10-language-matrix.md "The jdtls trap" rewritten from "a product bug, not just a test one" to the rule that now governs it, and the "readiness that means what it says" line moved to done.
