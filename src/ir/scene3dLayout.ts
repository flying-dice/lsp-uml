/**
 * The 3D scene's layout solver — a seeded spring-electrical simulation in a
 * bounded sphere.
 *
 * Split out of `./scene3d.ts` (boards/project-backlog/31, COUPLING 0.5 / SRP
 * 0.55): projecting a `UmlModel` into spheres, links and flows is one job, and
 * deciding where those spheres sit in space is another. The projector reads the
 * IR; the solver has never heard of it — it takes ids, edges and weights, and
 * returns coordinates.
 *
 * Pure and deterministic end to end. No `Math.random`, no `Date`, no iteration
 * over an object's keys: the seed is a hash of the ids in collection order,
 * initial positions come from that seed, and every loop below is a fixed-length
 * scan in array order. `buildScene3dModel(m)` twice therefore yields
 * byte-identical coordinates, which is the card's hard requirement
 * (decisions/16-3d-system-view.md) and what `scene3d.test.ts` asserts.
 *
 * The type-only imports from `./scene3d` are erased at compile time, so the two
 * modules do not form a runtime cycle.
 */

import type { EntityId } from './model';
import type { SceneFlow, SceneLink, SceneSphere, Vec3 } from './scene3d';

export const ORIGIN: Vec3 = { x: 0, y: 0, z: 0 };

/** Fixed, because a converged-enough picture that is always the same beats a better one that is not. */
const ITERATIONS = 300;
const REPULSION = 430;
const SPRING = 0.035;
const REST_LENGTH = 17;
const CENTRING = 0.012;
const INITIAL_STEP = 3.2;
/** World radius the finished layout is rescaled into, so camera framing is model-independent. */
const BOUND = 46;

interface Body {
  x: number;
  y: number;
  z: number;
}

interface Spring {
  readonly a: number;
  readonly b: number;
  readonly strength: number;
}

/**
 * Four decimals: enough for a 46-unit world, and it keeps the JSON small.
 *
 * Shared with the projector's radius maths so a scene's every number is
 * quantised the same way.
 */
export function round(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

/**
 * Run the solver and stamp the result onto the spheres.
 *
 * Deterministic end to end — see the module header.
 */
export function layoutSpheres(
  spheres: readonly SceneSphere[],
  links: readonly SceneLink[],
  flows: readonly SceneFlow[],
): SceneSphere[] {
  const count = spheres.length;
  if (count === 0) {
    return [];
  }
  if (count === 1) {
    return [{ ...(spheres[0] as SceneSphere), position: ORIGIN }];
  }

  const indexOf = new Map<EntityId, number>();
  spheres.forEach((sphere, index) => indexOf.set(sphere.id, index));

  const random = mulberry32(hashIds(spheres.map((sphere) => sphere.id)));
  const bodies: Body[] = [];
  for (let i = 0; i < count; i += 1) {
    // A Fibonacci-ish spherical shell rather than a cube: starting inside a ball
    // of roughly the final size means the solver spends its iterations
    // separating neighbours instead of inflating the whole cloud.
    const u = random() * 2 - 1;
    const theta = random() * Math.PI * 2;
    const r = BOUND * 0.6 * Math.cbrt(0.15 + 0.85 * random());
    const planar = Math.sqrt(Math.max(0, 1 - u * u));
    bodies.push({ x: r * planar * Math.cos(theta), y: r * planar * Math.sin(theta), z: r * u });
  }

  const springs: Spring[] = [];
  for (const link of links) {
    const a = indexOf.get(link.from);
    const b = indexOf.get(link.to);
    if (a !== undefined && b !== undefined && a !== b) {
      springs.push({ a, b, strength: 1 });
    }
  }
  for (const flow of flows) {
    const a = indexOf.get(flow.from);
    const b = indexOf.get(flow.to);
    if (a !== undefined && b !== undefined && a !== b) {
      // Heavier collaborators sit closer, saturating so one hot pair cannot
      // collapse the rest of the picture onto itself.
      springs.push({ a, b, strength: 0.6 + 0.5 * Math.min(1, Math.log2(flow.weight + 1) / 4) });
    }
  }

  const fx = new Float64Array(count);
  const fy = new Float64Array(count);
  const fz = new Float64Array(count);

  for (let iteration = 0; iteration < ITERATIONS; iteration += 1) {
    fx.fill(0);
    fy.fill(0);
    fz.fill(0);

    // Repulsion: every pair. O(n²), and see MAX_ENTITIES for why that is fine.
    for (let i = 0; i < count; i += 1) {
      const a = bodies[i] as Body;
      for (let j = i + 1; j < count; j += 1) {
        const b = bodies[j] as Body;
        let dx = a.x - b.x;
        let dy = a.y - b.y;
        let dz = a.z - b.z;
        let d2 = dx * dx + dy * dy + dz * dz;
        if (d2 < 0.01) {
          // Coincident bodies have no direction to separate along; nudge them
          // apart along a fixed, index-derived axis so the result stays
          // reproducible rather than depending on floating-point noise.
          dx = 0.1 * (((i + j) % 3) - 1);
          dy = 0.1 * (((i + j) % 5) - 2);
          dz = 0.1 * (((i + j) % 7) - 3);
          d2 = Math.max(0.01, dx * dx + dy * dy + dz * dz);
        }
        const d = Math.sqrt(d2);
        const force = REPULSION / d2;
        const ux = (dx / d) * force;
        const uy = (dy / d) * force;
        const uz = (dz / d) * force;
        fx[i] = (fx[i] as number) + ux;
        fy[i] = (fy[i] as number) + uy;
        fz[i] = (fz[i] as number) + uz;
        fx[j] = (fx[j] as number) - ux;
        fy[j] = (fy[j] as number) - uy;
        fz[j] = (fz[j] as number) - uz;
      }
    }

    // Attraction along every drawn edge.
    for (const spring of springs) {
      const a = bodies[spring.a] as Body;
      const b = bodies[spring.b] as Body;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dz = b.z - a.z;
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 0.0001;
      const force = SPRING * spring.strength * (d - REST_LENGTH);
      const ux = (dx / d) * force;
      const uy = (dy / d) * force;
      const uz = (dz / d) * force;
      fx[spring.a] = (fx[spring.a] as number) + ux;
      fy[spring.a] = (fy[spring.a] as number) + uy;
      fz[spring.a] = (fz[spring.a] as number) + uz;
      fx[spring.b] = (fx[spring.b] as number) - ux;
      fy[spring.b] = (fy[spring.b] as number) - uy;
      fz[spring.b] = (fz[spring.b] as number) - uz;
    }

    // A weak pull to the origin keeps disconnected components — which repulsion
    // alone would fling to infinity — inside the same picture.
    for (let i = 0; i < count; i += 1) {
      const body = bodies[i] as Body;
      fx[i] = (fx[i] as number) - CENTRING * body.x;
      fy[i] = (fy[i] as number) - CENTRING * body.y;
      fz[i] = (fz[i] as number) - CENTRING * body.z;
    }

    const step = INITIAL_STEP * (1 - iteration / ITERATIONS);
    for (let i = 0; i < count; i += 1) {
      const body = bodies[i] as Body;
      const dx = fx[i] as number;
      const dy = fy[i] as number;
      const dz = fz[i] as number;
      const magnitude = Math.sqrt(dx * dx + dy * dy + dz * dz);
      const scale = magnitude > step ? step / magnitude : 1;
      body.x += dx * scale;
      body.y += dy * scale;
      body.z += dz * scale;
    }
  }

  return rescale(spheres, bodies);
}

/**
 * Centre on the centroid and scale the widest extent to {@link BOUND}, so the
 * webview's camera can frame any scene with one fixed distance. A single scene
 * of two nodes and one of a hundred both arrive filling the same ball.
 */
function rescale(spheres: readonly SceneSphere[], bodies: readonly Body[]): SceneSphere[] {
  let cx = 0;
  let cy = 0;
  let cz = 0;
  for (const body of bodies) {
    cx += body.x;
    cy += body.y;
    cz += body.z;
  }
  cx /= bodies.length;
  cy /= bodies.length;
  cz /= bodies.length;

  let extent = 0;
  for (const body of bodies) {
    extent = Math.max(
      extent,
      Math.hypot(body.x - cx, body.y - cy, body.z - cz),
    );
  }
  const scale = extent > 0.001 ? BOUND / extent : 1;

  return spheres.map((sphere, index) => {
    const body = bodies[index] as Body;
    return {
      ...sphere,
      position: {
        x: round((body.x - cx) * scale),
        y: round((body.y - cy) * scale),
        z: round((body.z - cz) * scale),
      },
    };
  });
}

/** FNV-1a over the ids, in collection order. Same model in, same seed out. */
function hashIds(ids: readonly string[]): number {
  let hash = 0x811c9dc5;
  for (const id of ids) {
    for (let i = 0; i < id.length; i += 1) {
      hash ^= id.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193);
    }
    hash ^= 0x2f;
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/**
 * mulberry32 — 32-bit, seedable, and a handful of arithmetic ops. Chosen over
 * `Math.random` for the reason the whole module exists: the same model must
 * produce the same picture (decisions/16).
 */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}
