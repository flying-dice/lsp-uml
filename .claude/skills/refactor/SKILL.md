---
name: refactor
description: Pick highest-scored clean-code TODO, fix it, stop. Loop handles repetition.
---

One pass = one fix.

1. Scan for `TODO: clean-code -` markers.
2. Pick highest-scored.
3. Fix. Remove marker. A fix must not cross an architectural boundary to land (renderers stay on the IR, harvest keeps the provider commands) — if the real fix needs a boundary or stack change, raise a `decisions/NN-slug.md` (Proposed) instead of forcing it.
4. Once the workspace is scaffolded: `npm run typecheck`, then the tests for the touched area (`npm run test` / vitest; the @vscode/test-electron suite if harvest or extension-host code is involved). Pre-scaffold (markdown-only): verify RepoDoc format and links still hold.
5. Report: what, where, score. Journal it on the relevant board card's `## Comments` with `path:line`.
6. Stop.

All markers ≤ 0.5 → report "clean", stop.
No markers → report "clean", stop.
