---
column: backlog
labels: [bug, backend]
priority: med
updatedAt: 2026-08-30T01:30:00.000Z
---
# Rust: members in impl blocks are dropped and hierarchy hits rejected

rust-analyzer puts methods inside impl-block symbols, which src/harvest/mapSymbols.ts:261-269 walks through and drops, so Rust entities show struct fields only (no methods); and resolveDeclarationAt rejects real implementation-provider hits because they land on impl items rather than type identifiers — 0/3 hierarchy edges on the Rust corpus. Both gaps are pinned by test:matrix assertions (fixing them must flip those tests deliberately). Found by card 12; see docs/10-language-matrix.md Rust row.

## Checklist

- [ ] Map impl-block children onto the impl'd type's entity (associate by target type name/location, zero-parser rules apply)
- [ ] Accept implementation hits that resolve to an impl item's target type
- [ ] Flip the pinned test:matrix expectations for Rust and keep all other rows green
