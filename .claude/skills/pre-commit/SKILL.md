---
name: pre-commit
description: Use before every git push — mandatory quality gate, no exceptions
---

Before push. No exceptions.

0. **Planning-phase gate first.** If the diff adds source code (`src/`, `webview/`, `package.json`, build config) and the product owner has not green-lit scaffolding (boards/project-backlog/03), the push is blocked — full stop. Doc/board/decision changes proceed.
1. **Run `change-review`** on the outgoing change — correctness, unhappy paths, tests. Any `bug`/`issue` → blocked. Fix it.
2. **Run `clean-code-review`** on the same change — SRP/DRY/naming/coupling/dead-code/KISS. It tags violations as `// TODO: clean-code - <score> - <CAT>: …` markers.
3. **RepoDoc + decision hygiene** — always applicable, code or not:
   - Board files touched follow the format contract in `.claude/skills/repodoc-workflow/SKILL.md` (inline lists, valid frontmatter keys, `updatedAt` bumped, gates honestly recorded).
   - Any significant technical choice the diff embodies (PlantUML jar/server/WASM path, bundler, message-bridge shape) has a `decisions/NN-slug.md` (status: Proposed) — the decision lands BEFORE or WITH the change, never after.
4. **Mechanical gates** (once the workspace is scaffolded) — all blocking, none of them eyeballable:
   - `npm run lint` — every warning is an error. No inline disable without a named reason on the same line.
   - `npm run typecheck` — clean across extension and webview tsconfigs.
   - Boundary scan — no `vscode` import or provider-command call outside `src/harvest/` and `src/extension.ts`; nothing in `src/render/*` or `webview/` importing from `src/harvest/`; webview↔host traffic only through the typed message bridge. Script it when the scaffold lands; until then, grep and eyeball the diff.
   - Clean-code marker scan — `TODO: clean-code -` with score **> 0.5** → blocked (fix it, or run `refactor` to clear the highest-scored one at a time).
5. **`npm run test`** (vitest; plus the @vscode/test-electron suite when harvest or extension-host code changed) after every fix — once the workspace is scaffolded.
6. Re-run from step 1. Repeat until `change-review` is clean **and** every gate is green.

Only then push.
