/**
 * How a relationship is drawn: its label, its arrowhead, its dash pattern, and
 * which pair of handles it leaves and enters by.
 *
 * All four are functions of the relationship *kind* and nothing else, which is
 * why they sit together and apart from everything about nodes. `./exportSvg.ts`
 * reads the same tables, so an edge in an exported picture is the same edge.
 */

import type { RelationshipKind } from '../../../src/ir';
import type { XY } from './nodeGeometry';

/**
 * Relationship kind → the word shown when an edge is hovered or selected.
 *
 * Deliberately *not* painted permanently. A class diagram of thirty types has
 * eighty edges; eighty always-on labels is a wall of text over the picture, and
 * UML already encodes the kind in the arrowhead. The label is the fallback for
 * "which arrowhead was that again", so it is on demand.
 */
export const EDGE_LABELS: Record<RelationshipKind, string> = {
  inheritance: 'extends',
  implementation: 'implements',
  association: 'uses',
  dependency: 'depends on',
};

/**
 * The SVG marker id each relationship kind points at (defined in
 * `components/UmlMarkers.svelte`).
 *
 * A bare id, *not* `url(#id)`, and that distinction is load-bearing: the
 * `markerEnd` field on a svelte-flow `Edge` is wrapped for you —
 * `url('#${markerEnd}')` in EdgeWrapper.svelte:69-71 — even though the
 * `BaseEdgeProps` doc comment (the one you find first) documents the wrapped
 * form. Passing `url(#uml-triangle)` here produces the syntactically valid but
 * meaningless `url('#url(#uml-triangle)')`, and the arrowhead silently never
 * renders. Asserted in graph.test.ts and again in the headless check.
 */
export const EDGE_MARKERS: Record<RelationshipKind, string> = {
  inheritance: 'uml-triangle',
  implementation: 'uml-triangle',
  association: 'uml-open-arrow',
  dependency: 'uml-open-arrow',
};

/** Implementation and dependency are the dashed pair, per UML. */
export const DASHED_KINDS: readonly RelationshipKind[] = ['implementation', 'dependency'];

export function edgeStyle(kind: RelationshipKind): string {
  return DASHED_KINDS.includes(kind) ? 'stroke-dasharray: 6 4;' : '';
}

/**
 * Which pair of handles an edge should use, from the laid-out boxes.
 *
 * elk lays the graph out bottom-to-top (`elk.direction: UP`) so supertypes sit
 * above subtypes, which is the UML reading order. Most edges are therefore
 * vertical; the ones elk could not make vertical (same layer, or a back edge)
 * look far better going out of the sides than looping around the box.
 */
export function chooseHandles(
  source: { position: XY; width: number; height: number },
  target: { position: XY; width: number; height: number },
): { sourceHandle: string; targetHandle: string } {
  const sourceCenter = source.position.y + source.height / 2;
  const targetCenter = target.position.y + target.height / 2;
  const dy = targetCenter - sourceCenter;

  if (Math.abs(dy) < Math.max(source.height, target.height) / 2) {
    return source.position.x <= target.position.x
      ? { sourceHandle: 's-right', targetHandle: 't-left' }
      : { sourceHandle: 's-left', targetHandle: 't-right' };
  }
  return dy < 0
    ? { sourceHandle: 's-top', targetHandle: 't-bottom' }
    : { sourceHandle: 's-bottom', targetHandle: 't-top' };
}
