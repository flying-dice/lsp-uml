/**
 * Colour rules for the 3D view (boards/project-backlog/30).
 *
 * The load-bearing one is the blend mode. Additive blending is what makes a
 * bead look like a travelling light — and it is *invisible* on a white
 * background, because adding to white is still white. A view that picked its
 * blend mode from the theme *name* would render nothing on a custom light
 * theme registering as `dark`, so the measured background wins.
 */

import { describe, expect, it } from 'vitest';

import {
  DIM_FACTOR,
  FLOW_HUES,
  blendModeFor,
  flowColorFor,
  luminance,
  paletteFor,
  parseCssColor,
} from './palette';

describe('parseCssColor', () => {
  it('reads the forms a VS Code theme variable actually resolves to', () => {
    expect(parseCssColor('#1e1e1e')).toEqual({ r: 30, g: 30, b: 30 });
    expect(parseCssColor('#FFF')).toEqual({ r: 255, g: 255, b: 255 });
    expect(parseCssColor('#1e1e1eff')).toEqual({ r: 30, g: 30, b: 30 });
    expect(parseCssColor('rgb(255, 255, 255)')).toEqual({ r: 255, g: 255, b: 255 });
    expect(parseCssColor('rgba(20, 22, 26, 0.9)')).toEqual({ r: 20, g: 22, b: 26 });
    expect(parseCssColor('  #ABCDEF  ')).toEqual({ r: 171, g: 205, b: 239 });
  });

  it('gives up rather than guessing', () => {
    for (const value of [undefined, '', 'transparent', 'rebeccapurple', 'color-mix(in srgb, red, blue)']) {
      expect(parseCssColor(value)).toBeUndefined();
    }
  });
});

describe('paletteFor', () => {
  it('trusts the measured background over the theme name', () => {
    // A custom theme can call itself dark and paint a near-white editor.
    expect(paletteFor('dark', { r: 250, g: 250, b: 250 }).ground).toBe('light');
    expect(paletteFor('light', { r: 20, g: 22, b: 26 }).ground).toBe('dark');
  });

  it('falls back to the theme message when nothing could be measured', () => {
    expect(paletteFor('light', undefined).ground).toBe('light');
    expect(paletteFor('high-contrast-light', undefined).ground).toBe('light');
    expect(paletteFor('high-contrast', undefined).ground).toBe('dark');
    expect(paletteFor(undefined, undefined).ground).toBe('dark');
  });

  it('gives every entity kind a colour', () => {
    for (const ground of [paletteFor('dark', undefined), paletteFor('light', undefined)]) {
      for (const kind of ['class', 'interface', 'enum', 'struct', 'trait', 'unknown'] as const) {
        expect(ground.entity[kind]).toBeGreaterThan(0);
      }
      for (const kind of ['inheritance', 'implementation', 'association', 'dependency'] as const) {
        expect(ground.link[kind]).toBeGreaterThan(0);
      }
    }
  });

  it('gives the two grounds different entity colours', () => {
    // The dark hues are chosen to glow; on white they would be pastel smudges.
    expect(paletteFor('dark', undefined).entity.class).not.toBe(
      paletteFor('light', undefined).entity.class,
    );
  });
});

describe('blendModeFor', () => {
  it('is additive on dark and normal on light', () => {
    expect(blendModeFor('dark')).toBe('additive');
    expect(blendModeFor('light')).toBe('normal');
  });
});

describe('luminance', () => {
  it('puts black at 0, white at 1, and orders greys between', () => {
    expect(luminance({ r: 0, g: 0, b: 0 })).toBe(0);
    expect(luminance({ r: 255, g: 255, b: 255 })).toBeCloseTo(1);
    expect(luminance({ r: 30, g: 30, b: 30 })).toBeLessThan(0.5);
    expect(luminance({ r: 243, g: 244, b: 247 })).toBeGreaterThan(0.5);
  });
});

describe('flowColorFor', () => {
  it('is stable for an id — the layout is deterministic and colour must be too', () => {
    const id = 'flow|file:///a#A|file:///b#B';
    expect(flowColorFor(id)).toBe(flowColorFor(id));
  });

  it('always lands inside the categorical palette', () => {
    for (let i = 0; i < 200; i += 1) {
      expect(FLOW_HUES).toContain(flowColorFor(`flow|x${i}|y${i}`));
    }
  });

  it('spreads ids across most of the palette rather than clumping', () => {
    const used = new Set<number>();
    for (let i = 0; i < 200; i += 1) {
      used.add(flowColorFor(`flow|file:///pkg/a${i}.ts#A${i}|file:///pkg/b${i}.ts#B${i}`));
    }
    expect(used.size).toBeGreaterThanOrEqual(FLOW_HUES.length - 2);
  });
});

describe('DIM_FACTOR', () => {
  it('dims hard enough to read as "not this one", without going black', () => {
    expect(DIM_FACTOR).toBeGreaterThan(0);
    expect(DIM_FACTOR).toBeLessThan(0.3);
  });
});
