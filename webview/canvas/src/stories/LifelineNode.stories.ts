/**
 * `LifelineNode.svelte` — one participant column, in the states
 * `sequenceLayout.ts` can hand it.
 *
 * Like `EntityNode.stories.ts`, the component is logic-thin, so these stories
 * are mostly about the *tables* it renders through: the stereotype per
 * `ParticipantKind` (`entity` gets none, because a plain participant box is a
 * type), whether the header is clickable at all (an external participant has no
 * source of ours to open), and the activation bars — which are the one piece of
 * geometry a reader can see is wrong.
 *
 * They mount the whole view rather than a bare node, because a `<Handle>` reads
 * the flow store out of context and throws outside one — see the header of
 * `SequenceStory.svelte`.
 */

import type { Meta, StoryObj } from '@storybook/svelte';
import { expect, fn, userEvent, waitFor } from 'storybook/test';

import SequenceStory from './SequenceStory.svelte';
import {
  CATALOG,
  CHECKOUT_GRAPH,
  DATE,
  EMPTY_GRAPH,
  EXTERNAL_GRAPH,
  LOAN,
  PARTICIPANTS,
  RECURSIVE_GRAPH,
  SERVICE,
  SERVICE_URI,
  at,
} from './sequenceFixtures';
import { activationBars, findLifeline, lifelines } from './testing';

const meta = {
  title: 'Sequence/LifelineNode',
  component: SequenceStory,
  args: {
    graph: CHECKOUT_GRAPH,
    showTopBar: false,
    height: 420,
    onReveal: fn(),
    onExpandCall: fn(),
  },
} satisfies Meta<typeof SequenceStory>;

export default meta;
type Story = StoryObj<typeof meta>;

/**
 * The root's own lifeline is marked, so the eye starts in the right place.
 */
export const RootParticipant: Story = {
  play: async ({ canvasElement }) => {
    const service = await findLifeline(canvasElement, SERVICE);
    await expect(service.dataset['root']).toBe('true');
    await expect(service.dataset['kind']).toBe('entity');
    // A plain participant box *is* a type: no stereotype, exactly as a plain
    // UML class box carries none.
    await expect(service.querySelector('.seq-stereotype')).toBeNull();
    await expect(service.querySelector('.seq-name')?.textContent).toBe('LendingService');
  },
};

/** Every participant of the walk gets a column, in reading order. */
export const AllParticipants: Story = {
  play: async ({ canvasElement }) => {
    await waitFor(async () => {
      await expect(lifelines(canvasElement)).toHaveLength(PARTICIPANTS.length);
    });
    const names = lifelines(canvasElement).map(
      (node) => node.querySelector('.seq-name')?.textContent ?? '',
    );
    // Sorted by x, because svelte-flow's DOM order is not the reading order.
    const ordered = lifelines(canvasElement)
      .map((node, index) => ({ index, left: node.getBoundingClientRect().left }))
      .sort((a, b) => a.left - b.left)
      .map((each) => names[each.index]);
    await expect(ordered).toEqual([
      'LendingService',
      'Catalog',
      'ItemStore',
      'Loan',
      'Notifier',
    ]);
  },
};

/**
 * `«external»`, and no click-through: `Date.setDate` lives in `lib.es5.d.ts`,
 * which is not a file the user asked about.
 */
export const ExternalParticipant: Story = {
  args: { graph: EXTERNAL_GRAPH },
  play: async ({ canvasElement, args }) => {
    const date = await findLifeline(canvasElement, DATE);
    await expect(date.dataset['external']).toBe('true');
    await expect(date.querySelector('.seq-stereotype')?.textContent).toBe('«external»');

    await userEvent.click(date.querySelector('button.seq-header') as HTMLElement);
    await expect(args.onReveal).not.toHaveBeenCalled();
  },
};

/** Clicking a participant header opens its declaration. */
export const HeaderOpensTheDeclaration: Story = {
  play: async ({ canvasElement, args }) => {
    const service = await findLifeline(canvasElement, SERVICE);
    await userEvent.click(service.querySelector('button.seq-header') as HTMLElement);
    await expect(args.onReveal).toHaveBeenCalledWith(at(SERVICE_URI, 4, 'LendingService'.length));
  },
};

/**
 * Activation bars: `Catalog` is busy only while `find` runs, and `Loan` is busy
 * only while `create` runs. The root's bar spans the whole diagram.
 */
export const Activations: Story = {
  play: async ({ canvasElement }) => {
    await waitFor(async () => {
      await expect(activationBars(canvasElement).length).toBeGreaterThan(0);
    });
    const service = await findLifeline(canvasElement, SERVICE);
    const catalog = await findLifeline(canvasElement, CATALOG);
    const loan = await findLifeline(canvasElement, LOAN);

    // One bar per activation, and the root's is the tallest thing on screen.
    const rootBar = service.querySelector<HTMLElement>('.seq-activation');
    const catalogBar = catalog.querySelector<HTMLElement>('.seq-activation');
    await expect(rootBar).not.toBeNull();
    await expect(catalogBar).not.toBeNull();
    await expect(rootBar?.getBoundingClientRect().height ?? 0).toBeGreaterThan(
      catalogBar?.getBoundingClientRect().height ?? 0,
    );
    await expect(loan.querySelectorAll('.seq-activation').length).toBeGreaterThan(0);
  },
};

/**
 * A self-call nests two bars on one stem, and the inner one steps right so it
 * is visible beside the outer one — exactly as PlantUML nests them.
 */
export const NestedActivations: Story = {
  args: { graph: RECURSIVE_GRAPH },
  play: async ({ canvasElement }) => {
    const loan = await findLifeline(canvasElement, LOAN);
    await waitFor(async () => {
      await expect(loan.querySelectorAll('.seq-activation').length).toBeGreaterThanOrEqual(2);
    });
    const bars = [...loan.querySelectorAll<HTMLElement>('.seq-activation')].map(
      (bar) => bar.getBoundingClientRect().left,
    );
    await expect(new Set(bars).size).toBeGreaterThan(1);
  },
};

/** A leaf callable: one lifeline, no messages, and the view says so. */
export const LeafCallable: Story = {
  args: { graph: EMPTY_GRAPH },
  play: async ({ canvasElement }) => {
    await waitFor(async () => {
      await expect(lifelines(canvasElement)).toHaveLength(1);
    });
    await expect(canvasElement.textContent).toContain('no outgoing calls');
  },
};

export const LifelineLight: Story = {
  args: { colorMode: 'light' },
  parameters: { vscodeTheme: 'light' },
};
