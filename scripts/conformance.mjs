#!/usr/bin/env node
/**
 * `npm run conformance [lang…]` — the per-language conformance suite, locally.
 *
 * decisions/11-containerized-conformance.md: every language row is measured
 * inside an image that carries exactly one toolchain and one pre-installed
 * extension. This script is the local half of that. It pulls (or builds) each
 * image, runs the repo inside it, and prints one pass/fail line per language.
 *
 * **A developer needs no language toolchains installed** — no JDK, no Go, no
 * .NET. Only Docker.
 *
 * ## The command inside the container
 *
 * `npm run conformance:run`, and nothing else. That is *character for character*
 * what the `matrix:<lang>` jobs in .gitlab-ci.yml run, because the npm script is
 * the single definition of "run the conformance suite" — CI and this script are
 * two ways of arriving at the same line (package.json:161). Anything that is not
 * that line — installing node_modules, making a writable HOME — happens in a
 * separate setup container, so the measured command stays identical.
 *
 * ## What is mounted, and why it is not just the repo
 *
 *   /workspace              the repo, bind-mounted, so the code under test is
 *                           the working tree — no copy, no rebuild loop
 *   /workspace/node_modules a named volume: the host tree is built for the host
 *                           platform (esbuild ships a native binary), and `npm
 *                           ci` inside the container must never touch it
 *   /workspace/out          a named volume, so a container build does not
 *                           clobber the developer's `npm run build` output
 *   /opt/vscode-test/state  a named volume per language: this is where the VS
 *                           Code user-data lives, and keeping it warm is the
 *                           difference between a five-second Java row and a
 *                           five-minute one (jdtls re-imports the Maven project
 *                           from cold)
 *
 * The container runs with the host uid so nothing it writes into the bind mount
 * changes ownership.
 */

import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as path from 'node:path';

const LANGUAGES = ['typescript', 'java', 'python', 'go', 'rust', 'csharp'];

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Where images come from. Unset — the normal developer case — means "build them
 * here and tag them `lsp-uml/ci-<lang>:local`". Set to the project's registry
 * (`LSP_UML_REGISTRY=$CI_REGISTRY_IMAGE`) means "pull what CI published", which
 * is how a developer reproduces a red CI row byte for byte.
 */
const REGISTRY = process.env.LSP_UML_REGISTRY;
const TAG = process.env.LSP_UML_IMAGE_TAG ?? (REGISTRY === undefined ? 'local' : 'latest');

const imageName = (name) =>
  REGISTRY === undefined ? `lsp-uml/ci-${name}:${TAG}` : `${REGISTRY}/ci-${name}:${TAG}`;

/** The one command this whole file exists to run. Also .gitlab-ci.yml's. */
const CONFORMANCE_COMMAND = ['npm', 'run', 'conformance:run'];

function run(command, args, { quiet = false } = {}) {
  const result = spawnSync(command, args, {
    stdio: quiet ? 'pipe' : 'inherit',
    encoding: 'utf8',
  });
  return { code: result.status ?? 1, output: `${result.stdout ?? ''}${result.stderr ?? ''}` };
}

function requireDocker() {
  const probe = run('docker', ['info', '--format', '{{.ServerVersion}}'], { quiet: true });
  if (probe.code !== 0) {
    console.error(
      [
        'conformance: Docker is not available.',
        '',
        'The conformance suite runs each language inside its own image so that no',
        'developer needs a JDK, a Go toolchain or a .NET SDK installed',
        '(decisions/11-containerized-conformance.md). That requires a running Docker',
        'daemon — start Docker Desktop, or use a remote DOCKER_HOST.',
        '',
        'The degraded path needs no Docker and still works:',
        '',
        '    npm run test:matrix',
        '',
        'It measures whatever servers this host happens to have and honestly skips',
        'the rest (docs/10-language-matrix.md).',
      ].join('\n'),
    );
    process.exit(2);
  }
  return probe.output.trim();
}

function buildImage(dockerfile, tag, buildArgs = []) {
  console.log(`\n[conformance] building ${tag}`);
  const args = ['build', '-f', dockerfile, '-t', tag];
  for (const arg of buildArgs) {
    args.push('--build-arg', arg);
  }
  args.push(REPO);
  return run('docker', args).code;
}

function imageExists(tag) {
  return run('docker', ['image', 'inspect', tag], { quiet: true }).code === 0;
}

/**
 * Pull the published image when a registry is configured, otherwise build it
 * here — base first, since every language image is `FROM` it.
 */
function ensureImage(language, { rebuild }) {
  const tag = imageName(language);

  if (REGISTRY !== undefined && !rebuild) {
    console.log(`\n[conformance] pulling ${tag}`);
    if (run('docker', ['pull', tag]).code === 0) {
      return 0;
    }
    console.log(`[conformance] pull failed — falling back to a local build of ${tag}`);
  }

  if (!rebuild && imageExists(tag)) {
    console.log(`[conformance] ${tag} is already built`);
    return 0;
  }

  const base = imageName('base');
  if (rebuild || !imageExists(base)) {
    const code = buildImage(path.join(REPO, 'ci/docker/base/Dockerfile'), base);
    if (code !== 0) {
      return code;
    }
  }
  return buildImage(path.join(REPO, `ci/docker/${language}/Dockerfile`), tag, [
    `BASE_IMAGE=${base}`,
  ]);
}

/** Volume mounts and identity — everything that is *not* the measured command. */
function dockerRunArgs(language) {
  const uid = process.getuid?.() ?? 1000;
  const gid = process.getgid?.() ?? 1000;
  return [
    'run',
    '--rm',
    '--init',
    // Chromium — which the VS Code extension host is — puts its shared-memory
    // segments in /dev/shm, and Docker's 64 MB default is not enough: the host
    // dies with SIGSEGV a second or two after launch. Observed on the Go image;
    // CI runners need the same, set as `shm_size` in the runner's config.toml
    // (docs/12-ci.md §Runner requirements).
    '--shm-size=2g',
    '-u',
    `${uid}:${gid}`,
    '-v',
    `${REPO}:/workspace`,
    '-v',
    'lsp-uml-conformance-modules:/workspace/node_modules',
    '-v',
    'lsp-uml-conformance-out:/workspace/out',
    '-v',
    `lsp-uml-conformance-state-${language}:/opt/vscode-test/state`,
    '-w',
    '/workspace',
    '-e',
    'HOME=/tmp/conformance-home',
    '-e',
    `LSP_UML_MATRIX_LANG=${language}`,
  ];
}

/**
 * Dependencies, in a container of their own.
 *
 * Kept out of the measured run on purpose: CI installs node_modules in a
 * `before_script`, so if this script installed them *inside* the conformance
 * command the two would no longer be the same command.
 */
function ensureDependencies(language) {
  return run('docker', [
    ...dockerRunArgs(language),
    imageName(language),
    'sh',
    '-lc',
    'mkdir -p "$HOME" && ' +
      'if [ -f node_modules/.package-lock.json ]; then ' +
      'echo "[conformance] node_modules volume already populated"; ' +
      'else npm ci --prefer-offline --no-audit --no-fund; fi',
  ]).code;
}

function runConformance(language) {
  console.log(`\n[conformance] ${language}: ${CONFORMANCE_COMMAND.join(' ')}`);
  return run('docker', [...dockerRunArgs(language), imageName(language), ...CONFORMANCE_COMMAND])
    .code;
}

function main() {
  const argv = process.argv.slice(2);
  const rebuild = argv.includes('--rebuild');
  const requested = argv.filter((arg) => !arg.startsWith('--'));

  const unknown = requested.filter((name) => !LANGUAGES.includes(name));
  if (unknown.length > 0) {
    console.error(
      `conformance: unknown language(s) ${unknown.join(', ')} — known: ${LANGUAGES.join(', ')}`,
    );
    process.exit(2);
  }
  const selected = requested.length > 0 ? requested : LANGUAGES;

  const server = requireDocker();
  console.log(`[conformance] docker ${server}, images ${imageName('<lang>')}`);
  console.log(`[conformance] languages: ${selected.join(', ')}`);

  const results = [];
  for (const language of selected) {
    const started = Date.now();
    let code = ensureImage(language, { rebuild });
    if (code === 0) {
      code = ensureDependencies(language);
    }
    if (code === 0) {
      code = runConformance(language);
    }
    results.push({ language, code, seconds: Math.round((Date.now() - started) / 1_000) });
  }

  console.log('\n  language      result   time');
  console.log('  ------------  -------  ------');
  for (const result of results) {
    const verdict = result.code === 0 ? 'PASS   ' : `FAIL(${String(result.code).padEnd(2)})`;
    console.log(`  ${result.language.padEnd(12)}  ${verdict}  ${result.seconds}s`);
  }

  const failed = results.filter((result) => result.code !== 0);
  if (failed.length > 0) {
    console.log(`\n[conformance] ${failed.length} of ${results.length} failed`);
    process.exit(1);
  }
  console.log(`\n[conformance] all ${results.length} passed`);
}

main();
