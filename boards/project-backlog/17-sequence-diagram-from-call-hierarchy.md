---
column: backlog
labels: [backend]
priority: high
updatedAt: 2026-08-29T23:05:00.000Z
---
# Sequence diagrams from call hierarchy

Generate sequence diagrams for a chosen method by walking outgoing calls via `prepareCallHierarchy` + `provideOutgoingCalls` to a configurable depth, per features/generate-sequence-diagram.feature. This is the phase-2 harvest data from decisions/07-phased-harvest-strategy.md put to a second use: the same outgoing-call edges that yield class-diagram dependencies become lifelines and messages. Static call hierarchy cannot see runtime branching or dispatch, so the spec's honest recursion/branching notes apply.

## Checklist

- [ ] Define the sequence-diagram IR shape (lifelines, messages, activation, depth cutoff markers)
- [ ] Harvest outgoing-call chains from the selected method with depth limit and cycle detection
- [ ] Map call chains to lifelines/messages, collapsing repeated callees per features/generate-sequence-diagram.feature
- [ ] Emit PlantUML sequence-diagram text behind the renderer port
- [ ] Degrade gracefully when the server lacks call hierarchy (notice per features/graceful-degradation.feature)
