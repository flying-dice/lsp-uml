/**
 * The arithmetic behind the picture — pure, and therefore unit-tested
 * (webview/three/src/visual.test.ts) rather than eyeballed.
 *
 * Everything here that touches {@link SceneFlow.weight} is **saturating**, and
 * that is a correctness property, not a taste one. `weight` is a count of static
 * call sites (decisions/16-3d-system-view.md); if bead count or speed rose
 * linearly with it, an edge with forty call sites would visibly *race* next to
 * one with two, and a viewer would read that as throughput. A logarithmic,
 * clamped mapping says "more places call across here" and refuses to say how
 * much more.
 */

import type { SceneFlow, SceneSphere, Vec3 } from '../../../src/ir';

/** Beads on the lightest edge. The reference view's resting density. */
export const MIN_BEADS = 2;
/** Beads on the heaviest. Past this the edge reads as a solid line, not a flow. */
export const MAX_BEADS = 7;

/**
 * Where an edge sits between "one call site" and "saturated", 0..1.
 *
 * `log2(weight) / 4` reaches 1 at sixteen call sites, so every edge from
 * "more than a handful" upwards looks alike — which is the honest answer, since
 * the difference between 16 and 400 call sites is not something this picture is
 * claiming to convey. A weight of 1 is exactly 0, so the lightest edge really
 * does get the resting density rather than something a shade above it.
 */
function saturation(weight: number): number {
  return Math.min(1, Math.max(0, Math.log2(Math.max(1, weight)) / 4));
}

/** How many beads travel an edge. See {@link saturation}. */
export function beadCountFor(weight: number): number {
  return Math.round(MIN_BEADS + (MAX_BEADS - MIN_BEADS) * saturation(weight));
}

/** Fraction of the curve a bead covers per second. Constant-ish by design. */
export function beadSpeedFor(weight: number): number {
  return 0.06 + 0.05 * saturation(weight);
}

/**
 * Phase offsets for one edge's beads, evenly spaced so the stream reads as
 * continuous rather than as a clump going round and round.
 */
export function beadPhases(count: number): number[] {
  const phases: number[] = [];
  for (let i = 0; i < count; i += 1) {
    phases.push(count === 0 ? 0 : i / count);
  }
  return phases;
}

/**
 * The gentle breathing that stops a static screenshot looking like a dotted
 * line. Same shape as the reference view's: never fully off, never flat.
 */
export function beadOpacity(elapsed: number): number {
  return 0.7 + 0.25 * Math.sin(elapsed * 2.2);
}

/**
 * How far a flow curve bows away from the world origin.
 *
 * Two edges between the same pair in opposite directions would otherwise be one
 * line with beads running both ways along it, which is unreadable. Bowing
 * outward — away from the centre of the scene rather than in a fixed axis —
 * separates them and keeps the arc from cutting through the middle of the
 * starfield.
 */
export function curveLift(distance: number): number {
  return Math.min(9, 1.4 + distance * 0.12);
}

/**
 * The control point of a flow edge's quadratic curve: the midpoint, pushed
 * outward from the origin, and nudged perpendicular so A→B and B→A bow apart
 * rather than overlapping.
 */
export function curveControlPoint(from: Vec3, to: Vec3): Vec3 {
  const mx = (from.x + to.x) / 2;
  const my = (from.y + to.y) / 2;
  const mz = (from.z + to.z) / 2;
  const distance = Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z);
  const lift = curveLift(distance);

  // Outward from the origin, unless the midpoint *is* the origin, in which case
  // any fixed axis will do and +Y is as good as another.
  const radial = Math.hypot(mx, my, mz);
  const ox = radial > 0.001 ? mx / radial : 0;
  const oy = radial > 0.001 ? my / radial : 1;
  const oz = radial > 0.001 ? mz / radial : 0;

  // A small consistent swirl about the edge direction, so the two directions of
  // a mutual call bow to opposite sides. The sign comes from the cross product,
  // which flips when the endpoints swap — which is exactly the property needed.
  const dx = (to.x - from.x) / (distance || 1);
  const dy = (to.y - from.y) / (distance || 1);
  const dz = (to.z - from.z) / (distance || 1);
  const sx = dy * oz - dz * oy;
  const sy = dz * ox - dx * oz;
  const sz = dx * oy - dy * ox;
  const swirl = lift * 0.35;

  return {
    x: mx + ox * lift + sx * swirl,
    y: my + oy * lift + sy * swirl,
    z: mz + oz * lift + sz * swirl,
  };
}

/**
 * The label a sphere carries. Names are truncated rather than wrapped: a
 * billboarded sprite is read at a glance, and a two-line label at 40° of pitch
 * is worse than an ellipsis.
 */
export function labelTextFor(sphere: Pick<SceneSphere, 'name' | 'isGhost'>): string {
  const name = sphere.name.length > 26 ? `${sphere.name.slice(0, 25)}…` : sphere.name;
  return sphere.isGhost ? `${name} «external»` : name;
}

/**
 * How far above a sphere's centre its label floats.
 *
 * The `index % 3` term is a **deterministic stagger**, and it earns its place:
 * two types joined by one relationship sit at the solver's rest length, which
 * after the builder's rescale can be closer in screen space than two labels are
 * wide — and two labels at the same height simply overprint each other. Three
 * alternating heights break that up without moving anything the layout decided,
 * and being a function of the index alone it is as reproducible as the layout
 * itself.
 */
export function labelHeightFor(radius: number, index: number): number {
  return radius + 1.9 + (index % 3) * 1.7;
}

/** The one-line count under the legend heading. */
export function countsTextFor(counts: {
  spheres: number;
  links: number;
  flows: number;
  callSites: number;
}): string {
  const flows =
    counts.flows === 0
      ? 'no call edges'
      : `${counts.flows} call edge${counts.flows === 1 ? '' : 's'} over ${counts.callSites} call site${counts.callSites === 1 ? '' : 's'}`;
  return (
    `${counts.spheres} type${counts.spheres === 1 ? '' : 's'}, ` +
    `${counts.links} relationship${counts.links === 1 ? '' : 's'}, ${flows}`
  );
}

/** Total static call sites across every flow — the number the legend quotes. */
export function totalCallSites(flows: readonly SceneFlow[]): number {
  return flows.reduce((sum, flow) => sum + flow.weight, 0);
}

/**
 * Where to put the camera so a scene of any size fills the frame.
 *
 * The scene model is already rescaled into a fixed bounded sphere by the
 * builder (`src/ir/scene3d.ts`, `rescale`), so this is a constant plus a small
 * allowance for the largest sphere's radius — no measuring, no `fitView` pass.
 */
export function cameraDistanceFor(spheres: readonly SceneSphere[]): number {
  const largest = spheres.reduce((most, sphere) => Math.max(most, sphere.radius), 0);
  return 118 + largest * 4;
}
