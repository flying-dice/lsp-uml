/**
 * Turning a mouse position into a sphere index.
 *
 * One raycaster and one `Vector2`, reused across every move event — a pointer
 * that crosses the canvas fires these at screen refresh rate, and allocating a
 * pair per event is the kind of thing that shows up as GC sawtooth in a 3D
 * view.
 *
 * The scene-graph half of the answer (which instance of which instanced mesh a
 * hit belongs to) is `BuiltScene.sphereIndexOf`; this is only the screen-space
 * half.
 */

import { Raycaster, Vector2 } from 'three';
import type { PerspectiveCamera, WebGLRenderer } from 'three';

import type { BuiltScene } from './sceneGraph';

/** The bit of a pointer event this needs — so a test never has to build one. */
export interface PointerPosition {
  readonly clientX: number;
  readonly clientY: number;
}

export interface Picker {
  /** The sphere under the pointer, or `undefined` for empty space. */
  pick(event: PointerPosition): number | undefined;
}

/**
 * `renderer` and `built` are read through callbacks rather than captured,
 * because both change over the page's life: the renderer is absent without
 * WebGL, and the built scene is replaced wholesale on every `scene` message.
 */
export function createPicker(
  renderer: () => WebGLRenderer | undefined,
  camera: PerspectiveCamera,
  built: () => BuiltScene | undefined,
): Picker {
  const raycaster = new Raycaster();
  const pointer = new Vector2();

  return {
    pick(event: PointerPosition): number | undefined {
      const gl = renderer();
      const scene = built();
      if (gl === undefined || scene === undefined) {
        return undefined;
      }
      const rect = gl.domElement.getBoundingClientRect();
      pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      for (const hit of raycaster.intersectObjects([...scene.pickables], false)) {
        const index = scene.sphereIndexOf(hit.object, hit.instanceId);
        if (index !== undefined) {
          return index;
        }
      }
      return undefined;
    },
  };
}
