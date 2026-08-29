---
column: backlog
labels: [backend]
priority: med
updatedAt: 2026-08-29T23:05:00.000Z
---
# Component diagrams from workspace symbols

Generate component/package diagrams showing folder- and package-level dependencies, per features/generate-component-diagram.feature. Entities come from grouping harvested symbols by folder/package; edges come from aggregating cross-file reference and definition evidence up to the folder level. Coarser than class diagrams, so it tolerates sparse servers well.

## Checklist

- [ ] Define grouping rules (folder vs language package) and the component-level IR shape
- [ ] Aggregate cross-file references/definitions into inter-component dependency edges
- [ ] Emit PlantUML component-diagram text behind the renderer port
- [ ] Cover the scenarios in features/generate-component-diagram.feature, including scope selection
