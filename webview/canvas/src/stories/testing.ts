/**
 * Query helpers shared by the play functions.
 *
 * The canvas has no accessible names worth querying by for most of what matters
 * — a member row is a `<button>` whose text is "- isbn : string" — so the DOM
 * hooks the components already carry (`.uml-member[data-member]`,
 * `[data-entity-id]`, `data-collapsed`) are what the tests address. Those hooks
 * are load-bearing for the headless render check too
 * (docs/11-canvas-architecture.md §Testing), so asserting through them keeps
 * one contract rather than inventing a second set of test ids.
 *
 * svelte-flow mounts a node only after it has measured the pane, so everything
 * here is `waitFor`-shaped: a query that runs the instant a story renders finds
 * nothing at all.
 */

import { waitFor } from 'storybook/test';

/** Narrow a `querySelector` result, with a message that names what was missing. */
export function must<T extends Element>(element: T | null, what: string): T {
  if (element === null) {
    throw new Error(`expected to find ${what} in the story`);
  }
  return element;
}

/** The rendered box for one entity or ghost id, once svelte-flow has drawn it. */
export function findNode(root: HTMLElement, entityId: string): Promise<HTMLElement> {
  return waitFor(() =>
    must(
      root.querySelector<HTMLElement>(`[data-entity-id="${cssEscape(entityId)}"]`),
      `the node for ${entityId}`,
    ),
  );
}

/** The single entity node in a one-entity story. */
export function findOnlyNode(root: HTMLElement): Promise<HTMLElement> {
  return waitFor(() =>
    must(root.querySelector<HTMLElement>('.uml-node'), 'an entity node'),
  );
}

export function header(node: HTMLElement): HTMLElement {
  return must(node.querySelector<HTMLElement>('.uml-header'), 'the node header');
}

export function toggle(node: HTMLElement): HTMLElement {
  return must(node.querySelector<HTMLElement>('button.uml-toggle'), 'the collapse toggle');
}

export function expander(node: HTMLElement): HTMLElement {
  return must(node.querySelector<HTMLElement>('button.uml-expand'), 'the expand affordance');
}

export function memberRow(node: HTMLElement, name: string): HTMLElement {
  return must(
    node.querySelector<HTMLElement>(`button.uml-member[data-member="${cssEscape(name)}"]`),
    `the member row for ${name}`,
  );
}

/**
 * Every caveat sentence the top bar is carrying.
 *
 * Only the *first* caveat is ever painted as text — the strip beside the badge
 * truncates, deliberately, because five sentences of apology across the top of
 * a diagram is worse than one plus a tooltip. The rest live in the badge's
 * `title`, so that is where an assertion about "does the bar mention X" has to
 * look; `canvasElement.textContent` would only ever see caveat number one.
 */
export function caveats(root: HTMLElement): readonly string[] {
  const badge = [...root.querySelectorAll<HTMLElement>('header span[title]')].find((each) =>
    /caveat/.test(each.textContent ?? ''),
  );
  return badge === undefined || badge.title === '' ? [] : badge.title.split('\n');
}

/** The `«external»` stub's name — a button, because clicking it opens the file. */
export function ghostName(node: HTMLElement): HTMLElement {
  return must(
    node.querySelector<HTMLElement>('button:not(.uml-expand)'),
    'the ghost stub’s name button',
  );
}

/** The interaction path of one edge — the element the hover handler sits on. */
export function edgeInteraction(root: HTMLElement, edgeId: string): Promise<HTMLElement> {
  return waitFor(() => {
    const path = must(
      root.querySelector<SVGPathElement>(`[data-id="${cssEscape(edgeId)}"] .svelte-flow__edge-interaction`),
      `the interaction path of edge ${edgeId}`,
    );
    return path as unknown as HTMLElement;
  });
}

/** The visible stroke of one edge, which carries the marker and the dashes. */
export function edgePath(root: HTMLElement, edgeId: string): Promise<SVGPathElement> {
  return waitFor(() =>
    must(
      root.querySelector<SVGPathElement>(`[data-id="${cssEscape(edgeId)}"] path.svelte-flow__edge-path`),
      `the stroke of edge ${edgeId}`,
    ),
  );
}

export function memberRows(node: HTMLElement): readonly HTMLElement[] {
  return [...node.querySelectorAll<HTMLElement>('button.uml-member')];
}

// ---------------------------------------------------------------------------
// The sequence view (card 28)
// ---------------------------------------------------------------------------

/**
 * One lifeline column, once svelte-flow has drawn it.
 *
 * Addressed through `data-lifeline-id`, the same kind of hook the class view's
 * `data-entity-id` is, so the sequence stories and the headless render check
 * assert through one contract rather than two.
 */
export function findLifeline(root: HTMLElement, lifelineId: string): Promise<HTMLElement> {
  return waitFor(() =>
    must(
      root.querySelector<HTMLElement>(`[data-lifeline-id="${cssEscape(lifelineId)}"]`),
      `the lifeline for ${lifelineId}`,
    ),
  );
}

export function lifelines(root: HTMLElement): readonly HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>('[data-lifeline-id]')];
}

/** The clickable body of one message, by its autonumber. */
export function messageByNumber(root: HTMLElement, number: number): Promise<HTMLElement> {
  return waitFor(() =>
    must(
      root.querySelector<HTMLElement>(`button.seq-message[data-message-number="${number}"]`),
      `message ${number}`,
    ),
  );
}

/** Every message label on screen, in DOM order. */
export function messageLabels(root: HTMLElement): readonly string[] {
  return [...root.querySelectorAll<HTMLElement>('button.seq-message')].map((each) =>
    (each.textContent ?? '').replace(/\s+/g, ' ').trim(),
  );
}

/** The `＋ expand` affordance on a truncated message. */
export function expandAffordances(root: HTMLElement): readonly HTMLButtonElement[] {
  return [...root.querySelectorAll<HTMLButtonElement>('button.seq-expand')];
}

export function activationBars(root: HTMLElement): readonly HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>('.seq-activation')];
}

/** The painted box of every message label, in viewport pixels. */
export function messageLabelBoxes(root: HTMLElement): readonly DOMRect[] {
  return [...root.querySelectorAll<HTMLElement>('.seq-message-label [data-message]')].map((each) =>
    each.getBoundingClientRect(),
  );
}

/**
 * Every (label, activation bar) pair that actually overlaps on screen.
 *
 * The assertion card 33 exists for. A label drawn under a bar is not visible in
 * `textContent` and not visible in a DOM query — the bar is opaque and the
 * label is simply behind it — so the only honest check is the rectangles, read
 * off the real layout after svelte-flow has drawn it.
 */
export function labelsOverlappingActivations(root: HTMLElement): readonly string[] {
  const bars = activationBars(root).map((bar) => bar.getBoundingClientRect());
  const clashes: string[] = [];
  for (const label of root.querySelectorAll<HTMLElement>('.seq-message-label [data-message]')) {
    const box = label.getBoundingClientRect();
    const hit = bars.some(
      (bar) => bar.left < box.right && bar.right > box.left && bar.top < box.bottom && bar.bottom > box.top,
    );
    if (hit) {
      clashes.push((label.textContent ?? '').replace(/\s+/g, ' ').trim());
    }
  }
  return clashes;
}

/**
 * `CSS.escape` is available in every browser Storybook runs in, but not in the
 * jsdom-less type surface svelte-check reads, and entity ids contain `/`, `:`
 * and `#`. Quoting the attribute value and escaping the quote characters is
 * enough for the ids these fixtures build.
 */
function cssEscape(value: string): string {
  return value.replace(/(["\\])/g, '\\$1');
}
