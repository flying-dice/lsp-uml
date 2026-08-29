---
column: backlog
labels: [infra]
priority: med
updatedAt: 2026-08-29T21:50:00.000Z
---
# CI pipeline

Set up continuous integration for the workspace scaffolded in card 03: lint, typecheck, unit tests, and extension-host integration tests on every push and pull request. Extension tests need a headless VS Code (xvfb on Linux), and the webview package from card 09 should build in the same pipeline once it exists.

## Checklist

- [ ] Create the CI workflow: install, lint, typecheck, unit tests with caching
- [ ] Run extension-host tests headlessly via @vscode/test-electron under xvfb
- [ ] Build all packages (extension + webview) and fail on bundle errors
- [ ] Add a packaging step (vsix build) as a smoke check and CI artifact
- [ ] Gate merges on green CI and add a status badge
