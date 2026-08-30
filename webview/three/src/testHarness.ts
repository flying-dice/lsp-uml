/**
 * Scene-graph introspection for the headless render check
 * (src/three/threeView.render.test.ts).
 *
 * ## Why it exists
 *
 * A WebGL view is the hardest thing in this repo to assert on: a screenshot
 * tells you *something was drawn*, not *the right things were drawn*, and the
 * three failure modes that matter most — a context that never came up, a camera
 * aimed at nothing, an all-black material set — all produce the same uniform
 * rectangle. So the check asks the scene graph directly, and asks the
 * framebuffer only the one question a screenshot answers honestly: "is this
 * more than one colour?".
 *
 * ## Why it is a module and not eighty lines at the bottom of main.ts
 *
 * It was eighty lines at the bottom of main.ts, which made the entry point read
 * as though test scaffolding were part of booting the view. Two of its members
 * (`pixelStats`, `project`) are real logic — a framebuffer readback and a
 * world-to-screen projection — and neither has anything to do with the other
 * things main.ts does.
 *
 * ## Why the import is static
 *
 * {@link installThreeTestHarness} checks the flag itself and installs nothing
 * unless the page set it before this bundle ran; a VS Code webview never does,
 * so the shipped view has no such global. The *import* is nonetheless static,
 * because webview/three/build.mjs is deliberately `splitting: false` — one
 * self-contained file is what lets the host's CSP admit exactly one nonce'd
 * script — and a dynamic import here would either produce a second chunk or be
 * inlined as a promise, adding a race to harness installation for no size win.
 * The harness was already in the shipped bundle before this refactor; nothing
 * about that changed.
 */

import { Vector3 } from 'three';
import type { PerspectiveCamera, WebGLRenderer } from 'three';

import type { Scene3dModel, SourceLocation } from '../../../src/ir';
import type { ThreePalette } from './palette';
import type { BuiltScene } from './sceneGraph';

/** Set by the check's page before the bundle loads; never set in a webview. */
export const THREE_TEST_FLAG = '__LSP_UML_THREE_TEST';
/** Where the probe is published when the flag is set. */
export const THREE_TEST_GLOBAL = '__lspUmlThree';

/**
 * Everything the harness reads, as accessors — the values it reports all change
 * over the page's life (a new scene, a theme swap, a selection), so capturing
 * them once would freeze the probe at boot.
 */
export interface ThreeTestDeps {
  renderer(): WebGLRenderer | undefined;
  camera(): PerspectiveCamera;
  built(): BuiltScene | undefined;
  model(): Scene3dModel | undefined;
  palette(): ThreePalette;
  selected(): number | undefined;
  render(): void;
  select(index: number | undefined): void;
  reveal(location: SourceLocation): void;
}

interface TestGlobals {
  [THREE_TEST_FLAG]?: boolean;
  [THREE_TEST_GLOBAL]?: unknown;
}

/** Install the probe **only** when the page asked for it. Otherwise a no-op. */
export function installThreeTestHarness(deps: ThreeTestDeps): void {
  const globals = globalThis as unknown as TestGlobals;
  if (globals[THREE_TEST_FLAG] !== true) {
    return;
  }
  globals[THREE_TEST_GLOBAL] = createThreeTestProbe(deps);
}

/** The probe itself, separated from installation so its shape is inspectable. */
export function createThreeTestProbe(deps: ThreeTestDeps) {
  return {
    ready: () => deps.built() !== undefined,
    hasWebgl: () => deps.renderer() !== undefined,
    sphereCount: () => deps.built()?.spheres.length ?? 0,
    flowCount: () => deps.built()?.flows.length ?? 0,
    beadCount: () => deps.built()?.beadCount ?? 0,
    /** Object3D children of the scene root — instanced meshes, lines, sprites. */
    objectCount: () => deps.built()?.root.children.length ?? 0,
    ground: () => deps.palette().ground,
    selected: () => deps.selected(),

    /**
     * Render, then read the framebuffer back and report how many distinct
     * colours are in it.
     *
     * `gl.readPixels` immediately after a render is exact and needs no
     * `preserveDrawingBuffer`; screenshotting and decoding a PNG would only
     * approximate the same question. One number is enough: a *uniform* image is
     * what a failed context, a camera aimed at nothing, and an all-black
     * material set all produce, and all three are otherwise silent.
     */
    pixelStats: () => {
      const renderer = deps.renderer();
      if (renderer === undefined) {
        return undefined;
      }
      deps.render();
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
      deps.built()?.updateBeads(seconds);
      deps.render();
    },

    /** Click the sphere at `index` without synthesising a real pointer event. */
    clickSphere: (index: number) => {
      const sphere = deps.model()?.spheres[index];
      deps.select(index);
      if (sphere !== undefined) {
        deps.reveal(sphere.location);
      }
    },

    /** Where a sphere ended up, so the check can aim a real click at it. */
    project: (index: number) => {
      const sphere = deps.model()?.spheres[index];
      const renderer = deps.renderer();
      if (sphere === undefined || renderer === undefined) {
        return undefined;
      }
      const projected = new Vector3(sphere.position.x, sphere.position.y, sphere.position.z);
      projected.project(deps.camera());
      const rect = renderer.domElement.getBoundingClientRect();
      return {
        x: ((projected.x + 1) / 2) * rect.width + rect.left,
        y: ((1 - projected.y) / 2) * rect.height + rect.top,
      };
    },
  };
}
