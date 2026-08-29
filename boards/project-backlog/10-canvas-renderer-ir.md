---
column: backlog
labels: [frontend]
priority: med
updatedAt: 2026-08-29T21:50:00.000Z
---
# Canvas renderer: interactive svelte-flow rendering of the UML IR

Render the UML IR (decisions/02-language-neutral-uml-ir.md) as interactive svelte-flow nodes and edges on the canvas scaffolded in card 09: class nodes with member compartments, UML-styled edges for inheritance/implementation/association, auto-layout, and pan/zoom/select. Registered as a second renderer behind the interface from decisions/03-pluggable-renderers-plantuml-first.md, styled with VS Code theme tokens so it looks native in light, dark, and high-contrast themes — per decisions/04-canvas-ui-svelte-flow-shadcn.md.

## Checklist

- [ ] Design the class node component: name, stereotype, field/method compartments, visibility icons
- [ ] Implement custom edge types with UML markers (hollow triangle, dashed implements, association)
- [ ] Add automatic layout (e.g. layered/dagre-style) with sensible defaults for class diagrams
- [ ] Bind styling to VS Code theme CSS variables and verify light/dark/high-contrast
- [ ] Wire node click-through to source locations via the message bridge
- [ ] Register the canvas as a renderer implementation alongside PlantUML
