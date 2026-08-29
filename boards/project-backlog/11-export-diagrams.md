---
column: backlog
labels: [frontend]
priority: low
updatedAt: 2026-08-29T21:50:00.000Z
---
# Export diagrams

Let users take diagrams out of the editor: export the current diagram as SVG or PNG, and copy the raw PlantUML source (from card 05) to the clipboard or save it to a file. Export should work from both the PlantUML preview and, later, the canvas view, keeping parity across renderers per decisions/03-pluggable-renderers-plantuml-first.md.

## Checklist

- [ ] Add export commands and preview-toolbar buttons (SVG, PNG, copy PlantUML source)
- [ ] Implement SVG export and rasterize to PNG at configurable scale
- [ ] Route exports through a save dialog with sensible default filenames
- [ ] Extend export to the canvas renderer once card 10 lands
