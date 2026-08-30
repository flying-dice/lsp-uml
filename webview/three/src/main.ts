/**
 * 3D system view webview entry point (boards/project-backlog/30,
 * decisions/16-3d-system-view.md).
 *
 * This module is the *only* impure one in the app, and after card 31 it is only
 * that: composition and event wiring. Everything it can push out, it has —
 *
 * - colour rules → ./palette.ts
 * - bead and curve arithmetic → ./visual.ts
 * - the scene graph → ./sceneGraph.ts
 * - renderer, camera, controls, lights, grid → ./stage.ts
 * - legend, counts and caveat painting → ./chrome.ts
 * - screen-space hit testing → ./picking.ts
 * - the frame loop → ./renderLoop.ts
 * - the headless check's introspection probe → ./testHarness.ts
 *
 * — and all of them are unit-tested or exercised without a GPU. That split is
 * deliberate: the view this one is modelled on lived in a single 900-line
 * `onMount` closure, and the product owner named that as the thing not to
 * repeat. What is left here is the state five of those modules share, and the
 * events that change it.
 *
 * Three jobs that must happen exactly once per page:
 *
 * 1. `acquireVsCodeApi()` — may only be called once; acquired here and injected
 *    into the bridge, so every other module stays testable.
 * 2. Create the WebGL stage, and degrade *visibly* if it cannot be created:
 *    `src/three/html.ts` already wrote the legend and the static-call
 *    disclosure into the document, so a machine with no WebGL shows the caveat
 *    and an explanation rather than a black rectangle.
 * 3. Start the render loop, and stop it whenever the tab is hidden
 *    (`visibilitychange`) — `retainContextWhenHidden` is off, but a webview can
 *    also be merely occluded, and a backgrounded 3D view must cost no frames.
 */

import { Color, Fog } from 'three';

import type { Scene3dModel } from '../../../src/ir';
import type { ThreeThemeKind } from '../../../src/threeBridge/protocol';
import { createThreeBridge, type VsCodeApi } from './bridge';
import { paintCounts, paintDisclosure, paintLegend, paintNotes, showWebglFailure } from './chrome';
import { paletteFor, parseCssColor, type ThreePalette } from './palette';
import { createPicker } from './picking';
import { createRenderLoop } from './renderLoop';
import { buildScene, type BuiltScene } from './sceneGraph';
import { createStage } from './stage';
import { installThreeTestHarness } from './testHarness';
import { cameraDistanceFor } from './visual';

declare function acquireVsCodeApi(): VsCodeApi;

const root = document.getElementById('three-root');
if (root === null) {
  throw new Error('3d view: #three-root is missing from the webview document');
}

const bridge = createThreeBridge(acquireVsCodeApi());

const stage = createStage(root);
const { scene, camera, controls } = stage;
if (stage.renderer === undefined) {
  showWebglFailure();
}

// ---------------------------------------------------------------------------
// State
//
// The five things every module above needs to agree on. Held here because this
// is the only place that changes them.
// ---------------------------------------------------------------------------

let palette: ThreePalette = paletteFor(undefined, measuredBackground());
/**
 * The theme the host last announced, or `undefined` before the first `theme`
 * message. Typed as the bridge's own union rather than `string`: the value only
 * ever comes from `ThreeThemeMessage.kind` and only ever goes into
 * `paletteFor`, both of which speak {@link ThreeThemeKind}.
 */
let themeKind: ThreeThemeKind | undefined;
let built: BuiltScene | undefined;
let model: Scene3dModel | undefined;
let revision = -1;
let selected: number | undefined;
let animating = bridge.restored.animating ?? true;
let controlsMoving = false;
let startedAt = performance.now();

applyPalette();
restoreCamera();

// ---------------------------------------------------------------------------
// Scene delivery
// ---------------------------------------------------------------------------

function draw(next: Scene3dModel): void {
  // First, and before anything that can touch the renderer: the disclosure is
  // the one thing that must be on screen even on a machine with no WebGL
  // (decisions/16), and it comes off the scene rather than out of a constant —
  // see `paintDisclosure`.
  paintDisclosure(next);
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
  paintCounts(next);
  paintNotes(next);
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

/**
 * Re-derive everything the theme decides. The scene's own colours are baked
 * into instance buffers and vertex arrays, so a theme change *rebuilds* the
 * scene (see the `theme` case below) rather than re-tinting it; what this
 * touches is the parts that live outside the built scene — ground, fog, grid,
 * and the legend swatches.
 */
function applyPalette(): void {
  palette = paletteFor(themeKind, measuredBackground());
  scene.background = new Color(palette.background);
  // Fog range is a function of the fixed world bound, not of the model, for the
  // same reason the camera distance is.
  scene.fog = new Fog(palette.fog, 150, 470);
  stage.hemisphere.groundColor = new Color(palette.ground === 'dark' ? 0x30343d : 0xd8dce4);
  stage.grid.material.opacity = palette.ground === 'dark' ? 0.32 : 0.5;
  stage.grid.material.transparent = true;
  stage.grid.material.color = new Color(palette.grid);
  paintLegend(palette);
}

// ---------------------------------------------------------------------------
// Interaction
// ---------------------------------------------------------------------------

const picker = createPicker(
  () => stage.renderer,
  camera,
  () => built,
);

/**
 * A click selects, and *also* opens the declaration. One gesture doing two
 * things is right here: there is nothing else a sphere click could mean, and
 * requiring a double-click to reach the source would be a worse trade than the
 * occasional unwanted editor tab.
 */
function onClick(event: MouseEvent): void {
  const index = picker.pick(event);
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

const canvas = stage.renderer?.domElement;
if (canvas !== undefined) {
  canvas.addEventListener('click', onClick);
  canvas.addEventListener('pointermove', (event) => {
    canvas.style.cursor = picker.pick(event) === undefined ? 'default' : 'pointer';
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
      loop.start();
    }
  }
});

// ---------------------------------------------------------------------------
// The loop
// ---------------------------------------------------------------------------

function render(): void {
  stage.renderer?.render(scene, camera);
}

const loop = createRenderLoop({
  canRun: () => stage.renderer !== undefined,
  frame: () => {
    const elapsed = (performance.now() - startedAt) / 1000;
    controls?.update();
    built?.updateBeads(elapsed);
    render();
    // Keep going only while there is a reason to: an animating scene, or a
    // drag in progress. Otherwise the loop winds itself down.
    return animating || controlsMoving;
  },
});

controls?.addEventListener('start', () => {
  controlsMoving = true;
  loop.start();
});
controls?.addEventListener('end', () => {
  controlsMoving = false;
  bridge.persist({
    camera: { x: camera.position.x, y: camera.position.y, z: camera.position.z },
  });
});

/**
 * Pause when the tab is hidden. `retainContextWhenHidden` is off so a hidden
 * webview is usually torn down entirely — but a webview can also be merely
 * occluded by another tab in the same group, and that case is exactly what this
 * catches (decisions/16, "Consequences").
 */
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    loop.stop();
    return;
  }
  startedAt = performance.now() - (performance.now() - startedAt);
  loop.start();
});

globalThis.addEventListener('resize', () => {
  stage.resize();
  render();
});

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
      loop.start();
      return;
  }
});

bridge.ready();
loop.start();

// Installs nothing unless the page set the flag before this bundle ran — which
// a VS Code webview never does. See ./testHarness.ts.
installThreeTestHarness({
  renderer: () => stage.renderer,
  camera: () => camera,
  built: () => built,
  model: () => model,
  palette: () => palette,
  selected: () => selected,
  render,
  select,
  reveal: (location) => {
    bridge.revealLocation(location);
  },
});
