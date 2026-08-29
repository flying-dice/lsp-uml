import * as path from 'node:path';

import { runTests } from '@vscode/test-electron';

/**
 * Downloads (and caches) a VS Code build, then launches it with this repo as
 * the extension under development and `index.js` as the test entry point.
 *
 * The host opens `corpus/typescript/` as its workspace folder: the harvest
 * tests need a *real language server* answering provider commands, and
 * tsserver only indexes files that belong to an open workspace.
 *
 * Note `--disable-extensions` is deliberately absent — it switches off VS
 * Code's built-in TypeScript language features too, which would leave every
 * provider command returning `undefined` and make the harvest suite a
 * tautology. Isolation still holds: @vscode/test-electron runs with its own
 * `--extensions-dir`/`--user-data-dir` under `.vscode-test/`, so no
 * developer-installed extension is in the picture.
 */
async function main(): Promise<void> {
  const extensionDevelopmentPath = path.resolve(__dirname, '../../..');
  const extensionTestsPath = path.resolve(__dirname, './index.js');
  const fixtureWorkspace = path.resolve(extensionDevelopmentPath, 'corpus/typescript');

  await runTests({
    extensionDevelopmentPath,
    extensionTestsPath,
    launchArgs: [
      fixtureWorkspace,
      '--disable-gpu',
      // Restricted mode disables language features, which would starve the
      // provider commands the harvest suite exercises.
      '--disable-workspace-trust',
      '--skip-welcome',
      '--skip-release-notes',
    ],
  });
}

main().catch((error: unknown) => {
  console.error('Integration tests failed to run:', error);
  process.exit(1);
});
