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

const noProviderCommands = [
  {
    selector:
      "CallExpression[callee.property.name='executeCommand'] Literal[value=/^vscode\\.(execute|prepare|provide)/]",
    message:
      'Boundary: VS Code provider commands may only be executed from src/harvest/** (see CLAUDE.md).',
  },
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
    files: ['**/*.test.ts', 'src/test/**/*.ts'],
    rules: {
      'no-console': 'off',
    },
  },
);
