/**
 * The WebGL stage: renderer, camera, controls, lights, grid.
 *
 * Everything here happens exactly once per page and is pure three.js setup —
 * no scene model, no bridge, no palette decisions. Splitting it out of
 * ./main.ts leaves that file as composition and event wiring, which is what it
 * should be; this is the part that would otherwise be sixty lines of
 * `new Something(...)` at module scope before the first interesting line.
 *
 * ## Degrading without a GPU
 *
 * {@link createStage} never throws. A machine with no WebGL context gets a
 * stage whose `renderer` and `controls` are `undefined` and whose `scene`,
 * `camera` and lights are perfectly real — so every downstream `renderer?.` /
 * `controls?.` guard has something to guard, and `src/three/html.ts`'s
 * pre-written legend and static-call disclosure stay on screen instead of a
 * black rectangle (decisions/16-3d-system-view.md).
 */

import {
  AmbientLight,
  DirectionalLight,
  GridHelper,
  HemisphereLight,
  PerspectiveCamera,
  Scene,
  WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

/** Fallback viewport, used before the container has been laid out. */
const FALLBACK_WIDTH = 800;
const FALLBACK_HEIGHT = 600;

export interface Stage {
  /** `undefined` when this window could not create a WebGL context. */
  readonly renderer: WebGLRenderer | undefined;
  readonly scene: Scene;
  readonly camera: PerspectiveCamera;
  /** `undefined` whenever {@link Stage.renderer} is — orbit needs a canvas. */
  readonly controls: OrbitControls | undefined;
  /** Held so the palette can retint it when the theme changes. */
  readonly hemisphere: HemisphereLight;
  /** Held for the same reason, and because fog and grid share a colour. */
  readonly grid: GridHelper;
  /** The container's aspect ratio, floored so a zero-height pane cannot divide by zero. */
  aspect(): number;
  /** Resize the renderer and the camera to the container. No-op with no renderer. */
  resize(): void;
}

export function createStage(root: HTMLElement): Stage {
  const renderer = createRenderer(root);
  const scene = new Scene();

  const aspect = (): number => {
    const width = root.clientWidth || FALLBACK_WIDTH;
    const height = root.clientHeight || FALLBACK_HEIGHT;
    return width / Math.max(1, height);
  };

  const camera = new PerspectiveCamera(52, aspect(), 0.5, 900);
  const controls = renderer === undefined ? undefined : createControls(camera, renderer);

  // Lighting, from the reference view: a hemisphere for the ambient wash, one
  // bright key so spheres read as spheres, and a dim fill so the side facing
  // away is shaded rather than black.
  const hemisphere = new HemisphereLight(0xffffff, 0x30343d, 0.5);
  const key = new DirectionalLight(0xffffff, 0.8);
  key.position.set(60, 90, 70);
  const fill = new AmbientLight(0xffffff, 0.22);
  scene.add(hemisphere, key, fill);

  /**
   * The depth anchor. A grid on its own would run to the horizon as a hard
   * edge; the scene's fog is what fades it out, which is why the fog colour is
   * always the background colour and both are re-derived whenever the theme
   * changes.
   *
   * The reference view uses a custom fading-grid shader. This is the same
   * effect for three lines and no GLSL — worth the trade in an experimental view.
   */
  const grid = new GridHelper(440, 20);
  grid.position.y = -62;
  scene.add(grid);

  return {
    renderer,
    scene,
    camera,
    controls,
    hemisphere,
    grid,
    aspect,
    resize(): void {
      if (renderer === undefined) {
        return;
      }
      renderer.setSize(root.clientWidth || FALLBACK_WIDTH, root.clientHeight || FALLBACK_HEIGHT);
      camera.aspect = aspect();
      camera.updateProjectionMatrix();
    },
  };
}

function createRenderer(root: HTMLElement): WebGLRenderer | undefined {
  try {
    const renderer = new WebGLRenderer({
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    });
    renderer.setPixelRatio(Math.min(2, globalThis.devicePixelRatio || 1));
    renderer.setSize(root.clientWidth || FALLBACK_WIDTH, root.clientHeight || FALLBACK_HEIGHT);
    root.appendChild(renderer.domElement);
    return renderer;
  } catch {
    return undefined;
  }
}

function createControls(camera: PerspectiveCamera, renderer: WebGLRenderer): OrbitControls {
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.075;
  controls.rotateSpeed = 0.7;
  controls.minDistance = 8;
  controls.maxDistance = 520;
  return controls;
}
