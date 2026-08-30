/**
 * Colour for the 3D system view — pure functions only, so every rule below is
 * unit-tested without a GPU (webview/three/src/palette.test.ts).
 *
 * Two sources of truth, in order:
 *
 * 1. **The live VS Code theme.** `parseCssColor` reads whatever
 *    `--vscode-editor-background` resolved to and {@link luminance} decides from
 *    it whether we are painting on a dark or a light ground. That decision is
 *    not cosmetic: additive blending, which is what makes a particle look like
 *    a moving light, disappears completely on white. The view therefore switches
 *    to normal blending on a light background rather than rendering invisible
 *    pulses (see `blendModeFor`).
 * 2. **A fixed hue set** for the things VS Code has no variable for — entity
 *    kinds, relationship kinds, and the per-flow categorical palette.
 *
 * The hue family is borrowed from the product owner's earlier force-graph view
 * (flying-dice/pseudoscript, `web-ide/src/lib/components/ForceGraph.svelte`):
 * warm red-orange, teal, amber and periwinkle, which stay distinguishable on
 * both grounds and do not read as a semantic traffic-light.
 */

import type { EntityKind, RelationshipKind } from '../../../src/ir';
import type { ThreeThemeKind } from '../../../src/threeBridge/protocol';

export type ThemeGround = 'dark' | 'light';

/** sRGB in 0..255, as parsed from a CSS colour. */
export interface Rgb {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

export interface ThreePalette {
  readonly ground: ThemeGround;
  readonly background: number;
  readonly fog: number;
  /** Grid floor lines — the depth anchor. Deliberately very low contrast. */
  readonly grid: number;
  readonly gridMajor: number;
  /** CSS colour for sprite label text, and the halo drawn behind it. */
  readonly label: string;
  readonly labelHalo: string;
  readonly entity: Readonly<Record<EntityKind, number>>;
  readonly ghost: number;
  readonly link: Readonly<Record<RelationshipKind, number>>;
}

/**
 * Sixteen categorical hues for flow edges, hashed per edge so two call flows
 * crossing the same region of space stay tellable apart. Same idea as the
 * reference view's `flow-color.ts`.
 */
export const FLOW_HUES: readonly number[] = [
  0xe8663d, 0x3dc9b0, 0xe8b13d, 0x8b9df0, 0xef7fa8, 0x6fce5a, 0xd98cf5, 0x4fb3f0,
  0xf0954f, 0x53d1d1, 0xc7d94f, 0x9d8bf0, 0xf05f7a, 0x4fd08a, 0xf0c94f, 0x6f8ff0,
];

const DARK: ThreePalette = {
  ground: 'dark',
  background: 0x15181d,
  fog: 0x15181d,
  grid: 0x2a303a,
  gridMajor: 0x39424f,
  label: '#e6e9ef',
  labelHalo: 'rgba(10, 12, 16, 0.82)',
  entity: {
    class: 0xe8663d,
    struct: 0x3dc9b0,
    interface: 0x8b9df0,
    trait: 0xa98bf0,
    enum: 0xe8b13d,
    unknown: 0x8a93a6,
  },
  ghost: 0x5b6373,
  link: {
    inheritance: 0xa8b2c4,
    implementation: 0x8b9df0,
    association: 0x6f7a8c,
    dependency: 0x9a8060,
  },
};

const LIGHT: ThreePalette = {
  ground: 'light',
  background: 0xf3f4f7,
  fog: 0xf3f4f7,
  grid: 0xd6dae2,
  gridMajor: 0xc0c6d2,
  label: '#1d2128',
  labelHalo: 'rgba(255, 255, 255, 0.85)',
  entity: {
    // Darkened a step: the dark set's hues are chosen for glow, and glow on
    // white is a pastel smudge.
    class: 0xc44a22,
    struct: 0x1f9c86,
    interface: 0x5a6ecd,
    trait: 0x7f5cc9,
    enum: 0xb8860b,
    unknown: 0x62697a,
  },
  ghost: 0x9aa1b0,
  link: {
    inheritance: 0x5a6270,
    implementation: 0x5a6ecd,
    association: 0x848c9c,
    dependency: 0xa07a45,
  },
};

/**
 * Pick a palette. `kind` is the host's theme message; `background` is what the
 * page actually resolved `--vscode-editor-background` to.
 *
 * The measured background wins when the two disagree, because it is the thing
 * the pulses will actually be drawn on top of — a custom theme registering as
 * `dark` while painting a near-white editor would otherwise get invisible
 * particles.
 */
export function paletteFor(
  kind: ThreeThemeKind | undefined,
  background: Rgb | undefined,
): ThreePalette {
  if (background !== undefined) {
    return luminance(background) > 0.5 ? LIGHT : DARK;
  }
  return kind === 'light' || kind === 'high-contrast-light' ? LIGHT : DARK;
}

/** Relative luminance, 0..1. The usual sRGB weights; good enough to pick a ground. */
export function luminance({ r, g, b }: Rgb): number {
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

/**
 * Parse the handful of CSS colour forms a VS Code theme variable actually
 * resolves to: `#rgb`, `#rrggbb`, `#rrggbbaa`, `rgb(...)` and `rgba(...)`.
 * Anything else — a named colour, `color-mix()`, an empty string — yields
 * `undefined` and the caller falls back to the theme message.
 */
export function parseCssColor(value: string | undefined): Rgb | undefined {
  if (value === undefined) {
    return undefined;
  }
  const text = value.trim().toLowerCase();
  if (text.startsWith('#')) {
    const hex = text.slice(1);
    if (hex.length === 3) {
      const [r, g, b] = [hex[0], hex[1], hex[2]];
      return {
        r: Number.parseInt(`${r}${r}`, 16),
        g: Number.parseInt(`${g}${g}`, 16),
        b: Number.parseInt(`${b}${b}`, 16),
      };
    }
    if (hex.length === 6 || hex.length === 8) {
      return {
        r: Number.parseInt(hex.slice(0, 2), 16),
        g: Number.parseInt(hex.slice(2, 4), 16),
        b: Number.parseInt(hex.slice(4, 6), 16),
      };
    }
    return undefined;
  }
  const match = /^rgba?\(([^)]+)\)$/.exec(text);
  if (match === null) {
    return undefined;
  }
  const parts = (match[1] ?? '').split(/[,/\s]+/).filter((part) => part.length > 0);
  const [r, g, b] = [Number(parts[0]), Number(parts[1]), Number(parts[2])];
  if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) {
    return undefined;
  }
  return { r, g, b };
}

/**
 * A stable hue per flow edge. FNV-1a over the edge id, so the same edge is the
 * same colour on every open — the layout is deterministic
 * (decisions/16-3d-system-view.md) and a colour that was not would undo that.
 */
export function flowColorFor(id: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < id.length; i += 1) {
    hash ^= id.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  // FNV-1a's *low* bits are its weakest, and taking `% 16` uses nothing else —
  // without this finaliser, edge ids that differ only in a suffix (which is
  // what `flow|<uri>#<A>|<uri>#<B>` ids mostly are) collapse onto half the
  // palette. A cheap avalanche step fixes it; the test asserts the spread.
  hash ^= hash >>> 16;
  hash = Math.imul(hash, 0x7feb352d);
  hash ^= hash >>> 15;
  hash = Math.imul(hash, 0x846ca68b);
  hash ^= hash >>> 16;

  const index = (hash >>> 0) % FLOW_HUES.length;
  return FLOW_HUES[index] as number;
}

/**
 * How much to dim an unselected sphere when something *is* selected.
 *
 * Applied to the instance **colour**, never to opacity: the spheres are one
 * `InstancedMesh` and turning transparency on would force a per-instance depth
 * sort every frame for a purely cosmetic effect. The factor is the reference
 * view's.
 */
export const DIM_FACTOR = 0.18;

/** Additive glow on a dark ground; plain alpha on a light one — see the header. */
export function blendModeFor(ground: ThemeGround): 'additive' | 'normal' {
  return ground === 'dark' ? 'additive' : 'normal';
}
