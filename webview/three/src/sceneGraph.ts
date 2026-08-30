/**
 * `Scene3dModel` → three.js objects.
 *
 * Everything that decides *where* something goes has already happened on the
 * host (`src/ir/scene3d.ts`): this module receives finished coordinates and
 * turns them into GPU resources. It owns no layout, no solver and no clock —
 * {@link BuiltScene.updateBeads} is handed the elapsed time by the caller.
 *
 * ## Draw-call budget, and why the spheres are instanced
 *
 * One shared `SphereGeometry(1, 24, 16)` and **two** `InstancedMesh`es — solid
 * and wireframe — carry every sphere in the scene, so 150 types cost two draw
 * calls rather than 150. Per-instance size comes from the instance matrix and
 * per-instance colour from `instanceColor`; a partially harvested entity or a
 * ghost goes in the wireframe mesh, which is the only distinction that cannot
 * be expressed per instance.
 *
 * Selection therefore dims through **colour**, multiplying every unselected
 * instance by {@link DIM_FACTOR}, never through opacity: transparency on an
 * instanced mesh forces a per-instance depth sort every frame, and a cosmetic
 * highlight is not worth that. Both choices are lifted from the product owner's
 * earlier force-graph view (flying-dice/pseudoscript, `ForceGraph.svelte`).
 *
 * ## The beads
 *
 * Every flow edge's beads live in **one** `THREE.Points` with one position
 * buffer, updated in place each frame from the precomputed curves. Beads that
 * should not be visible are parked at `NaN`, which the GPU discards — cheaper
 * and steadier than toggling `visible` or fading alpha, which would re-sort a
 * transparent buffer.
 */

import type {
  Object3D,
  SpriteMaterial} from 'three';
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  InstancedMesh,
  LineBasicMaterial,
  LineSegments,
  Matrix4,
  MeshStandardMaterial,
  NormalBlending,
  Points,
  PointsMaterial,
  QuadraticBezierCurve3,
  SphereGeometry,
  Vector3,
  type Texture,
} from 'three';

import type { Scene3dModel, SceneFlow, SceneLink, SceneSphere } from '../../../src/ir';
import { createDotTexture, createLabel } from './labels';
import { DIM_FACTOR, blendModeFor, flowColorFor, type ThreePalette } from './palette';
import {
  beadCountFor,
  beadOpacity,
  beadPhases,
  beadSpeedFor,
  curveControlPoint,
  labelHeightFor,
  labelTextFor,
} from './visual';

/** Samples per flow curve when drawing its faint route line. */
const CURVE_SAMPLES = 24;

/** What one bead is, and where it is going. */
interface Bead {
  readonly flowIndex: number;
  readonly curve: QuadraticBezierCurve3;
  readonly phase: number;
  readonly speed: number;
}

export interface BuiltScene {
  readonly root: Group;
  readonly spheres: readonly SceneSphere[];
  readonly flows: readonly SceneFlow[];
  /** Every mesh a raycaster should test. */
  readonly pickables: readonly Object3D[];
  /** Sphere index behind a raycast hit, or `undefined` if the hit was not a sphere. */
  sphereIndexOf(object: Object3D, instanceId: number | undefined): number | undefined;
  /** Dim everything except `index` (and the flows touching it). `undefined` clears. */
  setSelection(index: number | undefined): void;
  /** Advance the beads. `elapsed` is seconds since the scene was built. */
  updateBeads(elapsed: number): void;
  /** Total beads in flight — the headless check asserts on this. */
  readonly beadCount: number;
  /** Release every GPU resource this scene owns. */
  dispose(): void;
}

/**
 * A sink for everything that owns GPU memory.
 *
 * Centralised and typed, per resource, rather than a `traverse` at dispose time
 * that guesses what needs releasing — a geometry shared by two meshes must be
 * released once, and a `traverse` cannot know that.
 */
type Disposables = { dispose(): void }[];

/**
 * Where every sphere ended up, so a raycast hit and a selection change can both
 * be answered without walking the scene.
 */
interface SphereLayer {
  readonly solidMesh: InstancedMesh | undefined;
  readonly wireMesh: InstancedMesh | undefined;
  /** sphere index → which mesh holds it, and at what instance slot. */
  readonly slots: ReadonlyMap<number, { mesh: InstancedMesh; slot: number }>;
  /** The reverse, keyed by mesh uuid, for raycast hits. */
  readonly bySlot: ReadonlyMap<string, number[]>;
}

interface LabelHandle {
  readonly material: SpriteMaterial;
  readonly index: number;
  readonly baseOpacity: number;
}

interface FlowLayer {
  /** The flows actually drawn — one whose endpoints are missing is skipped. */
  readonly drawnFlows: readonly SceneFlow[];
  readonly flowLines: ReturnType<typeof makeFlowLines>;
  readonly beads: readonly Bead[];
  readonly beadObject: ReturnType<typeof makeBeads>;
  /** flow index → the two sphere indices it touches, for hover emphasis. */
  readonly flowEndpoints: readonly { from: number; to: number }[];
}

/**
 * Compose the four layers, in draw order, and hand back the facade the view
 * drives.
 *
 * The four `add…Layer` calls below are ordered on purpose: the spheres are
 * opaque and go down first, the label sprites and the bead points are
 * transparent and must come after everything they can be seen through. Each
 * builder adds to `root` and files what it allocated with `disposables`; this
 * function keeps only the handles the facade needs afterwards.
 */
export function buildScene(model: Scene3dModel, palette: ThreePalette): BuiltScene {
  const root = new Group();
  const disposables: Disposables = [];

  /** Every sphere by id — both the label layer and the flow layer need it. */
  const positionOf = new Map<string, SceneSphere>();
  for (const sphere of model.spheres) {
    positionOf.set(sphere.id, sphere);
  }

  const { solidMesh, wireMesh, slots, bySlot } = addSphereLayer(model, palette, root, disposables);
  const labels = addLabelLayer(model, palette, root, disposables);
  addLinkLayer(model, positionOf, palette, root, disposables);
  const { drawnFlows, flowLines, beads, beadObject, flowEndpoints } = addFlowLayer(
    model,
    positionOf,
    palette,
    root,
    disposables,
  );

  const scratch = new Vector3();
  let selected: number | undefined;

  return {
    root,
    spheres: model.spheres,
    flows: drawnFlows,
    pickables: [solidMesh, wireMesh].filter((mesh): mesh is InstancedMesh => mesh !== undefined),

    sphereIndexOf(object: Object3D, instanceId: number | undefined): number | undefined {
      if (instanceId === undefined) {
        return undefined;
      }
      return bySlot.get(object.uuid)?.[instanceId];
    },

    setSelection(index: number | undefined): void {
      selected = index;
      const color = new Color();
      model.spheres.forEach((sphere, i) => {
        const placed = slots.get(i);
        if (placed === undefined) {
          return;
        }
        color.set(colorOf(sphere, palette));
        if (selected !== undefined && selected !== i) {
          color.multiplyScalar(DIM_FACTOR);
        }
        placed.mesh.setColorAt(placed.slot, color);
      });
      for (const mesh of [solidMesh, wireMesh]) {
        if (mesh?.instanceColor != null) {
          mesh.instanceColor.needsUpdate = true;
        }
      }
      for (const label of labels) {
        label.material.opacity =
          selected === undefined || selected === label.index
            ? label.baseOpacity
            : label.baseOpacity * 0.25;
      }
      if (flowLines !== undefined) {
        flowLines.setEmphasis(selected, flowEndpoints);
      }
    },

    updateBeads(elapsed: number): void {
      if (beadObject === undefined) {
        return;
      }
      const positions = beadObject.positions;
      const opacity = beadOpacity(elapsed);
      beadObject.points.material.opacity = opacity;
      beads.forEach((bead, i) => {
        const hidden =
          selected !== undefined &&
          flowEndpoints[bead.flowIndex]?.from !== selected &&
          flowEndpoints[bead.flowIndex]?.to !== selected;
        if (hidden) {
          // Parked off-screen: the GPU discards a NaN vertex, which costs
          // nothing and never disturbs the transparent draw order.
          positions[i * 3] = Number.NaN;
          positions[i * 3 + 1] = Number.NaN;
          positions[i * 3 + 2] = Number.NaN;
          return;
        }
        const t = (bead.phase + elapsed * bead.speed) % 1;
        bead.curve.getPointAt(t, scratch);
        positions[i * 3] = scratch.x;
        positions[i * 3 + 1] = scratch.y;
        positions[i * 3 + 2] = scratch.z;
      });
      beadObject.attribute.needsUpdate = true;
    },

    beadCount: beads.length,

    dispose(): void {
      for (const disposable of disposables) {
        disposable.dispose();
      }
      disposables.length = 0;
      root.clear();
    },
  };
}

// ---------------------------------------------------------------------------
// Layers
//
// One function per visual layer, each with the same contract: add your objects
// to `root`, file everything you allocated with `disposables`, and return only
// what the facade still needs. They are called in draw order by `buildScene`.
// ---------------------------------------------------------------------------

/**
 * The spheres: two `InstancedMesh`es — solid and wireframe — sharing one
 * geometry, plus the two index maps that make a raycast hit and a selection
 * change answerable in constant time.
 *
 * A sphere is wireframe when it is partially harvested *or* a ghost, which is
 * the one distinction that cannot be expressed per instance (see the header).
 */
function addSphereLayer(
  model: Scene3dModel,
  palette: ThreePalette,
  root: Group,
  disposables: Disposables,
): SphereLayer {
  const geometry = new SphereGeometry(1, 24, 16);
  disposables.push(geometry);

  const isWireframe = (sphere: SceneSphere): boolean => sphere.isPartial || sphere.isGhost;

  const solidMaterial = new MeshStandardMaterial({ roughness: 0.45, metalness: 0.08 });
  const wireMaterial = new MeshStandardMaterial({
    roughness: 0.6,
    metalness: 0,
    wireframe: true,
    side: DoubleSide,
  });
  disposables.push(solidMaterial, wireMaterial);

  const solidMesh = makeInstances(
    geometry,
    solidMaterial,
    model.spheres.filter((sphere) => !isWireframe(sphere)),
    palette,
  );
  const wireMesh = makeInstances(geometry, wireMaterial, model.spheres.filter(isWireframe), palette);
  if (solidMesh !== undefined) {
    root.add(solidMesh);
  }
  if (wireMesh !== undefined) {
    root.add(wireMesh);
  }

  const slots = new Map<number, { mesh: InstancedMesh; slot: number }>();
  const bySlot = new Map<string, number[]>();
  const solidIndices: number[] = [];
  const wireIndices: number[] = [];
  model.spheres.forEach((sphere, index) => {
    const wireframe = isWireframe(sphere);
    const mesh = wireframe ? wireMesh : solidMesh;
    const bucket = wireframe ? wireIndices : solidIndices;
    if (mesh === undefined) {
      return;
    }
    const slot = bucket.length;
    bucket.push(index);
    slots.set(index, { mesh, slot });
  });
  if (solidMesh !== undefined) {
    bySlot.set(solidMesh.uuid, solidIndices);
  }
  if (wireMesh !== undefined) {
    bySlot.set(wireMesh.uuid, wireIndices);
  }

  return { solidMesh, wireMesh, slots, bySlot };
}

/**
 * One canvas-texture sprite per sphere, floated above it.
 *
 * Sprites rather than `CSS2DRenderer` objects, deliberately: a CSS label
 * positions with an inline `transform`, which would drag `'unsafe-inline'` back
 * into the 3D view's `style-src` — the one concession its CSP does *not* make
 * (src/three/html.ts, decisions/16).
 *
 * A label the browser could not rasterise is simply skipped, which is why the
 * returned handles carry their own sphere `index` rather than being positional.
 */
function addLabelLayer(
  model: Scene3dModel,
  palette: ThreePalette,
  root: Group,
  disposables: Disposables,
): LabelHandle[] {
  const labels: LabelHandle[] = [];
  model.spheres.forEach((sphere, index) => {
    const baseOpacity = sphere.isGhost ? 0.65 : 0.95;
    const made = createLabel(labelTextFor(sphere), {
      color: palette.label,
      halo: palette.labelHalo,
      worldHeight: 2.4 + sphere.radius * 0.35,
      opacity: baseOpacity,
    });
    if (made === undefined) {
      return;
    }
    made.sprite.position.set(
      sphere.position.x,
      sphere.position.y + labelHeightFor(sphere.radius, index),
      sphere.position.z,
    );
    root.add(made.sprite);
    disposables.push(made.texture, made.material);
    labels.push({ material: made.material, index, baseOpacity });
  });
  return labels;
}

/**
 * Relationship lines, in two `LineSegments` — solid and dashed.
 *
 * Two rather than one per relationship kind because dashing is a *material*
 * property while colour is per vertex: the four kinds collapse to two draw
 * calls, and which kinds dash is the UML convention (implementation and
 * dependency).
 *
 * Nothing is returned: lines are never re-tinted or emphasised, so once they
 * are in the scene the facade has no further use for them.
 */
function addLinkLayer(
  model: Scene3dModel,
  positionOf: ReadonlyMap<string, SceneSphere>,
  palette: ThreePalette,
  root: Group,
  disposables: Disposables,
): void {
  const solidLinks = model.links.filter(
    (link) => link.kind === 'inheritance' || link.kind === 'association',
  );
  const dashedLinks = model.links.filter(
    (link) => link.kind === 'implementation' || link.kind === 'dependency',
  );

  for (const object of [
    makeLinkLines(solidLinks, positionOf, palette, false),
    makeLinkLines(dashedLinks, positionOf, palette, true),
  ]) {
    if (object !== undefined) {
      root.add(object.lines);
      disposables.push(object.lines.geometry, object.lines.material);
    }
  }
}

/**
 * Call-flow curves and the beads that run along them.
 *
 * A flow whose endpoints are not both in the scene is dropped rather than
 * drawn to nowhere, which is why `drawnFlows` is returned instead of
 * `model.flows` being reused: every index downstream — curves, colours, beads,
 * endpoints — is an index into *that* array.
 */
function addFlowLayer(
  model: Scene3dModel,
  positionOf: ReadonlyMap<string, SceneSphere>,
  palette: ThreePalette,
  root: Group,
  disposables: Disposables,
): FlowLayer {
  const curves: QuadraticBezierCurve3[] = [];
  const flowColors: Color[] = [];
  const drawnFlows: SceneFlow[] = [];
  for (const flow of model.flows) {
    const from = positionOf.get(flow.from);
    const to = positionOf.get(flow.to);
    if (from === undefined || to === undefined) {
      continue;
    }
    const control = curveControlPoint(from.position, to.position);
    curves.push(
      new QuadraticBezierCurve3(
        new Vector3(from.position.x, from.position.y, from.position.z),
        new Vector3(control.x, control.y, control.z),
        new Vector3(to.position.x, to.position.y, to.position.z),
      ),
    );
    flowColors.push(new Color(flowColorFor(flow.id)));
    drawnFlows.push(flow);
  }

  const flowLines = makeFlowLines(curves, flowColors);
  if (flowLines !== undefined) {
    root.add(flowLines.lines);
    disposables.push(flowLines.lines.geometry, flowLines.lines.material);
  }

  const beads: Bead[] = [];
  drawnFlows.forEach((flow, flowIndex) => {
    const curve = curves[flowIndex];
    if (curve === undefined) {
      return;
    }
    for (const phase of beadPhases(beadCountFor(flow.weight))) {
      beads.push({ flowIndex, curve, phase, speed: beadSpeedFor(flow.weight) });
    }
  });

  const dotTexture = createDotTexture();
  if (dotTexture !== undefined) {
    disposables.push(dotTexture);
  }
  const beadObject = makeBeads(beads, flowColors, palette, dotTexture);
  if (beadObject !== undefined) {
    root.add(beadObject.points);
    disposables.push(beadObject.points.geometry, beadObject.points.material);
  }

  const flowEndpoints = drawnFlows.map((flow) => ({
    from: model.spheres.findIndex((sphere) => sphere.id === flow.from),
    to: model.spheres.findIndex((sphere) => sphere.id === flow.to),
  }));

  return { drawnFlows, flowLines, beads, beadObject, flowEndpoints };
}

// ---------------------------------------------------------------------------
// Pieces
// ---------------------------------------------------------------------------

function colorOf(sphere: SceneSphere, palette: ThreePalette): number {
  return sphere.isGhost ? palette.ghost : palette.entity[sphere.kind];
}

function makeInstances(
  geometry: SphereGeometry,
  material: MeshStandardMaterial,
  spheres: readonly SceneSphere[],
  palette: ThreePalette,
): InstancedMesh | undefined {
  if (spheres.length === 0) {
    return undefined;
  }
  const mesh = new InstancedMesh(geometry, material, spheres.length);
  const matrix = new Matrix4();
  const color = new Color();
  spheres.forEach((sphere, index) => {
    matrix.makeScale(sphere.radius, sphere.radius, sphere.radius);
    matrix.setPosition(sphere.position.x, sphere.position.y, sphere.position.z);
    mesh.setMatrixAt(index, matrix);
    color.set(colorOf(sphere, palette));
    mesh.setColorAt(index, color);
  });
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor != null) {
    mesh.instanceColor.needsUpdate = true;
  }
  // The scene is a fixed bounded ball (src/ir/scene3d.ts) and nothing moves, so
  // three's per-frame bounds recomputation has nothing to find.
  mesh.frustumCulled = false;
  return mesh;
}

/**
 * One `LineSegments` for a whole set of relationship lines — solid or dashed.
 *
 * Takes {@link SceneLink} rather than a structural `{ from, to, kind: string }`
 * echo of it. Widening `kind` to `string` was what forced the
 * `as keyof typeof palette.link` cast on the colour lookup below, and that cast
 * was load-bearing in the wrong direction: `palette.link` is already
 * `Record<RelationshipKind, number>` (./palette.ts), so with the real type the
 * lookup is exhaustive and total, and a relationship kind added to the IR
 * becomes a compile error here instead of a silent fall through to
 * `association`. The `?? palette.link.association` stays as the run-time
 * belt-and-braces for a message that slipped past the bridge guard.
 */
function makeLinkLines(
  links: readonly SceneLink[],
  positionOf: ReadonlyMap<string, SceneSphere>,
  palette: ThreePalette,
  dashed: boolean,
): { lines: LineSegments<BufferGeometry, LineBasicMaterial> } | undefined {
  const positions: number[] = [];
  const colors: number[] = [];
  const color = new Color();
  for (const link of links) {
    const from = positionOf.get(link.from);
    const to = positionOf.get(link.to);
    if (from === undefined || to === undefined) {
      continue;
    }
    positions.push(
      from.position.x,
      from.position.y,
      from.position.z,
      to.position.x,
      to.position.y,
      to.position.z,
    );
    color.set(palette.link[link.kind] ?? palette.link.association);
    colors.push(color.r, color.g, color.b, color.r, color.g, color.b);
  }
  if (positions.length === 0) {
    return undefined;
  }

  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));

  // A dashed *line* would need `LineDashedMaterial` plus `computeLineDistances`;
  // the honest cheap alternative for a relationship that is "not a solid one" is
  // a thinner, more transparent line, which reads the same at 3D distances where
  // a dash pattern would alias into a dotted mess anyway.
  const material = new LineBasicMaterial({
    vertexColors: true,
    transparent: true,
    opacity: dashed ? 0.34 : 0.62,
    depthWrite: false,
    fog: true,
  });
  const lines = new LineSegments(geometry, material);
  lines.frustumCulled = false;
  return { lines };
}

function makeFlowLines(
  curves: readonly QuadraticBezierCurve3[],
  colors: readonly Color[],
): {
  lines: LineSegments<BufferGeometry, LineBasicMaterial>;
  setEmphasis(
    selected: number | undefined,
    endpoints: readonly { from: number; to: number }[],
  ): void;
} | undefined {
  if (curves.length === 0) {
    return undefined;
  }
  const positions: number[] = [];
  const colorData: number[] = [];
  /** Vertex range each flow occupies, so emphasis can rewrite just its slice. */
  const ranges: { start: number; count: number }[] = [];

  curves.forEach((curve, index) => {
    const color = colors[index] ?? new Color(0xffffff);
    const points = curve.getPoints(CURVE_SAMPLES);
    const start = positions.length / 3;
    for (let i = 0; i + 1 < points.length; i += 1) {
      const a = points[i];
      const b = points[i + 1];
      if (a === undefined || b === undefined) {
        continue;
      }
      positions.push(a.x, a.y, a.z, b.x, b.y, b.z);
      colorData.push(color.r, color.g, color.b, color.r, color.g, color.b);
    }
    ranges.push({ start, count: positions.length / 3 - start });
  });

  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  const colorAttribute = new Float32BufferAttribute(colorData, 3);
  geometry.setAttribute('color', colorAttribute);

  const material = new LineBasicMaterial({
    vertexColors: true,
    transparent: true,
    opacity: 0.3,
    depthWrite: false,
    fog: true,
  });
  const lines = new LineSegments(geometry, material);
  lines.frustumCulled = false;

  const base = Float32Array.from(colorData);

  return {
    lines,
    setEmphasis(selected, endpoints): void {
      const array = colorAttribute.array as Float32Array;
      ranges.forEach((range, flowIndex) => {
        const touches =
          selected === undefined ||
          endpoints[flowIndex]?.from === selected ||
          endpoints[flowIndex]?.to === selected;
        const factor = touches ? 1 : DIM_FACTOR;
        for (let v = range.start; v < range.start + range.count; v += 1) {
          array[v * 3] = (base[v * 3] as number) * factor;
          array[v * 3 + 1] = (base[v * 3 + 1] as number) * factor;
          array[v * 3 + 2] = (base[v * 3 + 2] as number) * factor;
        }
      });
      colorAttribute.needsUpdate = true;
    },
  };
}

function makeBeads(
  beads: readonly Bead[],
  flowColors: readonly Color[],
  palette: ThreePalette,
  dot: Texture | undefined,
): {
  points: Points<BufferGeometry, PointsMaterial>;
  positions: Float32Array;
  attribute: BufferAttribute;
} | undefined {
  if (beads.length === 0) {
    return undefined;
  }
  const positions = new Float32Array(beads.length * 3);
  positions.fill(Number.NaN);
  const colors = new Float32Array(beads.length * 3);
  beads.forEach((bead, i) => {
    const color = flowColors[bead.flowIndex] ?? new Color(0xffffff);
    colors[i * 3] = color.r;
    colors[i * 3 + 1] = color.g;
    colors[i * 3 + 2] = color.b;
  });

  const geometry = new BufferGeometry();
  const attribute = new BufferAttribute(positions, 3);
  attribute.setUsage(35048 /* DynamicDrawUsage */);
  geometry.setAttribute('position', attribute);
  geometry.setAttribute('color', new BufferAttribute(colors, 3));

  const material = new PointsMaterial({
    size: 2.6,
    sizeAttenuation: true,
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    // Additive reads as a travelling light on a dark ground and as nothing at
    // all on a light one, so the ground decides (webview/three/src/palette.ts).
    blending: blendModeFor(palette.ground) === 'additive' ? AdditiveBlending : NormalBlending,
    ...(dot === undefined ? {} : { map: dot, alphaTest: 0.01 }),
  });

  const points = new Points(geometry, material);
  points.frustumCulled = false;
  return { points, positions, attribute };
}
