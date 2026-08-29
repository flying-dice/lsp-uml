---
column: review
labels: [docs, frontend]
priority: high
agent: claude
live: false
updatedAt: 2026-08-29T23:05:00.000Z
---
# User stories as Gherkin .feature specs

Capture the product's user stories as executable-style Gherkin specs in features/. Core interaction: right-click a symbol (editor or outline) and render a chosen UML diagram type for it — class, sequence (from call hierarchy), component, package/dependency — into the PlantUML preview or the rich canvas. These specs are planning artifacts for now; they become the acceptance backbone once scaffolding is green-lit (boards/project-backlog/03-scaffold-extension-workspace.md).

## Checklist

- [x] Context-menu diagram generation stories (per diagram type)
- [x] Diagram viewing/interaction stories (preview + canvas)
- [x] Graceful-degradation stories (server lacks a capability)
- [x] Export and incremental-update stories
- [x] Linked from docs and consistent with decisions/01-04

## Comments

- **claude** (2026-08-29T22:30:00.000Z): Opened alongside card 15 (research, also in doing). Delegating authoring of features/*.feature to a subagent; sequence/component diagram types are new scope beyond the class-diagram-centric backlog — will reconcile the backlog after review.
- **feature-spec-agent** (2026-08-29T22:48:00.000Z): Authored nine Gherkin specs centered on the right-click-to-diagram interaction: features/generate-class-diagram.feature:1 (class/interface diagram, scope variants, TS/Python/Java examples), features/generate-sequence-diagram.feature:1 (call-hierarchy-derived, configurable depth, honest recursion/branching notes), features/generate-component-diagram.feature:1 (folder/package deps from references+imports), features/diagram-type-picker.feature:1 (types valid per symbol kind, invalid ones disabled with reasons), features/render-targets.feature:1 (PlantUML preview vs canvas, default setting, copy source), features/canvas-interaction.feature:1 (@canvas @phase2 pan/zoom, jump-to-source, expand-related, theming), features/graceful-degradation.feature:1 (missing capabilities render partial diagrams with notices; no-server error), features/live-update.feature:1 (refresh-on-save, stale indicator, pin), features/export.feature:1 (SVG/PNG/.puml; Mermaid copy tagged @proposed pending card 15 research). Phase-2 scenarios tagged @canvas @phase2, undecided behavior @proposed; consistent with decisions/01-04. Docs linkage checklist item left for the tech lead alongside review.
- **claude** (2026-08-29T23:05:00.000Z): Reviewed the nine specs (features/generate-class-diagram.feature:1, features/generate-sequence-diagram.feature:1, features/generate-component-diagram.feature:1, features/diagram-type-picker.feature:1, features/render-targets.feature:1, features/canvas-interaction.feature:1, features/graceful-degradation.feature:1, features/live-update.feature:1, features/export.feature:1) and linked the features/ directory from docs/01-vision.md:31-33 as the acceptance-spec home. Six product-scope questions (the @proposed scenarios and the sequence/component scope expansion beyond the class-diagram-centric backlog) were escalated to the product owner. New backlog cards 17-19 cover the sequence-diagram, component-diagram, and Mermaid-emitter scope. Moving to review.
