---
column: backlog
labels: [frontend]
priority: med
updatedAt: 2026-08-29T21:50:00.000Z
---
# Rich canvas webview: svelte-flow + shadcn-svelte scaffold and message bridge

Stand up the second renderer surface chosen in decisions/04-canvas-ui-svelte-flow-shadcn.md: a webview package built with Svelte, svelte-flow, and shadcn-svelte, plus a typed message bridge between the extension host and the webview. This card is scaffold and plumbing only — an empty canvas that boots inside VS Code, receives messages, and hot-reloads during development; actual IR rendering is card 10.

## Checklist

- [ ] Create the webview package with Svelte + Vite build emitting CSP-compliant bundles
- [ ] Integrate svelte-flow with a minimal placeholder graph and shadcn-svelte for chrome/controls
- [ ] Define a typed request/response + event protocol for extension-webview messaging
- [ ] Implement the bridge on both sides with webview state persistence across tab hides
- [ ] Set up a fast dev loop (watch build + webview reload) and document it
