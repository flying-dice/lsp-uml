---
column: backlog
labels: [bug, frontend]
priority: low
updatedAt: 2026-08-30T14:30:00.000Z
---
# Canvas sequence view: long self-call labels clip under activation bars

Found during gallery work (card 32): in the canvas sequence view, a recursive/self-call with a long label renders the label underneath its own activation bar and comes out clipped. Rejected a gallery shot because of it — real rendering edge case in webview/canvas sequence projection, not gallery-specific.

## Checklist

- [ ] Reproduce with a long-labelled self-call (the emitSequenceDiagram walk from card 32's journal shows it)
- [ ] Fix label placement for self-messages in the sequence projection
- [ ] Storybook story pinning the case
