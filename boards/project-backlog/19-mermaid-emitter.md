---
column: backlog
labels: [backend]
priority: low
updatedAt: 2026-08-29T23:05:00.000Z
---
# Mermaid emitter

Emit Mermaid `classDiagram` text as a cheap third renderer behind the existing renderer interface — great for pasting into GitHub READMEs and markdown docs, which render Mermaid natively. The rendering research (docs/05-research-rendering.md) concluded a Mermaid *pivot* is not warranted but an emitter is near-free: same IR in, different text out. Currently tagged @proposed in features/export.feature pending product-owner confirmation.

## Checklist

- [ ] Map IR entities/members/relationships to Mermaid classDiagram syntax (visibility, generics `~T~`, `<<interface>>`/`<<enumeration>>`)
- [ ] Implement the emitter behind the renderer port, sharing structure with the PlantUML emitter where sensible
- [ ] Document known fidelity gaps vs PlantUML (no association classes, no nested packages) from docs/05-research-rendering.md
- [ ] Wire "copy as Mermaid" into export and de-@proposed features/export.feature once accepted
