import js from '@eslint/js';
import tseslint from 'typescript-eslint';

/*
 * Import-boundary enforcement (CLAUDE.md "Hard boundaries",
 * .claude/skills/ddd-hexagonal/SKILL.md "The enforcement").
 *
 * What these rules actually enforce — they are deliberately syntactic, so read
 * this as "cheap tripwires", not a proof:
 *
 *   1. src/ir/**, src/render/**, src/canvasBridge/**, src/threeBridge/**,
 *      webview/** may not import `vscode`. The IR is the core domain and must
 *      run under bare vitest; renderers consume the IR only; a webview bridge
 *      is shared source compiled into *both* the extension host and a browser
 *      bundle, so a `vscode` import there would break the webview build
 *      outright. Exact module-name match, so it cannot be dodged except by a
 *      dynamic require (reviewers catch that).
 *   2. src/render/**, src/canvasBridge/**, src/threeBridge/**, webview/** may
 *      not import from src/harvest/**.
 *      Matches relative and aliased specifiers containing a `harvest` segment.
 *      A renderer that needs harvest data needs a richer IR instead.
 *   2b. src/app/** may not import from src/harvest/** either (CLAUDE.md
 *      boundary 4, added by card 31). `src/app/` is the use-case layer: it
 *      *states* the driven-side contracts (`src/ir/ports.ts`) and the
 *      composition root chooses which adapter satisfies them. A use case that
 *      names `VscodeSymbolSource` — or even the harvest barrel — has stopped
 *      being a use case and become a second composition root. Same syntactic
 *      shape as rule 2, and the same limit: a dynamic require slips through.
 *      Note this is one *half* of boundary 4; the rest of it (no reaching past
 *      src/render's barrel, no importing webview/) is review-enforced, because
 *      a deep import into src/render is legitimate from src/render itself and
 *      the rule cannot tell the two apart without a per-file allow-list.
 *   3. Only src/harvest/** may execute VS Code *provider* commands.
 *      Approximated by flagging any `…executeCommand(…)` call that has a
 *      `'vscode.execute…' | 'vscode.prepare…' | 'vscode.provide…'` string
 *      literal somewhere in its arguments. Ordinary command execution
 *      (`executeCommand('setContext', …)`) stays legal everywhere, and a
 *      command name built at run time slips through — accepted trade-off.
 */

const noVscodeImport = {
  paths: [
    {
      name: 'vscode',
      message:
        'Boundary: only src/harvest/** and src/extension.ts may import vscode. Put the concern behind a port.',
    },
  ],
};

const noHarvestImport = {
  patterns: [
    {
      group: ['**/harvest', '**/harvest/**', '../harvest', '../harvest/*', '../../harvest/*'],
      message:
        'Boundary: renderers and the webview consume the UML IR only — never harvest output. Extend src/ir/ instead.',
    },
  ],
};

/*
 * Rule 2b: the use-case layer may not name a harvest concrete.
 *
 * Same patterns as {@link noHarvestImport}, different message, because the
 * reason is different: a renderer must not see harvest *output*, whereas
 * `src/app/` must not see the harvest *adapter*. What it depends on is
 * `src/ir/ports.ts`, which the harvest package implements and the composition
 * root wires up — dependency inversion, and the whole reason the ports moved out
 * of `src/harvest/` in card 31's first wave.
 */
const noHarvestFromApp = {
  patterns: [
    {
      group: ['**/harvest', '**/harvest/**', '../harvest', '../harvest/*', '../../harvest/*'],
      message:
        'Boundary: src/app/** is the use-case layer — depend on the ports (src/ir/ports.ts, ' +
        're-exported from src/ir), never on the harvest adapter. The composition root ' +
        '(src/extension.ts) is the only place that names a concrete SymbolSource.',
    },
  ],
};

const noProviderCommands = [
  {
    selector:
      "CallExpression[callee.property.name='executeCommand'] Literal[value=/^vscode\\.(execute|prepare|provide)/]",
    message:
      'Boundary: VS Code provider commands may only be executed from src/harvest/** (see CLAUDE.md).',
  },
];

/*
 * Rule 3b: the *gateway* to provider commands is harvest's alone too.
 *
 * Rule 3 above is syntactic — it flags a `vscode.execute…` string literal at an
 * `executeCommand` call. `src/harvest/providerCommands.ts` wraps exactly that
 * call, so importing it is a way to issue provider commands with the tripwire
 * never firing. Three integration suites do precisely that, and card 31 found it
 * as an *undocumented* dodge; the honest fix is not to stop them but to make the
 * exception explicit and enforced, which is what this rule plus the allow-list
 * below does.
 *
 * Why they are allowed: they are reality checks on the language server, not
 * tests of our code, so they must reach a live provider — and they reach it
 * through the sanctioned single choke point rather than around it, which is
 * exactly the behaviour the boundary wants. Moving them into `src/harvest/`
 * instead was considered and rejected: `runTests.ts` loads the integration suite
 * from `src/test/integration/`, and the extension host, not vitest, is what runs
 * them.
 *
 * Other deep imports into `src/harvest/**` stay legal on purpose — the harvest
 * barrel is deliberately narrow (see src/harvest/index.ts), so a unit test of an
 * internal is *supposed* to import that internal by name.
 */
const noProviderGateway = {
  patterns: [
    {
      group: ['**/harvest/providerCommands'],
      message:
        'Boundary: src/harvest/providerCommands.ts is the single provider-command call site and may ' +
        'only be imported from src/harvest/**. The integration probes are the documented exception ' +
        '— see eslint.config.mjs.',
    },
  ],
};

/**
 * The documented exception to {@link noProviderGateway}: suites whose whole job
 * is to ask a live language server what it actually answers.
 */
const PROVIDER_PROBE_SUITES = [
  // Card 01's spike, kept as a permanent reality check on tsserver.
  'src/test/integration/lspProbe.test.ts',
  // Card 29: measures the hover shapes the signature pass depends on.
  'src/test/integration/hover.test.ts',
  // Card 12: readiness probes and the per-language capability table.
  'src/test/integration/matrix.test.ts',
  // Card 34: measures reference vs incoming-call shapes, which is the evidence
  // decisions/17-derived-use-case-view.md picks its provider on.
  'src/test/integration/references.test.ts',
];

export default tseslint.config(
  {
    // `**/*.svelte` is ignored deliberately: linting Svelte components needs
    // eslint-plugin-svelte plus svelte-eslint-parser, and the boundary rules
    // below (the only reason this config exists) are already enforced on every
    // `.ts` module a component can import. Component-level type checking is
    // `npm run typecheck:canvas` (svelte-check), which does read `.svelte`.
    // See docs/11-canvas-architecture.md.
    ignores: [
      'out/**',
      'node_modules/**',
      'corpus/**',
      '.vscode-test/**',
      // Storybook's build output — bundled JS, not source (npm run build:storybook).
      'storybook-static/**',
      // Build scripts (esbuild.mjs, webview/canvas/build.mjs) are Node ESM, not
      // part of the linted TypeScript surface. `**/` because the nested canvas
      // build script is one too.
      '**/*.mjs',
      '**/*.svelte',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.ts'],
    rules: {
      '@typescript-eslint/consistent-type-imports': ['error', { prefer: 'type-imports' }],
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
      eqeqeq: ['error', 'smart'],
      'no-console': 'error',
    },
  },
  {
    // Rule 1 + 2: the pure layers.
    files: [
      'src/ir/**/*.ts',
      'src/render/**/*.ts',
      'src/canvasBridge/**/*.ts',
      'src/threeBridge/**/*.ts',
      // The preview webview bundle imports this file directly, so it must stay vscode-free.
      'src/preview/protocol.ts',
      'webview/**/*.ts',
    ],
    rules: {
      'no-restricted-imports': ['error', noVscodeImport],
    },
  },
  {
    files: [
      'src/render/**/*.ts',
      'src/canvasBridge/**/*.ts',
      'src/threeBridge/**/*.ts',
      'webview/**/*.ts',
    ],
    rules: {
      'no-restricted-imports': ['error', { ...noVscodeImport, ...noHarvestImport }],
    },
  },
  {
    // Rule 3: provider commands are harvest's alone.
    files: ['src/**/*.ts', 'webview/**/*.ts'],
    ignores: ['src/harvest/**/*.ts'],
    rules: {
      'no-restricted-syntax': ['error', ...noProviderCommands],
    },
  },
  {
    // Rule 3b: so is the gateway that issues them. Scoped away from the layers
    // above, which set `no-restricted-imports` themselves and would otherwise
    // have it overwritten by this block.
    files: ['src/**/*.ts'],
    ignores: [
      'src/harvest/**/*.ts',
      'src/ir/**/*.ts',
      'src/render/**/*.ts',
      'src/canvasBridge/**/*.ts',
      'src/threeBridge/**/*.ts',
      ...PROVIDER_PROBE_SUITES,
    ],
    rules: {
      'no-restricted-imports': ['error', noProviderGateway],
    },
  },
  {
    // Rule 2b: the use-case layer. After the 3b block on purpose — flat config
    // replaces `no-restricted-imports` rather than merging it, so this block
    // has to restate the gateway patterns alongside its own.
    files: ['src/app/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: [...noProviderGateway.patterns, ...noHarvestFromApp.patterns] },
      ],
    },
  },
  {
    files: ['**/*.test.ts', 'src/test/**/*.ts'],
    rules: {
      'no-console': 'off',
    },
  },
);
