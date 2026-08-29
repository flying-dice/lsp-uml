---
column: review
labels: [infra, docs]
priority: high
agent: claude
live: false
updatedAt: 2026-08-30T10:10:00.000Z
---
# Language fixture corpus for provider-command validation

Build the mirrored test corpus under corpus/ — one library-lending domain model implemented in six languages — per the contract in docs/06-test-corpus.md. Explicitly requested by the product owner as test data now (exempt from the planning-phase gate: fixtures only, no extension source). Immediate consumer is the card 01 spike, which validates the provider commands from docs/04-research-lsp-capabilities.md against each fixture; later it becomes the fixture base for card 12's automated matrix.

## Checklist

- [x] TypeScript fixture (corpus/typescript/)
- [x] Java fixture (corpus/java/)
- [x] Go fixture (corpus/go/)
- [x] Rust fixture (corpus/rust/)
- [x] Python fixture (corpus/python/)
- [x] C# fixture (corpus/csharp/)
- [ ] Verify each fixture indexes cleanly in its language server (needs the card-01 spike)

## Comments

- **corpus-agent** (2026-08-29T23:40:00.000Z): Designed the shared lending-domain contract in docs/06-test-corpus.md:1-107 (feature checklist table at docs/06-test-corpus.md:22-35, layout, per-language deviations), then implemented it six times: TypeScript in corpus/typescript/src/domain/media.ts:3 + corpus/typescript/src/services/lendingService.ts:6 (10 files, tsc --noEmit green); Java in corpus/java/src/main/java/com/lspuml/corpus/domain/MediaItem.java:4 + services (12 files, javac green); Go with embedding + interfaces in corpus/go/domain/media.go:8-13 and generics in corpus/go/services/repository.go:5 (9 files); Rust traits/impls in corpus/rust/src/domain/media.rs:5 + corpus/rust/src/services/lending_service.rs:8 (12 files, cargo check green); Python ABC/Protocol/Generic in corpus/python/lending/domain/media.py:8 + corpus/python/lending/services/lending_service.py:11 (12 files, compileall green); C# in corpus/csharp/Domain/MediaItem.cs:4 + corpus/csharp/Services/LendingService.cs:6 (11 files). Go and C# could not be compiler-verified locally (no go/dotnet toolchain on this machine) — covered by the unticked verification item. Deviations noted in docs/06-test-corpus.md:73-99: Go maps inheritance to embedding + interface satisfaction, Rust to trait impls only, C# names the interface INotifier, Python's Notifier is an explicitly subclassed Protocol.

- **opus-matrix** (2026-08-30T10:10:00.000Z): Card 12's matrix now indexes four of the six fixtures against **real language servers**, so the last checklist item is four-sixths done — left unticked because it says *each* fixture. Verified clean, with no mismatch against the docs/06-test-corpus.md contract: **corpus/typescript** (tsserver, 11 entities + 3 edges), **corpus/java** (jdtls via redhat.java, 11 + 3, `pom.xml` imported as a Maven project with no network), **corpus/python** (Pylance, 11 + 3, `pyproject.toml` resolved once the fixture is its own workspace root), **corpus/rust** (rust-analyzer, 11 entities with exact kinds — traits as `interface`, structs as `struct`, `LoanStatus` as `enum`; the zero edges and missing methods are harvest gaps, not fixture problems, and are pinned in src/test/integration/matrixLanguages.ts:236-263). Evidence and per-language numbers: docs/10-language-matrix.md:1-138; the harness is src/test/integration/matrix.test.ts:1-498, run with `npm run test:matrix`. **Still unverified: corpus/go and corpus/csharp** — no `go` toolchain and no `dotnet` SDK on this machine, so gopls and the Roslyn LSP could not be started at all; the matrix skips both with that reason rather than pretending. Both fixtures also remain compiler-unverified from this card's own note, so the two gaps coincide. A machine or CI job with those toolchains closes this item without any new test code — see the CI table at the end of docs/10-language-matrix.md. One incidental fixture observation, no action needed: jdtls reports the generic store as `Repository<T>` and Pylance reports `Notifier`/`LoanStatus` as plain classes; both are server naming, and the fixtures match docs/06 exactly.
