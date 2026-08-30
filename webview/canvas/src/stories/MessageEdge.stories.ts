/**
 * `MessageEdge.svelte` — one message, in each of the three states
 * `decisions/08` gives it.
 *
 * The interactions asserted here are the two
 * `features/generate-sequence-diagram.feature` and
 * `features/canvas-interaction.feature` between them ask for:
 *
 * - clicking a message opens **that message's call site**, not the callee's
 *   declaration and not the caller's — the distinction matters, because "where
 *   is this called from" is the question a sequence diagram is being read to
 *   answer;
 * - clicking `＋` on a truncated call asks the host to harvest **that
 *   callable**, which is the whole of the deferred "expanding depth from within
 *   the diagram" scenario as far as the webview is concerned.
 *
 * Both assert the callback *arguments*. "Something fired" would pass while the
 * canvas opened the wrong file.
 */

import type { Meta, StoryObj } from '@storybook/svelte';
import { expect, fn, userEvent, waitFor } from 'storybook/test';

import SequenceStory from './SequenceStory.svelte';
import {
  CATALOG_URI,
  CHECKOUT_GRAPH,
  CREATE_LOAN,
  EXPANDED_GRAPH,
  EXTERNAL_GRAPH,
  FIND,
  LOAN_URI,
  RECURSIVE_GRAPH,
  SERVICE_URI,
  TRUNCATED_GRAPH,
  at,
} from './sequenceFixtures';
import { expandAffordances, messageByNumber, messageLabels } from './testing';

const meta = {
  title: 'Sequence/MessageEdge',
  component: SequenceStory,
  args: {
    graph: CHECKOUT_GRAPH,
    showTopBar: false,
    height: 460,
    onReveal: fn(),
    onExpandCall: fn(),
  },
} satisfies Meta<typeof SequenceStory>;

export default meta;
type Story = StoryObj<typeof meta>;

/**
 * The labels are painted, not hovered into existence — the opposite of the
 * class view's edges, because in a sequence diagram the message name *is* the
 * content and the arrowhead encodes nothing.
 */
export const AutonumberedLabels: Story = {
  play: async ({ canvasElement }) => {
    await waitFor(async () => {
      await expect(messageLabels(canvasElement)).toHaveLength(5);
    });
    // Depth-first, which is how a sequence diagram reads: find, then find's own
    // call, then create, then create's own call, then notify.
    await expect([...messageLabels(canvasElement)].sort()).toEqual(
      ['1 find()', '2 get()', '3 create()', '4 dueDate()', '5 notify()'].sort(),
    );
  },
};

/** Clicking a message opens the line where that call is written. */
export const ClickOpensTheCallSite: Story = {
  play: async ({ canvasElement, args }) => {
    await userEvent.click(await messageByNumber(canvasElement, 1));
    await expect(args.onReveal).toHaveBeenCalledWith(at(SERVICE_URI, 14));

    // …and the *nested* one opens the callee's body, not the root's.
    await userEvent.click(await messageByNumber(canvasElement, 2));
    await expect(args.onReveal).toHaveBeenCalledWith(at(CATALOG_URI, 11));
    await expect(args.onReveal).toHaveBeenCalledTimes(2);
  },
};

/**
 * Truncation: the arrow is still drawn — a call the walk stopped at is not a
 * call that does not exist — and the affordance says the walk stopped.
 */
export const TruncatedCalls: Story = {
  args: { graph: TRUNCATED_GRAPH },
  play: async ({ canvasElement }) => {
    await waitFor(async () => {
      await expect(expandAffordances(canvasElement)).toHaveLength(2);
    });
    await expect(messageLabels(canvasElement)).toHaveLength(3);
    const first = expandAffordances(canvasElement)[0];
    await expect(first?.disabled).toBe(false);
    await expect(first?.title).toContain('Depth limit 1 reached');
    // No invented number of hidden calls: the walk never looked.
    await expect(first?.textContent?.trim()).toBe('＋ expand');
  },
};

/** Clicking `＋` asks the host to harvest *that* callable. */
export const ExpandAsksTheHostToHarvest: Story = {
  args: { graph: TRUNCATED_GRAPH },
  play: async ({ canvasElement, args }) => {
    await waitFor(async () => {
      await expect(expandAffordances(canvasElement)).toHaveLength(2);
    });
    const [find, create] = expandAffordances(canvasElement);

    await userEvent.click(find as HTMLButtonElement);
    await expect(args.onExpandCall).toHaveBeenCalledWith(FIND.id, FIND.location);

    await userEvent.click(create as HTMLButtonElement);
    await expect(args.onExpandCall).toHaveBeenCalledWith(CREATE_LOAN.id, CREATE_LOAN.location);
    await expect(args.onExpandCall).toHaveBeenCalledTimes(2);
  },
};

/**
 * After the expansion: `find`'s own message is nested under it, `Loan.create`
 * is still truncated, and one affordance is left.
 */
export const AfterExpansion: Story = {
  args: { graph: EXPANDED_GRAPH },
  play: async ({ canvasElement }) => {
    await waitFor(async () => {
      await expect(messageLabels(canvasElement)).toHaveLength(4);
    });
    await expect(expandAffordances(canvasElement)).toHaveLength(1);
    await expect(messageLabels(canvasElement).join(' ')).toContain('get()');
  },
};

/**
 * Recursion: a self-message, drawn once, annotated — and no `＋`, because the
 * walk did not stop at a limit, it stopped because it had already been here.
 */
export const RecursiveSelfMessage: Story = {
  args: { graph: RECURSIVE_GRAPH },
  play: async ({ canvasElement, args }) => {
    await waitFor(async () => {
      await expect(messageLabels(canvasElement)).toHaveLength(3);
    });
    await expect(canvasElement.textContent).toContain('«recursive»');
    await expect(expandAffordances(canvasElement)).toHaveLength(0);

    await userEvent.click(await messageByNumber(canvasElement, 3));
    await expect(args.onReveal).toHaveBeenCalledWith(at(LOAN_URI, 29));
  },
};

/**
 * An external callee is badged and its `＋` is disabled: there is no source of
 * ours to walk into, and offering a button that cannot work would be worse than
 * saying why.
 */
export const ExternalCalleeCannotBeExpanded: Story = {
  args: { graph: EXTERNAL_GRAPH },
  play: async ({ canvasElement, args }) => {
    await waitFor(async () => {
      await expect(expandAffordances(canvasElement)).toHaveLength(1);
    });
    const affordance = expandAffordances(canvasElement)[0];
    await expect(affordance?.disabled).toBe(true);
    await expect(affordance?.title).toContain('outside the workspace');
    await expect(canvasElement.textContent).toContain('«external»');

    await userEvent.click(affordance as HTMLButtonElement, { pointerEventsCheck: 0 });
    await expect(args.onExpandCall).not.toHaveBeenCalled();
  },
};

export const MessagesLight: Story = {
  args: { graph: TRUNCATED_GRAPH, colorMode: 'light' },
  parameters: { vscodeTheme: 'light' },
};
