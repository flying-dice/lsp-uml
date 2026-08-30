/**
 * The whole sequence view, on corpus-shaped call graphs — the pictures a user
 * actually gets when `lsp-uml.defaultRenderer` is `canvas`
 * (boards/project-backlog/28, decisions/14-canvas-sequence-layout.md).
 *
 * Every graph here is a walk of the library-lending domain `corpus/` mirrors in
 * six languages (docs/06-test-corpus.md), so these are previews of what
 * `npm run test:matrix` harvests rather than invented shapes. The six states
 * are the six the renderer has to survive:
 *
 * | story group   | what it is                                              |
 * | ------------- | ------------------------------------------------------- |
 * | `Checkout*`   | a full three-level walk, activations nested              |
 * | `Truncated*`  | stopped at the depth limit; every stop is clickable      |
 * | `Expanded*`   | after one `expandCall` — the merge, redrawn              |
 * | `Recursive*`  | a self-message, drawn once and annotated                 |
 * | `LongSelfCall*` | self-messages whose labels must clear their own bars    |
 * | `External*`   | `includeExternal` on: a badged, unexpandable participant |
 * | `Empty*`      | a leaf callable that really does call nothing            |
 *
 * Each is dark **and** light, for the same reason the class stories are: every
 * shadcn token in `app.css` maps onto a `--vscode-*` variable, and a token that
 * resolves in one theme and not the other is a real bug only a light story can
 * see.
 */

import type { Meta, StoryObj } from '@storybook/svelte';
import { expect, fn, userEvent, waitFor } from 'storybook/test';

import SequenceStory from './SequenceStory.svelte';
import {
  CANCELLED_GRAPH,
  CHECKOUT_GRAPH,
  EMPTY_GRAPH,
  EXPANDED_GRAPH,
  EXTERNAL_GRAPH,
  FIND,
  LONG_SELF_CALL_GRAPH,
  RECURSIVE_GRAPH,
  SERVICE_URI,
  TRUNCATED_GRAPH,
  at,
} from './sequenceFixtures';
import {
  activationBars,
  caveats,
  expandAffordances,
  labelsOverlappingActivations,
  lifelines,
  messageByNumber,
  messageLabelBoxes,
  messageLabels,
} from './testing';

const meta = {
  title: 'Sequence/Canvas',
  component: SequenceStory,
  args: {
    graph: CHECKOUT_GRAPH,
    showTopBar: true,
    fitOnInit: true,
    height: 560,
    onReveal: fn(),
    onExpandCall: fn(),
  },
} satisfies Meta<typeof SequenceStory>;

export default meta;
type Story = StoryObj<typeof meta>;

// ---------------------------------------------------------------------------
// A complete walk
// ---------------------------------------------------------------------------

/** Five participants, five messages, three levels deep. */
export const Checkout: Story = {
  parameters: { vscodeTheme: 'dark' },
  play: async ({ canvasElement }) => {
    await waitFor(async () => {
      await expect(lifelines(canvasElement)).toHaveLength(5);
    });
    await waitFor(async () => {
      await expect(messageLabels(canvasElement)).toHaveLength(5);
    });
    await expect(canvasElement.textContent).toContain('5 participants');
    await expect(canvasElement.textContent).toContain('5 messages');
    await expect(canvasElement.textContent).toContain('depth 3');
    // Nothing was cut short, so the only caveat is the standing one every
    // static walk carries.
    await expect(caveats(canvasElement)).toEqual([
      'Message order follows the order calls appear in the source; conditional or repeated execution is not shown.',
    ]);
    await expect(expandAffordances(canvasElement)).toHaveLength(0);
  },
};

export const CheckoutLight: Story = {
  args: { colorMode: 'light' },
  parameters: { vscodeTheme: 'light' },
  play: async ({ canvasElement }) => {
    await waitFor(async () => {
      await expect(lifelines(canvasElement)).toHaveLength(5);
    });
    // The token that decides everything else. If this is still the dark
    // fallback, `app.css`'s `--vscode-*` mapping is broken, not the palette.
    const background = getComputedStyle(document.documentElement).getPropertyValue(
      '--color-background',
    );
    await expect(background.trim()).toBe('#ffffff');
  },
};

/**
 * Click-through from a message inside a real, laid-out flow — the same
 * assertion `MessageEdge.stories.ts` makes in isolation, repeated here because
 * a label inside a transformed svelte-flow viewport is a different hit-testing
 * problem from one on its own.
 */
export const MessageClickInsideTheFlow: Story = {
  play: async ({ canvasElement, args }) => {
    await userEvent.click(await messageByNumber(canvasElement, 1));
    await expect(args.onReveal).toHaveBeenCalledWith(at(SERVICE_URI, 14));
  },
};

// ---------------------------------------------------------------------------
// Truncation, and expanding it in place
// ---------------------------------------------------------------------------

/** Depth 1: two calls the walk stopped at, each one clickable. */
export const Truncated: Story = {
  args: { graph: TRUNCATED_GRAPH },
  parameters: { vscodeTheme: 'dark' },
  play: async ({ canvasElement }) => {
    await waitFor(async () => {
      await expect(expandAffordances(canvasElement)).toHaveLength(2);
    });
    await expect(caveats(canvasElement)[0]).toBe(
      '2 calls were not followed — the depth limit of 1 stopped the walk. Click ＋ on a message to expand it.',
    );
    await expect(canvasElement.textContent).toContain('2 caveats');
  },
};

export const TruncatedLight: Story = {
  args: { graph: TRUNCATED_GRAPH, colorMode: 'light' },
  parameters: { vscodeTheme: 'light' },
};

/**
 * The deferred spec scenario, from the webview's side: clicking the affordance
 * on `Catalog.find` asks the host for exactly that callable, by the id the
 * merge attaches on and the location the walk is aimed at.
 */
export const ExpandingATruncatedCall: Story = {
  args: { graph: TRUNCATED_GRAPH },
  play: async ({ canvasElement, args }) => {
    await waitFor(async () => {
      await expect(expandAffordances(canvasElement)).toHaveLength(2);
    });
    await userEvent.click(expandAffordances(canvasElement)[0] as HTMLButtonElement);
    await expect(args.onExpandCall).toHaveBeenCalledWith(FIND.id, FIND.location);
  },
};

/**
 * What comes back: the new message is nested under `find` rather than appended
 * at the bottom, the untouched half of the diagram is unchanged, and the
 * remaining truncation is still offered.
 */
export const Expanded: Story = {
  args: { graph: EXPANDED_GRAPH },
  parameters: { vscodeTheme: 'dark' },
  play: async ({ canvasElement }) => {
    await waitFor(async () => {
      await expect(messageLabels(canvasElement)).toHaveLength(4);
    });
    await expect([...messageLabels(canvasElement)].sort()).toEqual(
      ['1 find()', '2 get()', '3 create()', '4 notify()'].sort(),
    );
    await expect(expandAffordances(canvasElement)).toHaveLength(1);
    await expect(caveats(canvasElement)[0]).toContain('1 call was not followed');
  },
};

export const ExpandedLight: Story = {
  args: { graph: EXPANDED_GRAPH, colorMode: 'light' },
  parameters: { vscodeTheme: 'light' },
};

// ---------------------------------------------------------------------------
// Recursion and externals
// ---------------------------------------------------------------------------

/** `Loan.dueDate` calls itself: one self-message, annotated, never expanded. */
export const Recursive: Story = {
  args: { graph: RECURSIVE_GRAPH },
  parameters: { vscodeTheme: 'dark' },
  play: async ({ canvasElement }) => {
    await waitFor(async () => {
      await expect(messageLabels(canvasElement)).toHaveLength(3);
    });
    await expect(canvasElement.textContent).toContain('«recursive»');
    await expect(caveats(canvasElement)[0]).toBe(
      '1 recursive call is drawn once and not expanded.',
    );
  },
};

export const RecursiveLight: Story = {
  args: { graph: RECURSIVE_GRAPH, colorMode: 'light' },
  parameters: { vscodeTheme: 'light' },
};

/**
 * Long self-call labels, pinned (boards/project-backlog/33).
 *
 * A self-message has no midpoint to hang its label on: the middle of a loop is
 * the stem it left from, which is where the activation bar is drawn. Centring
 * the label there put `reconcileOutstandingLoans()` *behind* an opaque bar, and
 * the clipping is invisible to every assertion this file otherwise makes —
 * `textContent` still reads the whole name. So this one measures, and it
 * measures all three self-messages at once: a bare one, one carrying
 * `«recursive»`, and one carrying `＋ expand`, because the badges are the part
 * the width estimate used to miss.
 */
export const LongSelfCallLabels: Story = {
  args: { graph: LONG_SELF_CALL_GRAPH, height: 620 },
  parameters: { vscodeTheme: 'dark' },
  play: async ({ canvasElement }) => {
    await waitFor(async () => {
      await expect(messageLabels(canvasElement)).toHaveLength(4);
    });
    await waitFor(async () => {
      await expect(activationBars(canvasElement).length).toBeGreaterThan(0);
    });
    // Every label is painted somewhere with a width, and none of them lands on
    // a bar. An empty list here is the whole fix.
    await waitFor(async () => {
      await expect(
        messageLabelBoxes(canvasElement).every((box) => box.width > 0),
      ).toBe(true);
      await expect(labelsOverlappingActivations(canvasElement)).toEqual([]);
    });
    await expect(canvasElement.textContent).toContain('reconcileOutstandingLoans()');
    await expect(canvasElement.textContent).toContain('«recursive»');
    await expect(expandAffordances(canvasElement)).toHaveLength(1);
  },
};

export const LongSelfCallLabelsLight: Story = {
  args: { graph: LONG_SELF_CALL_GRAPH, colorMode: 'light', height: 620 },
  parameters: { vscodeTheme: 'light' },
  play: async ({ canvasElement }) => {
    await waitFor(async () => {
      await expect(messageLabels(canvasElement)).toHaveLength(4);
    });
    await waitFor(async () => {
      await expect(labelsOverlappingActivations(canvasElement)).toEqual([]);
    });
  },
};

/** `includeExternal` on: `Date` is kept, badged, and cannot be expanded. */
export const WithExternals: Story = {
  args: { graph: EXTERNAL_GRAPH },
  parameters: { vscodeTheme: 'dark' },
  play: async ({ canvasElement }) => {
    await waitFor(async () => {
      await expect(lifelines(canvasElement)).toHaveLength(6);
    });
    await expect(caveats(canvasElement).join('\n')).toContain(
      '1 participant is outside the workspace and drawn as «external».',
    );
    // The affordances arrive with the edges, a frame after the lifelines.
    await waitFor(async () => {
      await expect(expandAffordances(canvasElement)).toHaveLength(1);
    });
    await expect(expandAffordances(canvasElement)[0]?.disabled).toBe(true);
  },
};

export const WithExternalsLight: Story = {
  args: { graph: EXTERNAL_GRAPH, colorMode: 'light' },
  parameters: { vscodeTheme: 'light' },
};

// ---------------------------------------------------------------------------
// Degraded and empty
// ---------------------------------------------------------------------------

/** The harvest's own note about a cancelled walk, carried through verbatim. */
export const CancelledWalk: Story = {
  args: { graph: CANCELLED_GRAPH },
  play: async ({ canvasElement }) => {
    await waitFor(async () => {
      await expect(messageLabels(canvasElement)).toHaveLength(1);
    });
    await expect(caveats(canvasElement)).toContain(
      'The call walk was cancelled; this diagram is incomplete.',
    );
  },
};

/** A leaf callable really does call nothing, and the view says so out loud. */
export const Empty: Story = {
  args: { graph: EMPTY_GRAPH },
  parameters: { vscodeTheme: 'dark' },
  play: async ({ canvasElement }) => {
    await waitFor(async () => {
      await expect(lifelines(canvasElement)).toHaveLength(1);
    });
    await expect(canvasElement.textContent).toContain('0 messages');
    await expect(canvasElement.textContent).toContain('no outgoing calls');
    await expect(expandAffordances(canvasElement)).toHaveLength(0);
  },
};

export const EmptyLight: Story = {
  args: { graph: EMPTY_GRAPH, colorMode: 'light' },
  parameters: { vscodeTheme: 'light' },
};
