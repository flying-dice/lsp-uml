/**
 * The whole canvas, on corpus-shaped models — the pictures a user actually gets.
 *
 * Every model here is the library-lending domain `corpus/` mirrors in six
 * languages (docs/06-test-corpus.md), so these stories are a preview of what
 * `npm run test:matrix` harvests rather than an invented shape. The four states
 * are the four the renderer has to survive:
 *
 * | story group        | what it is                                          |
 * | ------------------ | --------------------------------------------------- |
 * | `LendingModel*`    | a full harvest, laid out layered, supertypes on top  |
 * | `PartialHarvest*`  | phase 1 only — every type badged, caveats in the bar |
 * | `DanglingEdges*`   | endpoints outside scope: `«external»` stubs + a drop |
 * | `Empty*`           | before the first `model` message arrives             |
 *
 * Each pair is dark **and** light, because the theme is not a colour choice
 * here: `app.css` maps every shadcn token onto a `--vscode-*` variable, and a
 * token that resolves in one theme and not the other is a real bug that only a
 * light story can see (`.storybook/vscode-theme.css` explains how the two
 * variable sets are supplied outside a webview).
 */

import type { Meta, StoryObj } from '@storybook/svelte';
import { expect, fn, userEvent, waitFor } from 'storybook/test';

import CanvasStory from './CanvasStory.svelte';
import {
  BOOK,
  DANGLING_MODEL,
  EMPTY_MODEL,
  EXTERNAL_CLOCK_ID,
  EXTERNAL_PERSON_ID,
  LENDING_MODEL,
  LENDING_POSITIONS,
  LOAN,
  MEDIA,
  PARTIAL_MODEL,
} from './fixtures';
import { caveats, expander, findNode, memberRow } from './testing';

const meta = {
  title: 'Canvas/Graph',
  component: CanvasStory,
  args: {
    model: LENDING_MODEL,
    positions: LENDING_POSITIONS,
    showTopBar: true,
    fitOnInit: true,
    height: 620,
    onReveal: fn(),
    onSelect: fn(),
    onToggleCollapsed: fn(),
    onExpandEntity: fn(),
  },
} satisfies Meta<typeof CanvasStory>;

export default meta;
type Story = StoryObj<typeof meta>;

// ---------------------------------------------------------------------------
// A complete harvest
// ---------------------------------------------------------------------------

/** Ten types, eleven relationships, laid out bottom-to-top. */
export const LendingModel: Story = {
  parameters: { vscodeTheme: 'dark' },
  play: async ({ canvasElement }) => {
    await waitFor(async () => {
      await expect(canvasElement.querySelectorAll('.uml-node')).toHaveLength(10);
    });
    // svelte-flow draws an edge only once both endpoints have been measured,
    // so the paths arrive a frame after the boxes do.
    await waitFor(async () => {
      await expect(canvasElement.querySelectorAll('path.svelte-flow__edge-path')).toHaveLength(11);
    });
    await expect(canvasElement.textContent).toContain('10 types');
    await expect(canvasElement.textContent).toContain('11 relationships');
    // Three of the ten are partially harvested, and the bar says so once.
    await expect(caveats(canvasElement)).toEqual([
      '3 of 10 types are partially harvested',
    ]);
    await expect(canvasElement.querySelectorAll('[data-external="true"]')).toHaveLength(0);
  },
};

export const LendingModelLight: Story = {
  args: { colorMode: 'light' },
  parameters: { vscodeTheme: 'light' },
  play: async ({ canvasElement }) => {
    await waitFor(async () => {
      await expect(canvasElement.querySelectorAll('.uml-node')).toHaveLength(10);
    });
    // The token that decides everything else. If this is still the dark
    // fallback, `app.css`'s `--vscode-*` mapping is broken, not the palette.
    const background = getComputedStyle(document.documentElement).getPropertyValue(
      '--color-background',
    );
    await expect(background.trim()).toBe('#ffffff');
  },
};

/** Two of the ten folded shut — the persisted `collapsedEntityIds` state. */
export const CollapsedNodes: Story = {
  args: { collapsed: [BOOK.id, MEDIA.id] },
  play: async ({ canvasElement }) => {
    const book = await findNode(canvasElement, BOOK.id);
    const media = await findNode(canvasElement, MEDIA.id);
    await expect(book.dataset['collapsed']).toBe('true');
    await expect(media.dataset['collapsed']).toBe('true');
    // …and the rest are untouched: collapse is per node, stored as exceptions.
    await expect(canvasElement.querySelectorAll('[data-collapsed="true"]')).toHaveLength(2);
  },
};

export const CollapsedNodesLight: Story = {
  args: { collapsed: [BOOK.id, MEDIA.id], colorMode: 'light' },
  parameters: { vscodeTheme: 'light' },
};

/** elk is still thinking: the pill and the badge cover the window. */
export const LayingOut: Story = {
  args: { layout: 'laying-out' },
  play: async ({ canvasElement }) => {
    await expect(canvasElement.querySelector('[data-testid="laying-out"]')).not.toBeNull();
    await expect(canvasElement.textContent).toContain('laying out');
  },
};

/** The worker never started, so the graph is on card 09's deterministic grid. */
export const LayoutFallback: Story = {
  args: {
    positions: undefined,
    layout: 'fallback',
    layoutNote: 'elk-worker.js could not be fetched',
  },
  play: async ({ canvasElement }) => {
    await expect(caveats(canvasElement)).toContain(
      'Automatic layout is unavailable, so the diagram is on a plain grid (elk-worker.js could not be fetched)',
    );
  },
};

// ---------------------------------------------------------------------------
// A partial harvest
// ---------------------------------------------------------------------------

/**
 * Structure phase only: every type is badged, one has no members at all, and
 * the harvest's own note about the missing type-hierarchy provider is carried
 * through to the bar verbatim.
 */
export const PartialHarvest: Story = {
  args: { model: PARTIAL_MODEL, positions: undefined },
  parameters: { vscodeTheme: 'dark' },
  play: async ({ canvasElement }) => {
    await waitFor(async () => {
      await expect(canvasElement.querySelectorAll('.uml-node')).toHaveLength(5);
    });
    // Every one of the five is badged.
    await expect(canvasElement.querySelectorAll('span[title*="were not resolved"]').length).toBeGreaterThan(0);
    await expect(caveats(canvasElement)).toEqual([
      '5 of 5 types are partially harvested',
      'No type hierarchy provider is available for TypeScript, so supertypes were inferred from syntax only.',
    ]);
    await expect(canvasElement.textContent).toContain('2 caveats');
    await expect(canvasElement.textContent).toContain('no members harvested');
  },
};

export const PartialHarvestLight: Story = {
  args: { model: PARTIAL_MODEL, positions: undefined, colorMode: 'light' },
  parameters: { vscodeTheme: 'light' },
};

// ---------------------------------------------------------------------------
// Dangling endpoints
// ---------------------------------------------------------------------------

/**
 * Two endpoints outside the harvest scope become `«external»` stubs; one whose
 * id cannot be parsed at all is counted as dropped instead of drawn. All three
 * numbers are on the bar, because the edge of what we know is the point.
 */
export const DanglingEdges: Story = {
  args: { model: DANGLING_MODEL, positions: undefined },
  parameters: { vscodeTheme: 'dark' },
  play: async ({ canvasElement }) => {
    await waitFor(async () => {
      await expect(canvasElement.querySelectorAll('[data-external="true"]')).toHaveLength(2);
    });
    await expect(canvasElement.querySelectorAll('.uml-node')).toHaveLength(3);
    await expect(caveats(canvasElement)).toEqual([
      '2 of 3 types are partially harvested',
      '2 related types are outside this scope and drawn as «external» stubs',
      '1 relationship could not be drawn',
    ]);
    await expect(canvasElement.textContent).toContain('3 caveats');
    // The un-drawable edge really was dropped: four relationships, three paths.
    await waitFor(async () => {
      await expect(canvasElement.querySelectorAll('path.svelte-flow__edge-path')).toHaveLength(3);
    });
  },
};

export const DanglingEdgesLight: Story = {
  args: { model: DANGLING_MODEL, positions: undefined, colorMode: 'light' },
  parameters: { vscodeTheme: 'light' },
};

/** Growing the diagram outwards: `＋` on a stub, from inside the full canvas. */
export const ExpandAGhostFromTheGraph: Story = {
  args: { model: DANGLING_MODEL, positions: undefined },
  play: async ({ canvasElement, args }) => {
    const clock = await findNode(canvasElement, EXTERNAL_CLOCK_ID);
    await userEvent.click(expander(clock));
    await expect(args.onExpandEntity).toHaveBeenCalledWith(EXTERNAL_CLOCK_ID);

    const person = await findNode(canvasElement, EXTERNAL_PERSON_ID);
    await userEvent.click(expander(person));
    await expect(args.onExpandEntity).toHaveBeenCalledWith(EXTERNAL_PERSON_ID);
    await expect(args.onExpandEntity).toHaveBeenCalledTimes(2);
  },
};

/**
 * Click-through from a member row of a node in a real, laid-out graph — the
 * same assertion `EntityNode.stories.ts` makes in isolation, repeated here
 * because a node inside a transformed svelte-flow viewport is a different
 * hit-testing problem from a node on its own.
 */
export const MemberClickInsideTheGraph: Story = {
  play: async ({ canvasElement, args }) => {
    const loan = await findNode(canvasElement, LOAN.id);
    const dueDate = LOAN.members.find((each) => each.name === 'dueDate');
    await expect(dueDate).toBeDefined();

    await userEvent.click(memberRow(loan, 'dueDate'));

    await expect(args.onReveal).toHaveBeenCalledWith(dueDate?.location);
  },
};

// ---------------------------------------------------------------------------
// Nothing yet
// ---------------------------------------------------------------------------

/** Before the first `model` message: chrome, and an honest sentence. */
export const Empty: Story = {
  args: { model: EMPTY_MODEL, positions: undefined },
  parameters: { vscodeTheme: 'dark' },
  play: async ({ canvasElement }) => {
    await expect(canvasElement.textContent).toContain('Waiting for a model from the extension');
    await expect(canvasElement.textContent).toContain('0 types');
    await expect(canvasElement.querySelectorAll('.uml-node')).toHaveLength(0);
  },
};

export const EmptyLight: Story = {
  args: { model: EMPTY_MODEL, positions: undefined, colorMode: 'light' },
  parameters: { vscodeTheme: 'light' },
};
