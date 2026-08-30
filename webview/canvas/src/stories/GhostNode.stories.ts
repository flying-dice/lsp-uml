/**
 * `GhostNode.svelte` — the `«external»` stub.
 *
 * A `UmlRelationship` endpoint is explicitly allowed to point outside
 * `model.entities` (src/ir/model.ts:140-145). Card 09 dropped those edges; card
 * 10 draws them as a dashed stub instead, because the edge of what the harvest
 * could see is the most useful thing on the diagram — and because a stub is the
 * handle a user grows the diagram by.
 *
 * The stub is *fully interactive*, which is what these stories pin down: its id
 * is a well-formed `<uri>#<qualifiedName>`, so it can be opened, and it can be
 * the subject of "Expand Related Types". A ghost has no harvested line, so the
 * location it reveals is the top of the file it names — asserted below, because
 * "opens the right file at line 0" and "opens nothing" look identical in a
 * screenshot.
 */

import type { Meta, StoryObj } from '@storybook/svelte';
import { expect, fn, userEvent } from 'storybook/test';

import CanvasStory from './CanvasStory.svelte';
import {
  EXTERNAL_CLOCK_ID,
  EXTERNAL_PERSON_ID,
  EXTERNAL_URI,
  GHOST_LOCATION_LINE,
  LENDING_SERVICE,
  LIBRARY_MEMBER,
  LOAN,
  PERSON_URI,
  model,
} from './fixtures';
import { expander, findNode, ghostName } from './testing';

/** One harvested type whose supertype was never harvested. */
const DANGLING_SUPERTYPE = model(
  [LIBRARY_MEMBER],
  [{ from: LIBRARY_MEMBER.id, to: EXTERNAL_PERSON_ID, kind: 'inheritance' }],
);

const meta = {
  title: 'Canvas/GhostNode',
  component: CanvasStory,
  args: {
    model: DANGLING_SUPERTYPE,
    positions: {
      [LIBRARY_MEMBER.id]: { x: 40, y: 200 },
      [EXTERNAL_PERSON_ID]: { x: 80, y: 20 },
    },
    showTopBar: false,
    height: 380,
    onReveal: fn(),
    onSelect: fn(),
    onToggleCollapsed: fn(),
    onExpandEntity: fn(),
  },
} satisfies Meta<typeof CanvasStory>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The dashed `«external»` box, under the type that referenced it. */
export const ExternalSupertype: Story = {
  play: async ({ canvasElement }) => {
    const ghost = await findNode(canvasElement, EXTERNAL_PERSON_ID);
    await expect(ghost.dataset['external']).toBe('true');
    await expect(ghost.textContent).toContain('«external»');
    await expect(ghost.textContent).toContain('Person');
    await expect(ghost.className).toContain('border-dashed');
  },
};

/**
 * A stub for something in `node_modules` — the `«external»` case the PlantUML
 * emitter already had a vocabulary for, and the reason the stereotype matches.
 */
export const ExternalDependency: Story = {
  args: {
    model: model(
      [LENDING_SERVICE],
      [{ from: LENDING_SERVICE.id, to: EXTERNAL_CLOCK_ID, kind: 'dependency' }],
    ),
    positions: {
      [LENDING_SERVICE.id]: { x: 40, y: 200 },
      [EXTERNAL_CLOCK_ID]: { x: 100, y: 20 },
    },
  },
};

/** A long qualified name truncates inside the 170px stub rather than spilling. */
export const LongNameTruncates: Story = {
  args: {
    model: model(
      [LOAN],
      [
        {
          from: LOAN.id,
          to: `${EXTERNAL_URI}#Timers.OverdueNotificationSchedulerHandle`,
          kind: 'dependency',
        },
      ],
    ),
    positions: {
      [LOAN.id]: { x: 40, y: 200 },
      [`${EXTERNAL_URI}#Timers.OverdueNotificationSchedulerHandle`]: { x: 60, y: 20 },
    },
  },
};

/**
 * Clicking the stub's name opens the file it names, at line 0 — the file is
 * known, the line is not, and inventing one would jump the user somewhere
 * arbitrary.
 */
export const NameClickOpensTheFile: Story = {
  play: async ({ canvasElement, args }) => {
    const ghost = await findNode(canvasElement, EXTERNAL_PERSON_ID);
    await userEvent.click(ghostName(ghost));

    await expect(args.onSelect).toHaveBeenCalledWith(EXTERNAL_PERSON_ID);
    await expect(args.onReveal).toHaveBeenCalledWith({
      uri: PERSON_URI,
      range: {
        start: { line: GHOST_LOCATION_LINE, character: 0 },
        end: { line: GHOST_LOCATION_LINE, character: 0 },
      },
    });
  },
};

/** `＋` on a stub is how the diagram grows outwards, one file at a time. */
export const ExpandTurnsTheStubIntoAType: Story = {
  play: async ({ canvasElement, args }) => {
    const ghost = await findNode(canvasElement, EXTERNAL_PERSON_ID);
    await userEvent.click(expander(ghost));

    await expect(args.onExpandEntity).toHaveBeenCalledWith(EXTERNAL_PERSON_ID);
    // Expanding is not opening: the handler stops propagation.
    await expect(args.onReveal).not.toHaveBeenCalled();
  },
};

export const LightTheme: Story = {
  args: { colorMode: 'light' },
  parameters: { vscodeTheme: 'light' },
};

export const DarkTheme: Story = {
  args: { colorMode: 'dark' },
  parameters: { vscodeTheme: 'dark' },
};
