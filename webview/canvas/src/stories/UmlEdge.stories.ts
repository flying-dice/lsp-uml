/**
 * `UmlEdge.svelte` + `UmlMarkers.svelte` — the four relationship kinds.
 *
 * | relationship   | head            | line   |
 * | -------------- | --------------- | ------ |
 * | inheritance    | hollow triangle | solid  |
 * | implementation | hollow triangle | dashed |
 * | association    | open arrow      | solid  |
 * | dependency     | open arrow      | dashed |
 *
 * Two traps live here and both are silent — a wrong arrowhead does not throw,
 * it simply is not drawn — so both get an assertion rather than a screenshot:
 *
 * 1. **`markerEnd` on a svelte-flow `Edge` is a bare id, not `url(#id)`.** The
 *    library wraps it for you; passing the wrapped form yields
 *    `url('#url(#uml-triangle)')`, which is valid syntax and no arrowhead. The
 *    stories assert the *rendered* `marker-end` attribute, which is the only
 *    place the wrapping is visible.
 * 2. **A marker's contents resolve custom properties against the marker's own
 *    place in the DOM.** The markers `<svg>` is a sibling of `.svelte-flow`, so
 *    `--xy-edge-stroke` is out of scope there and the stroke needs a
 *    `:root`-level fallback or every head vanishes while the `<marker>` element
 *    still exists. `MarkersResolveTheirStroke` computes the stroke and refuses
 *    `none`.
 *
 * The label is drawn on hover or selection only — eighty always-on
 * "implements" labels bury the picture they annotate — so "hover shows the
 * word" is a behaviour with its own story.
 */

import type { Meta, StoryObj } from '@storybook/svelte';
import { expect, fn, userEvent, waitFor } from 'storybook/test';

import type { RelationshipKind, UmlModel } from '../../../../src/ir';
import { EDGE_LABELS, EDGE_MARKERS } from '../graph';
import CanvasStory from './CanvasStory.svelte';
import { BOOK, MEDIA, model } from './fixtures';
import { edgeInteraction, edgePath } from './testing';

/** Book —kind→ Media, the same pair in all four flavours. */
function pair(kind: RelationshipKind): UmlModel {
  return model([MEDIA, BOOK], [{ from: BOOK.id, to: MEDIA.id, kind }]);
}

function edgeId(kind: RelationshipKind): string {
  return `${kind}|${BOOK.id}|${MEDIA.id}`;
}

const POSITIONS = {
  [MEDIA.id]: { x: 120, y: 20 },
  [BOOK.id]: { x: 100, y: 320 },
};

const meta = {
  title: 'Canvas/UmlEdge',
  component: CanvasStory,
  args: {
    model: pair('inheritance'),
    positions: POSITIONS,
    showTopBar: false,
    height: 560,
    onReveal: fn(),
    onSelect: fn(),
    onToggleCollapsed: fn(),
    onExpandEntity: fn(),
  },
} satisfies Meta<typeof CanvasStory>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Build the "this kind draws the right head and line" story for one kind. */
function kindStory(kind: RelationshipKind, dashed: boolean): Story {
  return {
    args: { model: pair(kind) },
    play: async ({ canvasElement }) => {
      const path = await edgePath(canvasElement, edgeId(kind));

      // Trap 1: svelte-flow wraps the bare id itself.
      await expect(path.getAttribute('marker-end')).toBe(`url('#${EDGE_MARKERS[kind]}')`);
      const style = path.getAttribute('style') ?? '';
      if (dashed) {
        await expect(style).toContain('stroke-dasharray');
      } else {
        await expect(style).not.toContain('stroke-dasharray');
      }
    },
  };
}

/** Hollow triangle, solid line. */
export const Inheritance: Story = kindStory('inheritance', false);
/** Hollow triangle, dashed line — the head is shared with inheritance on purpose. */
export const Implementation: Story = kindStory('implementation', true);
/** Open arrow, solid line. */
export const Association: Story = kindStory('association', false);
/** Open arrow, dashed line. */
export const Dependency: Story = kindStory('dependency', true);

/** All four at once, so the four heads can be compared in one picture. */
export const AllFourKinds: Story = {
  args: {
    model: model(
      [
        MEDIA,
        BOOK,
        { ...BOOK, id: `${BOOK.id}2`, name: 'Dvd', qualifiedName: 'Dvd', members: [] },
        { ...MEDIA, id: `${MEDIA.id}2`, name: 'Notifier', qualifiedName: 'Notifier', members: [] },
      ],
      [
        { from: BOOK.id, to: MEDIA.id, kind: 'inheritance' },
        { from: `${BOOK.id}2`, to: MEDIA.id, kind: 'implementation' },
        { from: BOOK.id, to: `${MEDIA.id}2`, kind: 'association', label: 'notifier' },
        { from: `${BOOK.id}2`, to: `${MEDIA.id}2`, kind: 'dependency' },
      ],
    ),
    positions: {
      [MEDIA.id]: { x: 60, y: 20 },
      [`${MEDIA.id}2`]: { x: 460, y: 20 },
      [BOOK.id]: { x: 40, y: 360 },
      [`${BOOK.id}2`]: { x: 460, y: 360 },
    },
    height: 620,
  },
  play: async ({ canvasElement }) => {
    await waitFor(async () => {
      await expect(canvasElement.querySelectorAll('path.svelte-flow__edge-path')).toHaveLength(4);
    });
  },
};

/**
 * Both markers exist *and* their stroke resolves to a real colour. The second
 * half is the assertion that matters: a `<marker>` whose stroke resolved to
 * `none` is still in the DOM, and still draws nothing.
 */
export const MarkersResolveTheirStroke: Story = {
  play: async ({ canvasElement }) => {
    for (const id of ['uml-triangle', 'uml-open-arrow']) {
      const marker = canvasElement.querySelector<SVGElement>(`marker#${id} path`);
      await expect(marker).not.toBeNull();
      const stroke = marker === null ? '' : getComputedStyle(marker).stroke;
      await expect(stroke).not.toBe('none');
      await expect(stroke).toMatch(/^rgb/);
    }
  },
};

/** Hovering an edge is how you ask "which arrowhead was that again?". */
export const HoverRevealsTheLabel: Story = {
  args: { model: pair('implementation') },
  play: async ({ canvasElement }) => {
    const id = edgeId('implementation');
    await expect(canvasElement.textContent).not.toContain(EDGE_LABELS.implementation);

    await userEvent.hover(await edgeInteraction(canvasElement, id));

    await waitFor(async () => {
      await expect(canvasElement.textContent).toContain(EDGE_LABELS.implementation);
    });

    await userEvent.unhover(await edgeInteraction(canvasElement, id));
    await waitFor(async () => {
      await expect(canvasElement.textContent).not.toContain(EDGE_LABELS.implementation);
    });
  },
};

/** An association's label is the member that produced it, not the kind word. */
export const AssociationLabelIsTheMemberName: Story = {
  args: {
    model: model([MEDIA, BOOK], [{ from: BOOK.id, to: MEDIA.id, kind: 'association', label: 'items' }]),
  },
  play: async ({ canvasElement }) => {
    await userEvent.hover(await edgeInteraction(canvasElement, edgeId('association')));
    await waitFor(async () => {
      await expect(canvasElement.textContent).toContain('items');
    });
  },
};

export const LightTheme: Story = {
  args: { model: pair('implementation'), colorMode: 'light' },
  parameters: { vscodeTheme: 'light' },
};

export const DarkTheme: Story = {
  args: { model: pair('implementation'), colorMode: 'dark' },
  parameters: { vscodeTheme: 'dark' },
};
