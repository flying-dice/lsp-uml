/**
 * `npm run test:storybook` — render every story headlessly and run its play
 * function (boards/project-backlog/27-canvas-storybook.md).
 *
 * ## Why a script rather than one npm line
 *
 * `@storybook/test-runner` drives a *served* Storybook: it reads `index.json`
 * over HTTP, then visits each story in a real Chromium and asks the running
 * preview to play it. It has no server of its own, and the documented recipe
 * (`concurrently` + `http-server` + `wait-on`) is three dependencies to serve
 * one static directory. Node already does that in twenty lines, so this script
 * is: build if needed → serve `storybook-static` → run `test-storybook` →
 * shut the server down whatever happened.
 *
 * ## Why the *test-runner* and not the vitest addon
 *
 * `@storybook/addon-vitest` peers `vitest ^3 || ^4`; this repo is on vitest 2
 * and moving it is a change to every existing suite in exchange for nothing
 * this card needs. `@storybook/test-runner` peers only on `storybook` itself
 * (it brings its own jest + playwright), so it validates the stories without
 * touching the unit-test toolchain at all. See
 * decisions/13-canvas-storybook-toolchain.md.
 *
 * The browser is Playwright's Chromium — already a dependency for
 * `npm run test:render`, and already cached in CI (.gitlab-ci.yml).
 *
 * Flags: anything after `--` is forwarded to `test-storybook`, and
 * `--skip-build` reuses an existing `storybook-static/`.
 */

import { spawn } from 'node:child_process';
import { createReadStream, existsSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..');
const staticDir = join(repoRoot, 'storybook-static');
const HOST = '127.0.0.1';
const PORT = Number(process.env.STORYBOOK_TEST_PORT ?? 6006);

const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.ico': 'image/x-icon',
};

/** `storybook build`, unless the caller says the output is already current. */
function buildStorybook() {
  return run(process.execPath, [
    join(repoRoot, 'node_modules', 'storybook', 'dist', 'bin', 'dispatcher.js'),
    'build',
    '--quiet',
  ]);
}

/**
 * A deliberately small static file server.
 *
 * Path traversal is refused rather than sanitised away — this only ever serves
 * one build output to one local browser, and "resolve, then check the prefix"
 * is the whole security model it needs.
 */
function serve() {
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', `http://${HOST}:${PORT}`);
    const relative = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, '');
    let file = join(staticDir, relative === '/' ? 'index.html' : relative);
    if (!file.startsWith(staticDir)) {
      response.writeHead(403).end('forbidden');
      return;
    }
    void (async () => {
      try {
        const info = await stat(file);
        if (info.isDirectory()) {
          file = join(file, 'index.html');
        }
        response.writeHead(200, {
          'content-type': CONTENT_TYPES[extname(file)] ?? 'application/octet-stream',
          // The test runner reloads the preview for every story; a cached
          // index.json would hide a rebuild.
          'cache-control': 'no-store',
        });
        createReadStream(file).pipe(response);
      } catch {
        response.writeHead(404).end('not found');
      }
    })();
  });

  return new Promise((resolveServer, rejectServer) => {
    server.on('error', rejectServer);
    server.listen(PORT, HOST, () => resolveServer(server));
  });
}

function run(command, args, options = {}) {
  return new Promise((resolveRun, rejectRun) => {
    const child = spawn(command, args, { stdio: 'inherit', cwd: repoRoot, ...options });
    child.on('error', rejectRun);
    child.on('exit', (code) =>
      code === 0 ? resolveRun() : rejectRun(new Error(`${command} exited with ${code ?? 'a signal'}`)),
    );
  });
}

const passthrough = process.argv.slice(2).filter((arg) => arg !== '--skip-build');

if (!process.argv.includes('--skip-build') || !existsSync(join(staticDir, 'index.json'))) {
  await buildStorybook();
}

const server = await serve();
try {
  await run(
    process.execPath,
    [
      join(repoRoot, 'node_modules', '@storybook', 'test-runner', 'dist', 'test-storybook.js'),
      '--url',
      `http://${HOST}:${PORT}`,
      // One worker: the suite is small, and a shared Chromium beats N cold
      // starts — the same reasoning as vitest.render.config.ts's single fork.
      '--maxWorkers',
      '2',
      ...passthrough,
    ],
    { env: { ...process.env, NODE_ENV: 'test' } },
  );
} finally {
  await new Promise((done) => server.close(done));
}
