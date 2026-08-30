/**
 * Painting the DOM chrome `src/three/html.ts` wrote into the document.
 *
 * The host writes the legend and the controls hint as static markup so they are
 * on screen from the first paint — before WebGL has initialised, and even if it
 * never does (decisions/16-3d-system-view.md). This module fills in the parts
 * that are only knowable at run time: the palette's swatch colours, the scene's
 * counts, the caveats the harvest attached to it, and the static-call
 * disclosure.
 *
 * It is all `document.getElementById` and `textContent`, which is exactly why
 * it does not belong in the middle of ./main.ts's renderer setup — and why
 * every lookup here tolerates a missing element rather than asserting: the
 * chrome is the host's markup, not this bundle's, and a view with no legend
 * should still draw.
 */

import type { Scene3dModel } from '../../../src/ir';
import type { ThreePalette } from './palette';
import { countsTextFor, totalCallSites } from './visual';

/** `0xrrggbb` → the `#rrggbb` a style attribute wants. */
function hex(value: number): string {
  return `#${value.toString(16).padStart(6, '0')}`;
}

function element(id: string): HTMLElement | null {
  return document.getElementById(id);
}

/**
 * Paint the legend's swatches from the live palette.
 *
 * From the palette rather than from CSS on purpose: the swatches and the
 * spheres are then painted from one source, so a swatch cannot keep claiming
 * "class is orange" after someone changed `palette.entity.class`.
 */
export function paintLegend(palette: ThreePalette): void {
  const swatches: readonly (readonly [string, number])[] = [
    ['swatch-class', palette.entity.class],
    ['swatch-struct', palette.entity.struct],
    ['swatch-interface', palette.entity.interface],
    ['swatch-trait', palette.entity.trait],
    ['swatch-enum', palette.entity.enum],
    ['swatch-unknown', palette.entity.unknown],
    ['swatch-ghost', palette.ghost],
  ];
  for (const [id, color] of swatches) {
    const swatch = element(id);
    if (swatch !== null) {
      swatch.style.background = hex(color);
    }
  }

  const ghost = element('swatch-ghost');
  if (ghost !== null) {
    // Ghosts render wireframe, so their swatch is an outline, not a disc.
    ghost.style.background = 'transparent';
    ghost.style.border = `1px dashed ${hex(palette.ghost)}`;
  }

  const flow = element('swatch-flow');
  if (flow !== null) {
    flow.style.background =
      palette.ground === 'dark'
        ? 'linear-gradient(90deg, #3dc9b0, #8b9df0)'
        : 'linear-gradient(90deg, #1f9c86, #5a6ecd)';
  }
}

/** "N types · N relationships · …" — the one-line scene summary in the legend. */
export function paintCounts(model: Scene3dModel): void {
  const counts = element('counts');
  if (counts === null) {
    return;
  }
  counts.textContent = countsTextFor({
    spheres: model.spheres.length,
    links: model.links.length,
    flows: model.flows.length,
    callSites: totalCallSites(model.flows),
  });
}

/**
 * "What the pulses are not" — the standing static-call disclosure.
 *
 * Painted **from `model.meta.staticCallDisclosure`**, never from the
 * `STATIC_CALL_DISCLOSURE` constant, and that is the entire point
 * (boards/project-backlog/31, KISS 0.5). Decision 16 puts the sentence on the
 * scene so that "a webview physically cannot render a scene without having been
 * handed the disclosure that goes with it", and
 * `src/threeBridge/protocol.ts:146-160` rejects any scene whose field is missing
 * or empty. While the host shell interpolated the constant into the document,
 * that mechanism was decorative: the caveat showed up regardless of what the
 * scene said. Reading the field is what makes the guard load-bearing.
 *
 * `textContent`, like the notes below, and for the same reason — this is data
 * off the bridge.
 */
export function paintDisclosure(model: Scene3dModel): void {
  const text = element('disclosure-text');
  if (text !== null) {
    text.textContent = model.meta.staticCallDisclosure;
  }
}

/**
 * The caveats panel — "What this picture cannot show".
 *
 * Hidden when the harvest attached no notes, rather than showing an empty box:
 * a panel that says nothing still costs the reader a glance. Built with DOM
 * nodes and `textContent`, never `innerHTML` — the notes are harvest output,
 * and the 3D view's CSP is the strictest of the three webviews precisely so
 * that nothing here has to be trusted.
 */
export function paintNotes(model: Scene3dModel): void {
  const status = element('status');
  if (status === null) {
    return;
  }
  const notes = model.meta.notes;
  if (notes.length === 0) {
    status.hidden = true;
    status.replaceChildren();
    return;
  }
  status.hidden = false;
  const heading = document.createElement('h2');
  heading.textContent = `What this picture cannot show (${notes.length})`;
  const list = document.createElement('ul');
  for (const note of notes) {
    const item = document.createElement('li');
    item.textContent = note;
    list.appendChild(item);
  }
  status.replaceChildren(heading, list);
}

/** Reveal the "this window has no WebGL" line the host already wrote. */
export function showWebglFailure(): void {
  const failure = element('failure');
  if (failure !== null) {
    failure.style.display = 'block';
  }
}
