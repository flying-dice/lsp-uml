---
status: Accepted
date: 2026-08-30
---
# Decision 11 — Containerized per-language conformance suite

## Context

The language matrix (card 12, docs/10-language-matrix.md) could only verify languages whose toolchains happened to exist on the host — Go and C# skipped locally. Bundling every toolchain into one image was considered and rejected by the product owner.

## Decision

Per-language Docker images (ci/docker/base + ci/docker/&lt;lang&gt;), each carrying Node, the VS Code test harness, one language's toolchain, and its pre-installed extension. These images are the conformance suite's runtime everywhere: six parallel strict (fail-not-skip) GitLab CI jobs, a local `npm run conformance` docker orchestrator so devs need no language toolchains installed, and per-language .devcontainer/ configs for interactive use. `test:matrix` on a bare host remains the degraded skip-with-reason path.

## Consequences

CI and local runs share one environment (no "works on my machine" drift for language servers); adding a language means adding one image + one matrix row. Costs: image build/registry maintenance, docker as a local dependency for full verification, and marketplace-extension licensing pinned per image (Pylance terms noted in docs/10).
