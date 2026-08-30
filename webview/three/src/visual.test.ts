/**
 * The arithmetic behind the picture (boards/project-backlog/30).
 *
 * The saturation tests are honesty tests, not taste tests. `weight` counts
 * static call sites; if beads got faster and denser without limit, a viewer
 * would read the animation as throughput, which is precisely the claim
 * decision 16 forbids the view from making.
 */

import { describe, expect, it } from 'vitest';

import {
  MAX_BEADS,
  MIN_BEADS,
  beadCountFor,
  beadOpacity,
  beadPhases,
  beadSpeedFor,
  cameraDistanceFor,
  countsTextFor,
  curveControlPoint,
  curveLift,
  labelHeightFor,
  labelTextFor,
  totalCallSites,
} from './visual';

describe('bead density and speed', () => {
  it('rises with weight but saturates well before it could read as throughput', () => {
    expect(beadCountFor(1)).toBe(MIN_BEADS);
    expect(beadCountFor(3)).toBeGreaterThan(beadCountFor(1));
    expect(beadCountFor(40)).toBe(MAX_BEADS);
    // The difference between 15 and 4000 call sites is not something this
    // picture claims to convey, and it does not pretend to.
    expect(beadCountFor(4000)).toBe(beadCountFor(40));
  });

  it('never runs faster than about twice its slowest', () => {
    expect(beadSpeedFor(4000) / beadSpeedFor(1)).toBeLessThan(2);
    expect(beadSpeedFor(1)).toBeGreaterThan(0);
  });

  it('treats a zero or negative weight as the lightest edge, not as an error', () => {
    expect(beadCountFor(0)).toBe(MIN_BEADS);
    expect(beadCountFor(-3)).toBe(MIN_BEADS);
    expect(Number.isFinite(beadSpeedFor(0))).toBe(true);
  });

  it('is monotone in weight', () => {
    for (let weight = 1; weight < 60; weight += 1) {
      expect(beadCountFor(weight + 1)).toBeGreaterThanOrEqual(beadCountFor(weight));
      expect(beadSpeedFor(weight + 1)).toBeGreaterThanOrEqual(beadSpeedFor(weight));
    }
  });
});

describe('beadPhases', () => {
  it('spreads beads evenly so the stream reads as continuous', () => {
    expect(beadPhases(4)).toEqual([0, 0.25, 0.5, 0.75]);
    expect(beadPhases(1)).toEqual([0]);
    expect(beadPhases(0)).toEqual([]);
  });
});

describe('beadOpacity', () => {
  it('breathes without ever going out', () => {
    for (let t = 0; t < 20; t += 0.13) {
      const value = beadOpacity(t);
      expect(value).toBeGreaterThanOrEqual(0.45);
      expect(value).toBeLessThanOrEqual(0.95);
    }
  });

  it('actually varies', () => {
    expect(beadOpacity(0)).not.toBeCloseTo(beadOpacity(0.7));
  });
});

describe('curves', () => {
  it('bows further for a longer edge, up to a cap', () => {
    expect(curveLift(10)).toBeGreaterThan(curveLift(2));
    expect(curveLift(1000)).toBe(curveLift(500));
  });

  it('bows A→B and B→A to opposite sides so a mutual call is two readable arcs', () => {
    const a = { x: -20, y: 0, z: 0 };
    const b = { x: 20, y: 0, z: 0 };
    const forward = curveControlPoint(a, b);
    const backward = curveControlPoint(b, a);
    expect(forward).not.toEqual(backward);
    const distance = Math.hypot(
      forward.x - backward.x,
      forward.y - backward.y,
      forward.z - backward.z,
    );
    expect(distance).toBeGreaterThan(1);
  });

  it('lifts the control point away from the midpoint, so the arc is not the line', () => {
    const control = curveControlPoint({ x: -20, y: 5, z: 0 }, { x: 20, y: 5, z: 0 });
    expect(Math.hypot(control.x - 0, control.y - 5, control.z - 0)).toBeGreaterThan(1);
  });

  it('survives two spheres at the same point', () => {
    const control = curveControlPoint({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 });
    for (const value of [control.x, control.y, control.z]) {
      expect(Number.isFinite(value)).toBe(true);
    }
  });
});

describe('labelTextFor', () => {
  it('badges a ghost the way the canvas does', () => {
    expect(labelTextFor({ name: 'Record', isGhost: true })).toBe('Record «external»');
    expect(labelTextFor({ name: 'Book', isGhost: false })).toBe('Book');
  });

  it('truncates rather than wrapping', () => {
    const long = labelTextFor({ name: 'A'.repeat(60), isGhost: false });
    expect(long.length).toBeLessThanOrEqual(26);
    expect(long.endsWith('…')).toBe(true);
  });
});

describe('countsTextFor', () => {
  it('quotes the call-site total, not an invocation count', () => {
    expect(countsTextFor({ spheres: 4, links: 3, flows: 2, callSites: 7 })).toBe(
      '4 types, 3 relationships, 2 call edges over 7 call sites',
    );
  });

  it('singularises', () => {
    expect(countsTextFor({ spheres: 1, links: 1, flows: 1, callSites: 1 })).toBe(
      '1 type, 1 relationship, 1 call edge over 1 call site',
    );
  });

  it('says plainly when there are none', () => {
    expect(countsTextFor({ spheres: 3, links: 0, flows: 0, callSites: 0 })).toBe(
      '3 types, 0 relationships, no call edges',
    );
  });
});

describe('totalCallSites', () => {
  it('sums the weights', () => {
    expect(
      totalCallSites([
        { id: 'a', from: 'x', to: 'y', weight: 3 },
        { id: 'b', from: 'y', to: 'z', weight: 4 },
      ]),
    ).toBe(7);
    expect(totalCallSites([])).toBe(0);
  });
});

describe('cameraDistanceFor', () => {
  it('is a constant plus an allowance, because the builder already rescaled', () => {
    const small = cameraDistanceFor([{ radius: 1.1 } as never]);
    const large = cameraDistanceFor([{ radius: 3.6 } as never]);
    expect(large).toBeGreaterThan(small);
    expect(large - small).toBeLessThan(20);
    expect(cameraDistanceFor([])).toBeGreaterThan(100);
  });
});

describe('labelHeightFor', () => {
  it('clears the sphere it labels', () => {
    for (const radius of [0.7, 1.1, 2.5, 3.6]) {
      expect(labelHeightFor(radius, 0)).toBeGreaterThan(radius);
    }
  });

  it('staggers adjacent spheres onto three heights so labels do not overprint', () => {
    const heights = [0, 1, 2, 3].map((index) => labelHeightFor(1.5, index));
    expect(new Set(heights).size).toBe(3);
    expect(heights[0]).toBe(heights[3]);
    expect(heights[1]).not.toBe(heights[0]);
  });

  it('is a pure function of radius and index — as reproducible as the layout', () => {
    expect(labelHeightFor(2, 7)).toBe(labelHeightFor(2, 7));
  });
});
