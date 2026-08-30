/**
 * The 3D view's headless check (`npm run test:render`,
 * boards/project-backlog/30).
 *
 * ## Why this is a committed suite and not a scratch harness
 *
 * The canvas's equivalent is a scratch tool, because Storybook covers almost
 * everything it used to (docs/11-canvas-architecture.md, "Testing"). This one is
 * kept, for the reason `renderValidity.render.test.ts` is kept: **nothing else
 * in the repo can ask whether the output is actually a picture.** A three.js
 * scene has no DOM to assert on — no nodes, no paths, no text — so a unit test
 * can prove the scene *model* is right and still not notice that WebGL threw,
 * that the camera points at empty space, or that every material compiled to
 * black. All three are silent failures. The cost is a browser start on a gate
 * that already pays for one.
 *
 * ## Shape
 *
 * - A tiny static server hands the page the **real** `out/media/three/three-view.js`
 *   behind the **real** CSP from `src/three/html.ts` — so a policy that would
 *   block the bundle in a webview blocks it here too. (The nonce'd shim below is
 *   the proof: if `script-src` were wrong, it would be the first thing dropped
 *   and every assertion would fail at once.)
 * - `acquireVsCodeApi` is stubbed and every posted message recorded, which is
 *   how the click assertion reads: it checks the host was asked to reveal *that
 *   sphere's* location, not merely that something fired.
 * - The page sets `__LSP_UML_THREE_TEST` before the module loads, which is what
 *   makes the bundle publish its introspection hook (webview/three/src/main.ts).
 *   A VS Code webview never sets it, so the shipped view has no such global.
 * - The fixture is the corpus-shaped library-lending model the rest of this
 *   repo's fixtures mirror (docs/06-test-corpus.md), with real call-flow edges,
 *   a partially harvested type and a dangling endpoint.
 *
 * ## Screenshots
 *
 * Two are written to `LSP_UML_SHOT_DIR` when it is set — a wide framing and a
 * close-up mid-animation. They are evidence for a human, not an assertion:
 * "is this a picture?" is asked of the framebuffer through `gl.readPixels`, and
 * only ever as *is it uniform*, never as pixel equality, so a driver difference
 * cannot turn a rendering gate into a flake.
 */

import http from 'node:http';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import type { Browser, ConsoleMessage, Page } from 'playwright';
import { chromium } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { CallGraph, MemberKind, SourceLocation, UmlEntity, UmlModel } from '../ir';
import {
  COMPLETENESS_FULL,
  buildScene3dModel,
  createCallGraph,
  createModel,
  makeEntityId,
  makeParticipantId,
} from '../ir';
import { renderThreeHtml } from './html';

/** Where `esbuild.mjs` puts the bundle. vitest runs at the repo root. */
const ASSET_DIR = path.resolve(process.cwd(), 'out/media/three');

/** Set when screenshots are wanted; absent locally is fine and skips them. */
const SHOT_DIR = process.env.LSP_UML_SHOT_DIR;

const WIDTH = 1600;
const HEIGHT = 1000;

// ---------------------------------------------------------------------------
// Fixture — the library-lending domain the whole repo mirrors
// ---------------------------------------------------------------------------

const AT = '2026-08-30T00:00:00.000Z';
const DOMAIN = 'file:///w/corpus/typescript/src/domain/media.ts';
const SERVICES = 'file:///w/corpus/typescript/src/services/lendingService.ts';
const CATALOG = 'file:///w/corpus/typescript/src/services/catalog.ts';
const REPO = 'file:///w/corpus/typescript/src/services/repository.ts';

function loc(uri: string, line = 0): SourceLocation {
  return { uri, range: { start: { line, character: 0 }, end: { line, character: 6 } } };
}

function member(name: string, kind: MemberKind, uri: string, line: number) {
  return { name, kind, location: loc(uri, line) };
}

function entity(qualifiedName: string, uri: string, overrides: Partial<UmlEntity> = {}): UmlEntity {
  return {
    id: makeEntityId(uri, qualifiedName),
    name: qualifiedName.split('.').at(-1) ?? qualifiedName,
    qualifiedName,
    kind: 'class',
    members: [],
    location: loc(uri),
    completeness: COMPLETENESS_FULL,
    ...overrides,
  };
}

const BOOK = makeEntityId(DOMAIN, 'Book');
const MEDIA = makeEntityId(DOMAIN, 'MediaItem');
const FORMAT = makeEntityId(DOMAIN, 'Format');
const SERVICE = makeEntityId(SERVICES, 'LendingService');
const CATALOG_ID = makeEntityId(CATALOG, 'Catalog');
const REPO_ID = makeEntityId(REPO, 'Repository');
const OUTSIDE = makeEntityId('file:///w/node_modules/@types/node/index.d.ts', 'EventEmitter');

const MODEL: UmlModel = createModel({
  entities: [
    entity('Book', DOMAIN, {
      members: [
        member('id', 'field', DOMAIN, 3),
        member('title', 'field', DOMAIN, 4),
        member('borrow', 'method', DOMAIN, 10),
        member('describe', 'method', DOMAIN, 18),
      ],
    }),
    entity('MediaItem', DOMAIN, {
      kind: 'interface',
      members: [member('title', 'property', DOMAIN, 30)],
    }),
    entity('Format', DOMAIN, {
      kind: 'enum',
      members: [
        member('Hardback', 'enumMember', DOMAIN, 40),
        member('Paperback', 'enumMember', DOMAIN, 41),
      ],
    }),
    entity('LendingService', SERVICES, {
      members: [
        member('catalog', 'field', SERVICES, 2),
        member('checkout', 'method', SERVICES, 8),
        member('renew', 'method', SERVICES, 24),
        member('overdueFine', 'method', SERVICES, 40),
      ],
      // Deliberately incomplete: this is the sphere that must render wireframe.
      completeness: { members: 'full', inheritance: 'none', associations: 'partial' },
    }),
    entity('Catalog', CATALOG, {
      members: [member('find', 'method', CATALOG, 6), member('all', 'method', CATALOG, 14)],
    }),
    entity('Repository', REPO, {
      kind: 'struct',
      members: [member('get', 'method', REPO, 5), member('add', 'method', REPO, 11)],
    }),
  ],
  relationships: [
    { from: BOOK, to: MEDIA, kind: 'implementation' },
    { from: SERVICE, to: CATALOG_ID, kind: 'association', label: 'catalog' },
    { from: CATALOG_ID, to: REPO_ID, kind: 'association', label: 'items' },
    { from: CATALOG_ID, to: BOOK, kind: 'dependency' },
    { from: BOOK, to: FORMAT, kind: 'dependency' },
    // Dangling on purpose: it must become a ghost sphere.
    { from: SERVICE, to: OUTSIDE, kind: 'inheritance' },
  ],
  meta: {
    generatedAt: AT,
    scope: { kind: 'folder', uri: 'file:///w/corpus/typescript/src' },
    notes: ['The language server exposes no type hierarchy for 2 types.'],
  },
});

/** One depth-1 walk, in the shape the real command's call pass produces. */
function walk(
  from: { uri: string; type: string; method: string; entityId: string },
  to: { uri: string; type: string; method: string; entityId: string },
  callSiteLines: readonly number[],
): CallGraph {
  const fromP = makeParticipantId(from.uri, from.type);
  const toP = makeParticipantId(to.uri, to.type);
  return createCallGraph({
    root: `${fromP}.${from.method}`,
    participants: [
      { id: fromP, name: from.type, kind: 'entity', entityId: from.entityId, isExternal: false },
      { id: toP, name: to.type, kind: 'entity', entityId: to.entityId, isExternal: false },
    ],
    nodes: [
      { id: `${fromP}.${from.method}`, participantId: fromP, symbolName: from.method, isExternal: false },
      { id: `${toP}.${to.method}`, participantId: toP, symbolName: to.method, isExternal: false },
    ],
    calls: callSiteLines.map((line, order) => ({
      from: `${fromP}.${from.method}`,
      to: `${toP}.${to.method}`,
      depth: 1,
      order,
      callSite: loc(from.uri, line),
    })),
    meta: { generatedAt: AT, maxDepth: 1 },
  });
}

const CHECKOUT = { uri: SERVICES, type: 'LendingService', method: 'checkout', entityId: SERVICE };
const RENEW = { uri: SERVICES, type: 'LendingService', method: 'renew', entityId: SERVICE };
const FIND = { uri: CATALOG, type: 'Catalog', method: 'find', entityId: CATALOG_ID };
const ALL = { uri: CATALOG, type: 'Catalog', method: 'all', entityId: CATALOG_ID };
const GET = { uri: REPO, type: 'Repository', method: 'get', entityId: REPO_ID };
const BORROW = { uri: DOMAIN, type: 'Book', method: 'borrow', entityId: BOOK };
const DESCRIBE = { uri: DOMAIN, type: 'Book', method: 'describe', entityId: BOOK };

const GRAPHS: CallGraph[] = [
  // A heavy edge (four call sites) and a light one, so the picture exercises
  // both ends of the saturating bead mapping.
  walk(CHECKOUT, FIND, [9, 12, 15, 19]),
  walk(RENEW, FIND, [25]),
  walk(FIND, GET, [7, 9]),
  walk(ALL, DESCRIBE, [15]),
  walk(CHECKOUT, BORROW, [11]),
];

const SCENE = buildScene3dModel(MODEL, {
  callGraphs: GRAPHS,
  callBudget: { rootsWalked: 50, rootCap: 50, depth: 1, rootsSkipped: 6 },
});

// ---------------------------------------------------------------------------
// The harness
// ---------------------------------------------------------------------------

/**
 * The real document, plus the two things a webview supplies that a bare browser
 * does not: a stub `acquireVsCodeApi`, and the flag that makes the bundle
 * publish its introspection hook.
 */
function harnessPage(nonce: string): string {
  const html = renderThreeHtml({
    nonce,
    cspSource: "'self'",
    scriptUri: '/three-view.js',
    title: '3D — corpus/typescript',
  });
  const shim = `<script nonce="${nonce}">
globalThis.__LSP_UML_THREE_TEST = true;
globalThis.__posted = [];
globalThis.__state = undefined;
globalThis.acquireVsCodeApi = () => ({
  postMessage: (message) => { globalThis.__posted.push(message); },
  getState: () => globalThis.__state,
  setState: (state) => { globalThis.__state = state; },
});
</script>`;
  return html.replace('<div id="three-root"></div>', `${shim}\n<div id="three-root"></div>`);
}

interface Harness {
  readonly page: Page;
  readonly consoleErrors: readonly string[];
  close(): Promise<void>;
}

async function startHarness(): Promise<Harness> {
  const nonce = 'threeviewtestnonce';
  const server = http.createServer((request, response) => {
    const url = (request.url ?? '/').split('?')[0] ?? '/';
    if (url === '/') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end(harnessPage(nonce));
      return;
    }
    readFile(path.join(ASSET_DIR, path.basename(url))).then(
      (body) => {
        response.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8' });
        response.end(body);
      },
      () => {
        response.writeHead(404);
        response.end(`not built: ${url} — run npm run build`);
      },
    );
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('the harness server did not bind a port');
  }

  let browser: Browser;
  let page: Page;
  const consoleErrors: string[] = [];
  try {
    browser = await chromium.launch({
      // Headless Chromium has no GPU; SwiftShader is what gives it WebGL, and
      // recent builds require the flag to admit it is a software rasteriser.
      args: [
        '--enable-unsafe-swiftshader',
        '--use-gl=angle',
        '--use-angle=swiftshader',
        '--ignore-gpu-blocklist',
      ],
    });
    page = await browser.newPage({
      viewport: { width: WIDTH, height: HEIGHT },
      colorScheme: 'dark',
      deviceScaleFactor: 1,
    });
    page.on('console', (message: ConsoleMessage) => {
      if (message.type() === 'error') {
        consoleErrors.push(message.text());
      }
    });
    page.on('pageerror', (error) => consoleErrors.push(String(error)));
    await page.goto(`http://127.0.0.1:${address.port}/`);
    await page.waitForFunction('globalThis.__lspUmlThree !== undefined', undefined, {
      timeout: 60_000,
    });
  } catch (error) {
    server.close();
    throw error;
  }

  return {
    page,
    consoleErrors,
    async close() {
      await browser.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

let harness: Harness;

/**
 * Read the bundle's test hook.
 *
 * A string expression rather than a closure: the hook lives on the page's
 * `globalThis`, Playwright serialises closure arguments, and threading a typed
 * handle through would cost more ceremony than the call sites are worth.
 */
function hook<T>(expression: string): Promise<T> {
  return harness.page.evaluate(`globalThis.__lspUmlThree.${expression}`) as Promise<T>;
}

interface Posted {
  readonly type?: string;
  readonly protocolVersion?: number;
  readonly location?: SourceLocation;
}

function posted(): Promise<Posted[]> {
  return harness.page.evaluate('globalThis.__posted') as Promise<Posted[]>;
}

function clearPosted(): Promise<unknown> {
  return harness.page.evaluate('globalThis.__posted.length = 0');
}

/**
 * Post a host → webview message into the page, as `ThreePanel` would.
 *
 * The cast is because this file is compiled against the *host's* tsconfig,
 * which has no DOM lib — the closure runs in the browser, not here.
 */
interface PageGlobals {
  postMessage(message: unknown, targetOrigin: string): void;
}

function post(message: unknown): Promise<void> {
  return harness.page.evaluate((payload) => {
    (globalThis as unknown as PageGlobals).postMessage(payload, '*');
  }, message);
}

interface PixelStats {
  readonly distinct: number;
  readonly width: number;
  readonly height: number;
}

beforeAll(async () => {
  harness = await startHarness();
  await post({ protocolVersion: 1, type: 'theme', kind: 'dark' });
  await post({ protocolVersion: 1, type: 'scene', scene: SCENE, revision: 1 });
  await harness.page.waitForFunction('globalThis.__lspUmlThree.ready() === true', undefined, {
    timeout: 60_000,
  });
}, 180_000);

afterAll(async () => {
  await harness?.close();
});

describe('the 3D view, in a real browser under the real CSP', () => {
  it('created a WebGL context', async () => {
    // If this fails, everything below is meaningless rather than merely broken.
    expect(await hook<boolean>('hasWebgl()')).toBe(true);
  });

  it('put every sphere in the scene, including the ghost', async () => {
    // Six harvested types plus one ghost for the dangling inheritance edge.
    expect(await hook<number>('sphereCount()')).toBe(7);
    expect(SCENE.spheres).toHaveLength(7);
  });

  it('built the flow edges and their beads', async () => {
    const flows = await hook<number>('flowCount()');
    const beads = await hook<number>('beadCount()');
    expect(flows).toBe(SCENE.flows.length);
    expect(flows).toBeGreaterThan(0);
    // At least the resting two per edge.
    expect(beads).toBeGreaterThanOrEqual(flows * 2);
  });

  it('read the ground from the page rather than only from the theme message', async () => {
    expect(await hook<string>('ground()')).toBe('dark');
  });

  it('renders a picture, not a flat rectangle', async () => {
    const stats = await hook<PixelStats | undefined>('pixelStats()');
    expect(stats?.width).toBeGreaterThan(1000);
    expect(stats?.distinct).toBeGreaterThan(20);
  });

  it('shows the static-call disclosure', async () => {
    const text = await harness.page.locator('#disclosure').innerText();
    expect(text).toMatch(/Static call sites, not observed execution/);
    expect(text).toMatch(/not runtime traffic/);
    expect(await harness.page.locator('#disclosure').isVisible()).toBe(true);
  });

  it('shows the counts and the caveats the scene carries', async () => {
    expect(await harness.page.locator('#counts').innerText()).toMatch(
      /7 types, 6 relationships, \d+ call edges? over \d+ call sites?/,
    );
    const status = await harness.page.locator('#status').innerText();
    expect(status).toMatch(/no type hierarchy/);
    expect(status).toMatch(/were not walked/);
  });

  it('posts revealLocation for the sphere that was clicked', async () => {
    await clearPosted();
    await hook<void>('clickSphere(3)');
    const reveal = (await posted()).find((message) => message.type === 'revealLocation');

    expect(reveal).toBeDefined();
    expect(reveal?.protocolVersion).toBe(1);
    // *That* sphere's location — "something fired" would pass while the view
    // opened the wrong file.
    expect(reveal?.location).toEqual(SCENE.spheres[3]?.location);
  });

  it('hits a sphere with a real pointer click at its projected position', async () => {
    const point = await hook<{ x: number; y: number } | undefined>('project(0)');
    expect(point).toBeDefined();
    await clearPosted();
    await harness.page.mouse.click(point?.x ?? 0, point?.y ?? 0);
    // Raycasting through an InstancedMesh is the one interaction that cannot be
    // proved without a real renderer and a real projection matrix.
    expect((await posted()).some((message) => message.type === 'revealLocation')).toBe(true);
  });

  it('drops a scene at a revision it has already drawn', async () => {
    await post({
      protocolVersion: 1,
      type: 'scene',
      scene: buildScene3dModel(createModel({ meta: { generatedAt: AT } })),
      revision: 1,
    });
    expect(await hook<number>('sphereCount()')).toBe(7);
  });

  it('logged no console errors while doing any of it', () => {
    expect(harness.consoleErrors).toEqual([]);
  });
});

describe('screenshots', () => {
  it('captures a wide framing and a close-up mid-animation', async () => {
    if (SHOT_DIR === undefined) {
      // Evidence for a human, not an assertion. Skipped silently when nobody
      // asked for it, so the gate stays fast in CI.
      return;
    }
    await mkdir(SHOT_DIR, { recursive: true });

    // Re-deliver the real scene: the revision test above tried to replace it.
    await post({ protocolVersion: 1, type: 'scene', scene: SCENE, revision: 9 });
    await hook<void>('step(0.9)');
    await writeFile(
      path.join(SHOT_DIR, '3d-view-wide.png'),
      await harness.page.screenshot({ fullPage: false }),
    );

    // A close-up: dolly in, then step the beads to a point in their cycle where
    // several are mid-flight rather than sitting on an endpoint.
    await harness.page.mouse.move(WIDTH / 2, HEIGHT / 2);
    await harness.page.mouse.wheel(0, -900);
    await hook<void>('step(3.7)');
    await writeFile(
      path.join(SHOT_DIR, '3d-view-close.png'),
      await harness.page.screenshot({ fullPage: false }),
    );

    const stats = await hook<PixelStats | undefined>('pixelStats()');
    expect(stats?.distinct).toBeGreaterThan(20);
  }, 120_000);
});
