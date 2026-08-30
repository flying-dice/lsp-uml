import * as cp from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';

import { runTests, runVSCodeCommand } from '@vscode/test-electron';

import { matrixExtensionIds, selectedMatrixLanguages } from './matrixLanguages';

/**
 * Downloads (and caches) a VS Code build, then launches it with this repo as
 * the extension under development and `index.js` as the test entry point.
 *
 * ## Two modes, one runner
 *
 * **Default (`npm run test:integration`)** opens `corpus/typescript/`: the
 * harvest tests need a *real language server* answering provider commands, and
 * tsserver only indexes files that belong to an open workspace. It installs
 * nothing, so it stays fast and works offline.
 *
 * **Matrix (`npm run test:matrix`, i.e. `LSP_UML_MATRIX=1`)** opens `corpus/`
 * whole and, before launching, installs the language extensions of
 * `matrixLanguages.ts` into a profile of its own
 * (`.vscode-test/matrix-{extensions,user-data}`). The separate profile matters
 * twice over: the default suite never sees a third-party extension, and the two
 * runs do not fight over one user-data directory. Language-server warm-up
 * (jdtls imports a Maven project on first run) is why this is a separate script
 * rather than more cases in the default suite.
 *
 * Note `--disable-extensions` is deliberately absent from both — it switches off
 * VS Code's built-in TypeScript language features too, which would leave every
 * provider command returning `undefined` and make the harvest suite a tautology
 * (docs/04-research-lsp-capabilities.md, spike correction 8).
 */

const MATRIX = process.env.LSP_UML_MATRIX === '1';

/**
 * `npm run capture` — the screenshot harness (src/test/integration/capture.ts).
 *
 * A third mode rather than a flag on the default one, for the same reason the
 * matrix is: it needs a *different workspace*. The default suites assert the
 * folder is `corpus/typescript`; this one opens the repository itself, so
 * tsserver indexes lsp-uml's own `src/` and the harvest has a real, large,
 * service-shaped codebase to answer about.
 */
const CAPTURE = process.env.LSP_UML_CAPTURE !== undefined;

/**
 * `LSP_UML_CAPTURE=corpus` aims the same harness at `corpus/typescript` instead,
 * so the gallery's smaller, legible figures come from the frozen fixture domain
 * through the same live-server path. Anything else means "this repository".
 */
const CAPTURE_CORPUS = process.env.LSP_UML_CAPTURE === 'corpus';

/**
 * ## Running inside a pre-baked conformance image (decisions/11)
 *
 * A per-language container ships the VS Code build and that language's
 * extension already installed, so a test run must download **nothing**. Three
 * environment variables, all set by `ci/docker/base/Dockerfile`, redirect the
 * three things this runner would otherwise fetch or write:
 *
 *  - `LSP_UML_VSCODE_EXECUTABLE` — the baked VS Code binary. Passing it to
 *    `runTests` as `vscodeExecutablePath` is what skips the download entirely.
 *  - `LSP_UML_MATRIX_EXTENSIONS_DIR` — the baked extensions directory. Every id
 *    is already present, so the install loop below no-ops.
 *  - `LSP_UML_VSCODE_TEST_ROOT` — where the *writable* state goes (user-data and
 *    the generated workspace file). It lives outside the repo in a container, so
 *    that a bind-mounted working copy is never written to and warm
 *    language-server state survives in a Docker volume instead.
 *
 * All three unset is the bare-host path, unchanged: download into
 * `<repo>/.vscode-test`, install extensions from the marketplace on first run.
 */
const BAKED_EXECUTABLE = process.env.LSP_UML_VSCODE_EXECUTABLE;
const BAKED_EXTENSIONS_DIR = process.env.LSP_UML_MATRIX_EXTENSIONS_DIR;
const TEST_ROOT_OVERRIDE = process.env.LSP_UML_VSCODE_TEST_ROOT;

/**
 * Install the matrix language extensions, skipping any already present.
 *
 * `--force` is *not* used: a reinstall costs a marketplace round trip per run,
 * and this loop is on the critical path of every `test:matrix`. The directory
 * check makes repeat runs offline-clean. A failure is logged and swallowed —
 * the matrix suite skips a language whose server never answers, and "the
 * extension could not be installed" is one honest way to arrive there.
 */
async function installMatrixExtensions(extensionsDir: string, userDataDir: string): Promise<void> {
  const installed = fs.existsSync(extensionsDir) ? fs.readdirSync(extensionsDir) : [];
  const isPresent = (id: string): boolean =>
    installed.some((entry) => entry.toLowerCase().startsWith(`${id.toLowerCase()}-`));

  for (const id of matrixExtensionIds()) {
    if (isPresent(id)) {
      console.log(`[matrix] ${id} already installed`);
      continue;
    }
    console.log(`[matrix] installing ${id} …`);
    try {
      await runVSCodeCommand([
        '--install-extension',
        id,
        `--extensions-dir=${extensionsDir}`,
        `--user-data-dir=${userDataDir}`,
      ]);
      console.log(`[matrix] installed ${id}`);
    } catch (error) {
      console.error(`[matrix] could not install ${id}:`, error);
    }
  }

  for (const language of selectedMatrixLanguages()) {
    if (language.blocked !== undefined) {
      console.log(`[matrix] ${language.label}: not installed — ${language.blocked}`);
    }
  }
}

/**
 * Settings the matrix profile needs, written straight into its user-data dir.
 *
 * Only one of these is load-bearing, and it cost a whole matrix run to find:
 * **`java.server.launchMode`**. redhat.java defaults to `Hybrid`, which serves
 * document symbols from a *syntax-only* server within a second or two while the
 * real jdtls imports the project in the background. A readiness probe that
 * waits for `documentSymbol` therefore succeeds far too early, and every
 * hierarchy query then comes back empty — which reads exactly like "jdtls has
 * no implementation provider" and is completely wrong. `Standard` makes the
 * server answer nothing until it can answer everything.
 *
 * The rest are noise suppression: prompts and update checks would otherwise
 * compete with the suite for the host's attention.
 */
const MATRIX_SETTINGS = {
  'java.server.launchMode': 'Standard',
  'java.configuration.updateBuildConfiguration': 'automatic',
  'java.import.gradle.enabled': false,
  'redhat.telemetry.enabled': false,
  'telemetry.telemetryLevel': 'off',
  'extensions.autoCheckUpdates': false,
  'extensions.autoUpdate': false,
  'update.mode': 'none',
  'workbench.startupEditor': 'none',
};

/**
 * Pylance will not start without an interpreter, and the test host has no
 * settings of its own to inherit one from. Resolved from PATH rather than
 * hard-coded so the setting is written only on machines that actually have a
 * Python — elsewhere the language simply skips, which is the honest answer.
 */
function findPython(): string | undefined {
  for (const candidate of ['python3', 'python']) {
    const found = cp.spawnSync('which', [candidate], { encoding: 'utf8' });
    const resolved = found.stdout.trim();
    if (found.status === 0 && resolved.length > 0) {
      return resolved;
    }
  }
  return undefined;
}

/**
 * Generate the multi-root workspace the matrix host opens.
 *
 * One root per fixture, rather than `corpus/` as a single root. Language
 * servers look for their project file *at a workspace root* — `pom.xml`,
 * `Cargo.toml`, `pyproject.toml`, `tsconfig.json` all sit at
 * `corpus/<language>/` — and a server handed the parent directory has to guess.
 * Pylance in particular logged "Unable to find workspace for given file" and
 * never answered a single `documentSymbol` when `corpus/` was the only root.
 *
 * The file is generated into `.vscode-test/` rather than committed: `corpus/`
 * is frozen fixture data (docs/06-test-corpus.md) and takes no harness files.
 */
function writeMatrixWorkspace(testRoot: string, corpus: string): string {
  const workspaceFile = path.join(testRoot, 'matrix-corpus.code-workspace');
  fs.writeFileSync(
    workspaceFile,
    `${JSON.stringify(
      {
        // Only the *selected* rows: a conformance container runs one language,
        // and opening five more roots there would start nothing (their servers
        // are not in the image) while still costing file watchers and time.
        folders: selectedMatrixLanguages().map((language) => ({
          name: language.folder,
          path: path.join(corpus, language.folder),
        })),
      },
      undefined,
      2,
    )}\n`,
    'utf8',
  );
  return workspaceFile;
}

function writeMatrixSettings(userDataDir: string): void {
  const settingsDir = path.join(userDataDir, 'User');
  fs.mkdirSync(settingsDir, { recursive: true });

  const python = findPython();
  const settings: Record<string, unknown> = { ...MATRIX_SETTINGS };
  if (python !== undefined) {
    console.log(`[matrix] python interpreter: ${python}`);
    settings['python.defaultInterpreterPath'] = python;
  } else {
    console.log('[matrix] no python on PATH — the Python row will skip');
  }

  fs.writeFileSync(
    path.join(settingsDir, 'settings.json'),
    `${JSON.stringify(settings, undefined, 2)}\n`,
    'utf8',
  );
}

async function main(): Promise<void> {
  const extensionDevelopmentPath = path.resolve(__dirname, '../../..');
  const extensionTestsPath = path.resolve(__dirname, './index.js');
  const corpus = path.resolve(extensionDevelopmentPath, 'corpus');

  const launchArgs = [
    '--disable-gpu',
    // Restricted mode disables language features, which would starve the
    // provider commands the harvest suite exercises.
    '--disable-workspace-trust',
    '--skip-welcome',
    '--skip-release-notes',
  ];

  if (MATRIX) {
    if (process.env.LSP_UML_MATRIX_ONLY !== undefined) {
      console.log(`[matrix] restricted to: ${process.env.LSP_UML_MATRIX_ONLY}`);
    }
    if (process.env.LSP_UML_MATRIX_TOOLCHAINS !== undefined) {
      console.log(`[matrix] toolchains declared present: ${process.env.LSP_UML_MATRIX_TOOLCHAINS}`);
    }
    console.log(`[matrix] rows: ${selectedMatrixLanguages().map((l) => l.id).join(', ')}`);
    if (process.env.LSP_UML_MATRIX_STRICT === '1') {
      console.log('[matrix] strict mode — an unavailable language fails instead of skipping');
    }
    const testRoot = TEST_ROOT_OVERRIDE ?? path.resolve(extensionDevelopmentPath, '.vscode-test');
    const extensionsDir = BAKED_EXTENSIONS_DIR ?? path.join(testRoot, 'matrix-extensions');
    const userDataDir = path.join(testRoot, 'matrix-user-data');
    fs.mkdirSync(extensionsDir, { recursive: true });
    fs.mkdirSync(userDataDir, { recursive: true });
    if (BAKED_EXTENSIONS_DIR !== undefined) {
      console.log(`[matrix] baked extensions dir: ${BAKED_EXTENSIONS_DIR}`);
    }

    await installMatrixExtensions(extensionsDir, userDataDir);
    writeMatrixSettings(userDataDir);

    launchArgs.unshift(writeMatrixWorkspace(testRoot, corpus));
    launchArgs.push(`--extensions-dir=${extensionsDir}`, `--user-data-dir=${userDataDir}`);
  } else if (CAPTURE) {
    const workspace = CAPTURE_CORPUS
      ? path.join(corpus, 'typescript')
      : extensionDevelopmentPath;
    console.log(`[capture] workspace: ${workspace}`);
    console.log(`[capture] dumps: ${process.env.LSP_UML_CAPTURE_DIR ?? '(unset — suite skips)'}`);
    launchArgs.unshift(workspace);
  } else {
    launchArgs.unshift(path.join(corpus, 'typescript'));
  }

  if (BAKED_EXECUTABLE !== undefined) {
    console.log(`[vscode] using the baked build at ${BAKED_EXECUTABLE} — no download`);
  }

  await runTests({
    extensionDevelopmentPath,
    extensionTestsPath,
    launchArgs,
    // Undefined means "download (or reuse) a VS Code build" — the bare-host
    // path. Set, it is the conformance image's baked binary.
    vscodeExecutablePath: BAKED_EXECUTABLE,
    extensionTestsEnv: {
      LSP_UML_MATRIX: MATRIX ? '1' : undefined,
      LSP_UML_MATRIX_ONLY: process.env.LSP_UML_MATRIX_ONLY,
      LSP_UML_MATRIX_DUMP: process.env.LSP_UML_MATRIX_DUMP,
      // The host process gets its own environment, so a claim made to
      // `npm run test:matrix` has to be handed across explicitly — otherwise
      // this runner would install golang.go while the suite inside the host
      // still read the row as blocked (matrixLanguages.ts TOOLCHAINS_PROVIDED),
      // or would run every row while the runner installed one extension.
      LSP_UML_MATRIX_TOOLCHAINS: process.env.LSP_UML_MATRIX_TOOLCHAINS,
      LSP_UML_MATRIX_LANG: process.env.LSP_UML_MATRIX_LANG,
      LSP_UML_MATRIX_STRICT: process.env.LSP_UML_MATRIX_STRICT,
      LSP_UML_CAPTURE: process.env.LSP_UML_CAPTURE,
      LSP_UML_CAPTURE_DIR: process.env.LSP_UML_CAPTURE_DIR,
    },
  });
}

main().catch((error: unknown) => {
  console.error('Integration tests failed to run:', error);
  process.exit(1);
});
