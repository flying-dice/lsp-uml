---
name: change-review
description: Review a set of changes (the staged diff, or a branch's diff) for correctness — before committing, pushing, or as a standalone pass
---

Review the change on its own merits. No session context assumed — the diff has to stand by itself.

## Process

1. **See exactly what changed** — the staged diff (`git diff --staged`), or a branch diff (`git diff <base>...HEAD`), plus `git status` for new files the change depends on. Review only what's in the change set.
2. Read the diff in context — what changed, why. Open the surrounding code the hunks touch; a hunk that reads fine alone can still break its caller. For a port change (the symbol-source port, the renderer port, the webview message types), check both sides: the interface and every implementation/consumer.
3. **Planning-phase check** — if the diff introduces source code or build tooling while the scaffolding card (boards/project-backlog/03) is still blocked on the product-owner green light, that is a `bug`-level finding regardless of the code's quality. Likewise a significant technical choice with no `decisions/NN-slug.md` (status: Proposed) is an `issue`.
4. **Run the checks the change touches** (once the workspace is scaffolded) — `npm run typecheck`, and the relevant tests (`npm run test` / vitest for IR and renderer changes; the @vscode/test-electron suite when harvest or extension-host code is involved). Scope to what the diff affects; don't rebuild the world. If a pipeline already ran these for this exact revision, trust its result — don't re-run. For markdown-only diffs, the "check" is the RepoDoc format contract and decision/doc consistency.
5. Devise unhappy-path scenarios (given/when/then) and run the ones the tests don't cover. A failed scenario → a full given/when/then in the finding so the author can turn it into a test.
6. **Test gap** — behaviour added with no test is a finding (`issue`), not a pass.
7. Report findings (format below). `bug`/`issue` **block**; `nit`/`question` don't.

## Checklist

Pass, fail, or `N/A — <reason>`. No blanks.

- [ ] Typecheck + affected tests pass (run, or confirmed green in a pipeline — not assumed; `N/A — pre-scaffold` while there is no code)
- [ ] New behaviour has tests
- [ ] Destructive/edge-case paths considered (provider commands returning null/empty, request cancellation, stale document versions, webview disposal)
- [ ] No silent reverts
- [ ] No unrelated changes, no debug/WIP leftovers (stray `console.log`, hardcoded test data, `.only`/`.skip` tests, commented-out code)
- [ ] Change does what its message/intent says — and its board card's journal points at it

## Comment format

```
**[type]** summary

detail
```

- `bug` — breaks at runtime (or breaks a project gate). Blocks.
- `issue` — wrong but won't crash (missing test, edge case, leak, missing decision record). Blocks.
- `nit` — non-blocking.
- `question` — answer before proceeding.

## Focus

Weight unhappy paths. The happy path probably works — the author just wrote it. Find where it falls apart: provider commands returning `undefined`, `null`, or `[]` (no language server running, server still indexing, language has no type/call-hierarchy provider), partial results for huge files, the document edited or closed mid-harvest (stale ranges, disposed URIs), cancellation tokens ignored, IR IDs that collide or churn between harvests (breaking incremental update and canvas layout), renderers fed an IR node kind they don't handle, PlantUML output that silently drops relationships, webview messages with no reply path or arriving after disposal, `vscode` or raw LSP types leaking across the harvest→IR or IR→renderer boundary, silent reverts, debug/WIP code sneaking in.

## Ignore

Style a formatter/linter already enforces. "I'd do it differently." Re-running a check a pipeline already passed for this revision. Anything outside the change under review.
