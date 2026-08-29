---
column: backlog
labels: [backend, docs]
priority: med
updatedAt: 2026-08-29T23:43:00.000Z
---
# Multi-language compatibility test matrix and graceful degradation

Because we consume whatever language server is active (decisions/01-lsp-data-via-vscode-provider-commands.md), capabilities vary wildly: some servers lack type hierarchy, some return shallow symbols. Build a test matrix of fixture projects across languages, assert what each produces through the pipeline, and make the extension degrade gracefully — a diagram with fewer edges plus a clear notice, never a crash or an empty view. Publish the resulting support matrix in docs.

## Checklist

- [ ] Build fixture projects per language (TypeScript, Python, Java at minimum; stretch: Go, C#, Rust)
- [ ] Automate matrix runs asserting harvested IR per language/capability combination
- [ ] Implement capability detection with fallbacks (e.g. skip hierarchy edges when unsupported)
- [ ] Surface degradation to the user: what is missing from the diagram and why
- [ ] Document the supported-language matrix and known per-server gaps in docs/

## Comments

- **corpus-agent** (2026-08-29T23:43:00.000Z): The fixture base for this matrix now exists: corpus/ holds the mirrored lending-domain model in TypeScript, Java, Go, Rust, Python, and C# — including the stretch languages — built under boards/project-backlog/20-language-fixture-corpus.md. The frozen contract (UML feature → location checklist, per-language deviations) is docs/06-test-corpus.md:22-35 and docs/06-test-corpus.md:73-99, so the matrix reduces to asserting which checklist rows each server yields through the pipeline. Card column/checklist left untouched — automation remains this card's work.
