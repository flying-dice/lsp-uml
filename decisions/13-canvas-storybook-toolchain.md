---
status: Accepted
date: 2026-08-30
---
# Decision 13 — Storybook on vite 5, validated by the test-runner

## Context

`boards/project-backlog/27-canvas-storybook.md` asks for Storybook over the
canvas components, with interaction tests that are *run*, not merely authored.

The obstacle was inherited from card 09, and is worth restating precisely,
because the folklore version of it ("this repo cannot use Vite") is wrong and
would have led us to the most invasive option:

> Current Vite is 8.x. The **newest** `@sveltejs/vite-plugin-svelte` (7.x) peers
> on `vite ^8`. This repo's `vitest@2` depends on `vite ^5`. Installing the
> newest plugin therefore ends in `npm ERESOLVE`, which is why
> `webview/canvas/build.mjs` is esbuild.

That is a statement about *one plugin's newest major*, not about Vite. Storybook
was measured rather than assumed:

| package | version | vite peer | other peers |
| --- | --- | --- | --- |
| `storybook` | 10.5.10 | — | — |
| `@storybook/svelte-vite` | 10.5.10 | `^5 \|\| ^6 \|\| ^7 \|\| ^8` | `svelte ^5`, `@sveltejs/vite-plugin-svelte ^2 … ^7` |
| `@storybook/sveltekit` | 10.5.10 | `^5 \|\| ^6 \|\| ^7 \|\| ^8` | `svelte ^5` |
| `@sveltejs/vite-plugin-svelte` | 4.0.4 | `^5.0.0` | `svelte ^5.0.0` |
| `@sveltejs/vite-plugin-svelte` | 7.3.0 | `^8.0.0` | `svelte ^5.46.4` |
| `@tailwindcss/vite` | 4.3.3 | `^5.2.0 \|\| ^6 \|\| ^7 \|\| ^8` | — |

`vite@5.4.21` is *already installed* — vitest 2.1.9 put it there. Storybook 10
accepts it, and `@sveltejs/vite-plugin-svelte@4.0.4` is the major that peers on
it. So the peer graph resolves with no upgrade to anything:

```
$ npm install --dry-run --save-dev storybook@10.5.10 @storybook/svelte-vite@10.5.10 \
    @storybook/test-runner@0.24.4 vite@^5.4.0 @sveltejs/vite-plugin-svelte@4.0.4
added 503 packages in 13s            # no ERESOLVE, no --legacy-peer-deps
```

The second question was how to *run* the stories headlessly:

| runner | peers | verdict |
| --- | --- | --- |
| `@storybook/addon-vitest` 10.5.10 | `vitest ^3 \|\| ^4`, `@vitest/browser ^3 \|\| ^4` | would force a vitest major upgrade on all five existing suites |
| `@storybook/test-runner` 0.24.4 | `storybook` only (bundles its own jest 30 + playwright) | no interaction with the repo's test toolchain at all |

## Decision

**Storybook 10 with `@storybook/svelte-vite`, on the vite 5 already in the tree,
validated headlessly by `@storybook/test-runner`.** Concretely:

- devDependencies (exact pins, as the canvas stack already is):
  `storybook`, `@storybook/svelte-vite`, `@storybook/test-runner` 0.24.4,
  `@sveltejs/vite-plugin-svelte` 4.0.4, `vite` 5.4.21, `@tailwindcss/vite`
  4.3.3.
- `vite` becomes an explicit devDependency rather than a transitive one. It is
  the same resolved version vitest already had; making it direct states the
  constraint out loud instead of leaving it to hoisting.
- **No root `vite.config.ts`.** `@storybook/svelte-vite` does not add
  `vite-plugin-svelte` itself — it merges the project's Vite config — but a root
  config would also be read by vitest whenever its own config is absent. The two
  plugins are added in `.storybook/main.ts`'s `viteFinal`, scoped to Storybook.
- **The webview build does not change.** `npm run build` is still esbuild +
  `esbuild-svelte` (webview/canvas/build.mjs). Vite exists here for Storybook
  and for vitest's transform, and ships nothing.
- **vitest stays on 2.** Option (b) — upgrade vitest so the Storybook vitest
  addon fits — was rejected: it is a change to every existing suite bought in
  exchange for a runner we do not need.
- Option (c) — an isolated `package.json` in a sub-directory so Storybook's tree
  never meets the root's — was rejected as unnecessary once (a) resolved
  cleanly. It would also have cost the thing that makes these stories worth
  having: they import the *real* components, the real `graph.ts`, and the real
  `app.css`, and a second dependency tree would have meant a second copy of
  svelte and two svelte runtimes in one page.
- `npm run test:storybook` (`scripts/testStorybook.mjs`) builds Storybook,
  serves `storybook-static` from a twenty-line node server, and runs
  `test-storybook` against it. The documented recipe is
  `concurrently` + `http-server` + `wait-on`; three dependencies to serve one
  directory is not a trade this repo makes.
- CI runs it in the `integration` stage (`integration:storybook`), beside
  `integration:render`, which already caches the Playwright Chromium it needs.

## Consequences

- Storybook adds ~500 packages to `devDependencies`. None of them are in the
  VSIX: `.vscodeignore` excludes `.storybook/**` and `storybook-static/**`, and
  `npm run package` already passes `--no-dependencies`.
- The canvas now has two bundlers pointed at it — esbuild for the artifact,
  Vite for the stories. They can drift: a `svelte` compiler option set in one
  and not the other would make a story lie. The mitigation is that the story
  harness renders components through the same `nodeTypes`/`edgeTypes` wiring as
  `App.svelte`, and that `npm run build` is a separate gate that would fail on
  its own.
- `@storybook/test-runner` is jest-based and its `jest-process-manager` and
  `expect-playwright` transitive deps are deprecated. It is the runner Storybook
  still ships for non-vitest projects; the day this repo moves to vitest 3+ for
  other reasons, `@storybook/addon-vitest` becomes the better fit and this
  decision should be revisited.
- Stories live under `webview/canvas/src/stories/`, so `svelte-check` type-checks
  them (verified: a deliberate type error there fails `npm run typecheck`) and
  the eslint boundary rules apply to them as `webview/**/*.ts`. They are also
  inside `app.css`'s Tailwind `@source` glob; the harness therefore uses only
  classes the components already use, and the shipped `canvas.css` is
  byte-identical with and without the stories directory present (verified).
- Adding `vite` as a direct devDependency does not change `npm test`: vitest
  reads `vitest.config.ts` and resolved the same `vite@5.4.21` before this
  change. All 375 unit tests, 12 render tests and the extension-host suites were
  re-run green after the install.
