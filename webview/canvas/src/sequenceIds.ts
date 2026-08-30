/**
 * The three id schemes the sequence view depends on.
 *
 * Small, but they are a *contract* between three parties that never meet: the
 * layout produces the ids, `LifelineNode.svelte` renders a `<Handle>` for each,
 * and svelte-flow matches an edge's `sourceHandle`/`targetHandle` against them
 * by string equality. A mismatch does not throw — the edge simply attaches to
 * the node's centre and the diagram quietly stops being a sequence diagram.
 *
 * Their own module so both the layout and the projection can reach them without
 * either importing the other.
 */

import type { Call } from '../../../src/ir';

/**
 * A message's element id.
 *
 * The row is part of it on purpose: `from|to` is *not* unique — the same pair
 * called twice is two messages, which is the invariant decision 08 exists to
 * protect — and svelte-flow keys its edge array by id.
 */
export function messageId(call: Pick<Call, 'from' | 'to'>, row: number): string {
  return `m${row}|${call.from}|${call.to}`;
}

/** The handle a message leaves its caller's stem by. */
export function sourceAnchorId(row: number): string {
  return `s-${row}`;
}

/** The handle a message lands on its callee's stem by. */
export function targetAnchorId(row: number): string {
  return `t-${row}`;
}
