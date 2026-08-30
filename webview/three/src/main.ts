/**
 * 3D system view webview entry point (boards/project-backlog/30,
 * decisions/16-3d-system-view.md).
 *
 * This module is the *only* impure one in the app: it owns the renderer, the
 * camera, the controls, the animation loop and the DOM chrome. Everything it
 * can push out, it has — colour rules are in `palette.ts`, the arithmetic of
 * beads and curves is in `visual.ts`, the scene graph is in `sceneGraph.ts`,
 * and all three are unit-tested without a GPU. That split is deliberate: the
 * view this one is modelled on lived in a single 900-line `onMount` closure,
 * and the product owner named that as the thing not to repeat.
 *
 * Three jobs that must happen exactly once per page:
 *
 * 1. `acquireVsCodeApi()` — may only be called once; acquired here and injected
 *    into the bridge, so every other module stays testable.
 * 2. Create the WebGL renderer, and degrade *visibly* if it cannot be created:
 *    `src/three/html.ts` already wrote the legend and the static-call
 *    disclosure into the document, so a machine with no WebGL shows the caveat
 *    and an explanation rather than a black rectangle.
 * 3. Start the render loop, and stop it whenever the tab is hidden
 *    (`visibilitychange`) — `retainContextWhenHidden` is off, but a webview can
 *    also be merely occluded, and a backgrounded 3D view must cost no frames.
 */

import {
  AmbientLight,
  Color,
  DirectionalLight,
  Fog,
  GridHelper,
  HemisphereLight,
  PerspectiveCamera,
  Raycaster,
  Scene,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

import type { Scene3dModel } from '../../../src/ir';
import { createThreeBridge, type VsCodeApi } from './bridge';
import { buildScene, type BuiltScene } from './sceneGraph';
import { paletteFor, parseCssColor, type ThreePalette } from './palette';
import { cameraDistanceFor, countsTextFor, totalCallSites } from './visual';

declare function acquireVsCodeApi(): VsCodeApi;

const root = document.getElementById('three-root');
if (root === null) {
  throw new Error('3d view: #three-root is missing from the webview document');
}

const bridge = createThreeBridge(acquireVsCodeApi());

// ---------------------------------------------------------------------------
// Renderer
// ---------------------------------------------------------------------------

let renderer: WebGLRenderer | undefined;
try {
  renderer = new WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(2, globalThis.devicePixelRatio || 1));
  renderer.setSize(root.clientWidth || 800, root.clientHeight || 600);
  root.appendChild(renderer.domElement);
} catch {
  renderer = undefined;
}

const failure = document.getElementById('failure');
if (renderer === undefined && failure !== null) {
  failure.style.display = 'block';
}

const scene = new Scene();
const camera = new PerspectiveCamera(52, aspect(), 0.5, 900);
const controls = renderer === undefined ? undefined : new OrbitControls(camera, renderer.domElement);
if (controls !== undefined) {
  controls.enableDamping = true;
  controls.dampingFactor = 0.075;
  controls.rotateSpeed = 0.7;
  controls.minDistance = 8;
  controls.maxDistance = 520;
}

// Lighting, from the reference view: a hemisphere for the ambient wash, one
// bright key so spheres read as spheres, and a dim fill so the side facing away
// is shaded rather than black.
const hemisphere = new HemisphereLight(0xffffff, 0x30343d, 0.5);
const key = new DirectionalLight(0xffffff, 0.8);
key.position.set(60, 90, 70);
const fill = new AmbientLight(0xffffff, 0.22);
scene.add(hemisphere, key, fill);

/**
 * The depth anchor. A grid on its own would run to the horizon as a hard edge;
 * the scene's fog is what fades it out, which is why the fog colour is always
 * the background colour and both are re-derived whenever the theme changes.
 *
 * The reference view uses a custom fading-grid shader. This is the same effect
 * for three lines and no GLSL — worth the trade in an experimental view.
 */
const grid = new GridHelper(440, 20);
grid.position.y = -62;
scene.add(grid);

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

let palette: ThreePalette = paletteFor(undefined, measuredBackground());
let themeKind: string | undefined;
let built: BuiltScene | undefined;
let model: Scene3dModel | undefined;
let revision = -1;
let selected: number | undefined;
let animating = bridge.restored.animating ?? true;
let running = false;
let startedAt = performance.now();

applyPalette();
restoreCamera();

// ---------------------------------------------------------------------------
// Scene delivery
// ---------------------------------------------------------------------------

function draw(next: Scene3dModel): void {
  built?.dispose();
  if (built !== undefined) {
    scene.remove(built.root);
  }
  model = next;
  built = buildScene(next, palette);
  scene.add(built.root);
  selected = undefined;
  built.setSelection(undefined);
  built.updateBeads(0);
  startedAt = performance.now();

  if (bridge.restored.camera === undefined) {
    frameCamera();
  }
  updateChrome();
  render();
}

/**
 * Point the camera at the whole scene. No measuring pass: the builder already
 * rescaled every layout into one fixed bounded ball, so a scene of two types
 * and one of a hundred both frame from the same distance.
 */
function frameCamera(): void {
  const distance = cameraDistanceFor(model?.spheres ?? []);
  camera.position.set(distance * 0.55, distance * 0.42, distance * 0.72);
  camera.lookAt(0, 0, 0);
  controls?.target.set(0, 0, 0);
  controls?.update();
}

function restoreCamera(): void {
  const saved = bridge.restored.camera;
  if (saved === undefined) {
    frameCamera();
    return;
  }
  camera.position.set(saved.x, saved.y, saved.z);
  camera.lookAt(0, 0, 0);
  controls?.target.set(0, 0, 0);
  controls?.update();
}

// ---------------------------------------------------------------------------
// Theme
// ---------------------------------------------------------------------------

function measuredBackground(): ReturnType<typeof parseCssColor> {
  try {
    return parseCssColor(globalThis.getComputedStyle(document.body).backgroundColor);
  } catch {
    return undefined;
  }
}

function applyPalette(): void {
  palette = paletteFor(themeKind, measuredBackground());
  scene.background = new Color(palette.background);
  // Fog range is a function of the fixed world bound, not of the model, for the
  // same reason the camera distance is.
  scene.fog = new Fog(palette.fog, 150, 470);
  hemisphere.groundColor = new Color(palette.ground === 'dark' ? 0x30343d : 0xd8dce4);
  grid.material.opacity = palette.ground === 'dark' ? 0.32 : 0.5;
  grid.material.transparent = true;
  grid.material.color = new Color(palette.grid);

  // The legend's swatches are painted from the same palette the spheres are, so
  // the two cannot drift — a hard-coded swatch would keep claiming "class is
  // orange" after someone changed the palette.
  const hex = (value: number): string => `#${value.toString(16).padStart(6, '0')}`;
  const swatches: readonly (readonly [string, string])[] = [
    ['swatch-class', hex(palette.entity.class)],
    ['swatch-struct', hex(palette.entity.struct)],
    ['swatch-interface', hex(palette.entity.interface)],
    ['swatch-trait', hex(palette.entity.trait)],
    ['swatch-enum', hex(palette.entity.enum)],
    ['swatch-unknown', hex(palette.entity.unknown)],
    ['swatch-ghost', hex(palette.ghost)],
  ];
  for (const [id, color] of swatches) {
    const element = document.getElementById(id);
    if (element !== null) {
      element.style.background = color;
    }
  }
  const ghostSwatch = document.getElementById('swatch-ghost');
  if (ghostSwatch !== null) {
    // Ghosts render wireframe, so their swatch is an outline, not a disc.
    ghostSwatch.style.background = 'transparent';
    ghostSwatch.style.border = `1px dashed ${hex(palette.ghost)}`;
  }
  const flowSwatch = document.getElementById('swatch-flow');
  if (flowSwatch !== null) {
    flowSwatch.style.background =
      palette.ground === 'dark'
        ? 'linear-gradient(90deg, #3dc9b0, #8b9df0)'
        : 'linear-gradient(90deg, #1f9c86, #5a6ecd)';
  }
}

// ---------------------------------------------------------------------------
// Chrome
// ---------------------------------------------------------------------------

function updateChrome(): void {
  const counts = document.getElementById('counts');
  if (counts !== null && model !== undefined) {
    counts.textContent = countsTextFor({
      spheres: model.spheres.length,
      links: model.links.length,
      flows: model.flows.length,
      callSites: totalCallSites(model.flows),
    });
  }

  const status = document.getElementById('status');
  if (status === null || model === undefined) {
    return;
  }
  const notes = model.meta.notes;
  if (notes.length === 0) {
    status.hidden = true;
    status.replaceChildren();
    return;
  }
  status.hidden = false;
  const heading = document.createElement('h2');
  heading.textContent = `What this picture cannot show (${notes.length})`;
  const list = document.createElement('ul');
  for (const note of notes) {
    const item = document.createElement('li');
    item.textContent = note;
    list.appendChild(item);
  }
  status.replaceChildren(heading, list);
}

// ---------------------------------------------------------------------------
// Interaction
// ---------------------------------------------------------------------------

const raycaster = new Raycaster();
const pointer = new Vector2();

function pick(event: MouseEvent): number | undefined {
  if (built === undefined || renderer === undefined) {
    return undefined;
  }
  const rect = renderer.domElement.getBoundingClientRect();
  pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
  pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(pointer, camera);
  const hits = raycaster.intersectObjects([...built.pickables], false);
  for (const hit of hits) {
    const index = built.sphereIndexOf(hit.object, hit.instanceId);
    if (index !== undefined) {
      return index;
    }
  }
  return undefined;
}

/**
 * A click selects, and *also* opens the declaration. One gesture doing two
 * things is right here: there is nothing else a sphere click could mean, and
 * requiring a double-click to reach the source would be a worse trade than the
 * occasional unwanted editor tab.
 */
function onClick(event: MouseEvent): void {
  const index = pick(event);
  select(index);
  if (index === undefined || model === undefined) {
    return;
  }
  const sphere = model.spheres[index];
  if (sphere !== undefined) {
    bridge.revealLocation(sphere.location);
  }
}

function select(index: number | undefined): void {
  selected = index;
  built?.setSelection(index);
  render();
}

if (renderer !== undefined) {
  renderer.domElement.addEventListener('click', onClick);
  renderer.domElement.addEventListener('pointermove', (event) => {
    if (built === undefined || renderer === undefined) {
      return;
    }
    renderer.domElement.style.cursor = pick(event) === undefined ? 'default' : 'pointer';
  });
}

globalThis.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    select(undefined);
  }
  if (event.key === ' ' || event.key === 'p') {
    animating = !animating;
    bridge.persist({ animating });
    if (animating) {
      startLoop();
    }
  }
});

// ---------------------------------------------------------------------------
// The loop
// ---------------------------------------------------------------------------

function render(): void {
  if (renderer === undefined) {
    return;
  }
  renderer.render(scene, camera);
}

function tick(): void {
  if (!running) {
    return;
  }
  const elapsed = (performance.now() - startedAt) / 1000;
  controls?.update();
  built?.updateBeads(elapsed);
  render();
  if (animating || controlsMoving) {
    requestAnimationFrame(tick);
  } else {
    running = false;
  }
}

let controlsMoving = false;
controls?.addEventListener('start', () => {
  controlsMoving = true;
  startLoop();
});
controls?.addEventListener('end', () => {
  controlsMoving = false;
  bridge.persist({
    camera: { x: camera.position.x, y: camera.position.y, z: camera.position.z },
  });
});

function startLoop(): void {
  if (running || renderer === undefined) {
    return;
  }
  running = true;
  requestAnimationFrame(tick);
}

/**
 * Pause when the tab is hidden. `retainContextWhenHidden` is off so a hidden
 * webview is usually torn down entirely — but a webview can also be merely
 * occluded by another tab in the same group, and that case is exactly what this
 * catches (decisions/16, "Consequences").
 */
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    running = false;
    return;
  }
  startedAt = performance.now() - (performance.now() - startedAt);
  startLoop();
});

globalThis.addEventListener('resize', () => {
  if (renderer === undefined) {
    return;
  }
  renderer.setSize(root.clientWidth || 800, root.clientHeight || 600);
  camera.aspect = aspect();
  camera.updateProjectionMatrix();
  render();
});

function aspect(): number {
  const width = root?.clientWidth || 800;
  const height = root?.clientHeight || 600;
  return width / Math.max(1, height);
}

// ---------------------------------------------------------------------------
// The bridge
// ---------------------------------------------------------------------------

globalThis.addEventListener('message', (event: MessageEvent) => {
  const message = bridge.accept(event.data);
  if (message === undefined) {
    return;
  }
  switch (message.type) {
    case 'theme':
      themeKind = message.kind;
      applyPalette();
      // Colours are baked into instance buffers and vertex arrays, so a theme
      // change rebuilds rather than re-tints. It happens once in a blue moon and
      // a rebuild of ≤150 spheres is a couple of milliseconds.
      if (model !== undefined) {
        draw(model);
      }
      return;
    case 'scene':
      if (message.revision <= revision) {
        return;
      }
      revision = message.revision;
      draw(message.scene);
      startLoop();
      return;
  }
});

bridge.ready();
startLoop();

// ---------------------------------------------------------------------------
// Test hook
// ---------------------------------------------------------------------------

/**
 * Scene-graph introspection for the headless check
 * (src/three/threeView.render.test.ts), published **only** when the page set
 * the flag before this module ran. A VS Code webview never sets it, so the
 * shipped view has no such global — but the check can still assert on what is
 * actually in the scene rather than on pixels alone.
 */
interface TestGlobals {
  __LSP_UML_THREE_TEST?: boolean;
  __lspUmlThree?: unknown;
}

const globals = globalThis as unknown as TestGlobals;
if (globals.__LSP_UML_THREE_TEST === true) {
  globals.__lspUmlThree = {
    ready: () => built !== undefined,
    hasWebgl: () => renderer !== undefined,
    sphereCount: () => built?.spheres.length ?? 0,
    flowCount: () => built?.flows.length ?? 0,
    beadCount: () => built?.beadCount ?? 0,
    /** Object3D children of the scene root — instanced meshes, lines, sprites. */
    objectCount: () => built?.root.children.length ?? 0,
    ground: () => palette.ground,
    selected: () => selected,
    /**
     * Render, then read the framebuffer back and report how many distinct
     * colours are in it.
     *
     * `gl.readPixels` immediately after a render is exact and needs no
     * `preserveDrawingBuffer`; screenshotting and decoding a PNG would only
     * approximate the same question. One is enough: a *uniform* image is what a
     * failed context, a camera aimed at nothing, and an all-black material set
     * all produce, and all three are otherwise silent.
     */
    pixelStats: () => {
      if (renderer === undefined) {
        return undefined;
      }
      render();
      const gl = renderer.getContext();
      const width = gl.drawingBufferWidth;
      const height = gl.drawingBufferHeight;
      const buffer = new Uint8Array(width * height * 4);
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, buffer);
      const seen = new Set<string>();
      // Every 17th pixel: enough to tell "one colour" from "a rendered scene"
      // without walking six million bytes on every call.
      for (let i = 0; i < buffer.length; i += 4 * 17) {
        seen.add(`${buffer[i]},${buffer[i + 1]},${buffer[i + 2]}`);
      }
      return { distinct: seen.size, width, height };
    },
    /** Advance the animation deterministically instead of waiting on wall time. */
    step: (seconds: number) => {
      built?.updateBeads(seconds);
      render();
    },
    /** Click the sphere at `index` without synthesising a real pointer event. */
    clickSphere: (index: number) => {
      const sphere = model?.spheres[index];
      select(index);
      if (sphere !== undefined) {
        bridge.revealLocation(sphere.location);
      }
    },
    /** Where a sphere ended up, so the check can aim a real click at it. */
    project: (index: number) => {
      const sphere = model?.spheres[index];
      if (sphere === undefined || renderer === undefined) {
        return undefined;
      }
      const projected = new Vector3(sphere.position.x, sphere.position.y, sphere.position.z);
      projected.project(camera);
      const rect = renderer.domElement.getBoundingClientRect();
      return {
        x: ((projected.x + 1) / 2) * rect.width + rect.left,
        y: ((1 - projected.y) / 2) * rect.height + rect.top,
      };
    },
  };
}
