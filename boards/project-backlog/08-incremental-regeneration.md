---
column: backlog
labels: [backend, perf]
priority: med
updatedAt: 2026-08-29T21:50:00.000Z
---
# Incremental regeneration on document change/save

Keep an open diagram live as the user edits: re-harvest only the affected documents on change/save, patch the UML IR rather than rebuilding it, and push the delta to the active renderer. The stable node/edge IDs from decisions/02-language-neutral-uml-ir.md make diffing possible; debouncing and scoping keep us from hammering the language server.

## Checklist

- [ ] Watch document change/save events scoped to files that contributed to the current diagram
- [ ] Debounce and coalesce bursts of edits before re-harvesting
- [ ] Re-harvest only affected files and diff/patch the IR using stable IDs
- [ ] Propagate deltas to the preview so it updates without a full redraw/flicker
- [ ] Benchmark regeneration latency on a medium-sized workspace and record the numbers
