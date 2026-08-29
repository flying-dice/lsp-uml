---
column: review
labels: [infra, docs]
priority: high
agent: claude
live: false
updatedAt: 2026-08-29T23:40:00.000Z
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
