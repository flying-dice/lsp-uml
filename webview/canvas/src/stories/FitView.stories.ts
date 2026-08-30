/**
 * `FitView.svelte` — frame the graph once each layout lands.
 *
 * `SvelteFlow`'s own `fitView` prop only fires at init, and at init the canvas
 * has no nodes: the model arrives over the bridge a beat later and elk moves
 * everything a beat after that. So fitting has to be imperative, and
 * `useSvelteFlow()` is only callable from inside the flow's context — which is
 * why it is a component rather than three lines in `App.svelte`.
 *
 * It fires on a changing `token`, *not* on the node array, and that is the
 * behaviour worth a test: a collapse produces a new node array and the same
 * picture, and yanking the viewport every time a user folds a compartment is
 * the bug this design avoids. `TokenZeroLeavesTheViewportAlone` is that
 * assertion, stated as an absence.
 */

import type { Meta, StoryObj } from '@storybook/svelte';
import { expect, fn, waitFor } from 'storybook/test';

import CanvasStory from './CanvasStory.svelte';
import { BOOK, LENDING_MODEL, LENDING_POSITIONS, model } from './fixtures';
import { must } from './testing';

/** svelte-flow's pan/zoom layer; its transform is the viewport, literally. */
function viewportTransform(root: HTMLElement): string {
  return must(
    root.querySelector<HTMLElement>('.svelte-flow__viewport'),
    'the svelte-flow viewport',
  ).style.transform;
}

const UNTOUCHED = /translate\(0px,\s*0px\)\s*scale\(1\)/;

const meta = {
  title: 'Canvas/FitView',
  component: CanvasStory,
  args: {
    model: LENDING_MODEL,
    positions: LENDING_POSITIONS,
    showTopBar: false,
    height: 460,
    fitToken: 0,
    onReveal: fn(),
    onSelect: fn(),
    onToggleCollapsed: fn(),
    onExpandEntity: fn(),
  },
} satisfies Meta<typeof CanvasStory>;

export default meta;
type Story = StoryObj<typeof meta>;

/**
 * A layout landed (`token` went from 0 to 1), so the whole graph is framed —
 * a 1000×800 picture inside a 460px-tall pane means the viewport has to have
 * both panned and zoomed out.
 */
export const FramesTheGraphWhenTheTokenChanges: Story = {
  args: { fitToken: 1 },
  play: async ({ canvasElement }) => {
    await waitFor(
      async () => {
        await expect(viewportTransform(canvasElement)).not.toMatch(UNTOUCHED);
      },
      { timeout: 3000 },
    );
  },
};

/**
 * Token 0 means "no layout has landed": the viewport is left exactly where it
 * was. This is what stops a collapse — a new node array, the same picture —
 * from re-framing the canvas under the user.
 */
export const TokenZeroLeavesTheViewportAlone: Story = {
  play: async ({ canvasElement }) => {
    await waitFor(async () => {
      await expect(canvasElement.querySelectorAll('.uml-node').length).toBeGreaterThan(0);
    });
    // Long enough for the requestAnimationFrame + 200ms fit animation to have
    // happened if it were ever going to.
    await new Promise((done) => setTimeout(done, 400));
    await expect(viewportTransform(canvasElement)).toMatch(UNTOUCHED);
  },
};

/**
 * The same fit against one small node. `fitView` would happily zoom a 220px box
 * to fill a 520px pane; `maxZoom: 1.1` is what stops a one-type diagram
 * rendering as a billboard.
 */
export const FitsASingleNode: Story = {
  args: {
    model: model([BOOK]),
    positions: { [BOOK.id]: { x: 40, y: 40 } },
    fitToken: 1,
    height: 520,
  },
  play: async ({ canvasElement }) => {
    await waitFor(
      async () => {
        const scale = /scale\(([\d.]+)\)/.exec(viewportTransform(canvasElement))?.[1];
        await expect(scale).toBeDefined();
        await expect(Number(scale)).toBeLessThanOrEqual(1.1);
      },
      { timeout: 3000 },
    );
  },
};
