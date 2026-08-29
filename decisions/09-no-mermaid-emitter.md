---
status: Accepted
date: 2026-08-30
---
# Decision 09 — No Mermaid emitter

## Context

docs/05-research-rendering.md suggested a Mermaid classDiagram emitter as a cheap third renderer (GitHub renders it natively), tracked as backlog card 19 and an @proposed scenario in features/export.feature.

## Decision

The product owner dropped it (2026-08-30). Card 19 is deleted and the export spec scenario removed. PlantUML (offline via @plantuml/core) and the interactive canvas are the two renderers.

## Consequences

One fewer emitter to keep in fidelity-parity with the IR. If Mermaid demand appears later, the research in docs/05 still applies — reopen with a new card rather than resurrecting this one.
