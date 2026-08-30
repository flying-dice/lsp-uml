/**
 * `TopBar.svelte` — what is on screen, and what the harvest could not see.
 *
 * The completeness caveat is not decoration: decisions/07-phased-harvest-strategy
 * and features/graceful-degradation.feature both insist a diagram built from
 * incomplete data says so, and the PlantUML renderer does the same job with a
 * `PARTIAL_DATA` note block. So the interesting stories here are the *degraded*
 * ones, and each caveat sentence gets asserted verbatim — a counter that says
 * "3 caveats" while the tooltip lists two is exactly the kind of drift a
 * screenshot review waves through.
 *
 * Note on the tooltip: it is a native `title` attribute, deliberately (a custom
 * tooltip in a webview is a popover to position, a focus trap to get right, and
 * a theme to re-derive). A play function cannot make the browser's own tooltip
 * chrome appear, so `CaveatTooltip` hovers the badge and asserts the text the
 * browser renders that tooltip *from*.
 */

import type { Meta, StoryObj } from '@storybook/svelte';
import { expect, userEvent, waitFor } from 'storybook/test';

import TopBar from '../components/TopBar.svelte';
import type { GraphSummary } from '../graph';
import { must } from './testing';

function summary(overrides: Partial<GraphSummary> = {}): GraphSummary {
  return {
    entities: 10,
    relationships: 11,
    partialEntities: 0,
    externalEntities: 0,
    droppedEdges: 0,
    notes: [],
    ...overrides,
  };
}

const meta = {
  title: 'Canvas/TopBar',
  component: TopBar,
  args: { summary: summary(), layout: 'ready' },
  parameters: { layout: 'padded' },
} satisfies Meta<typeof TopBar>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A complete harvest: two counters and nothing to apologise for. */
export const CountsOnly: Story = {
  play: async ({ canvasElement }) => {
    await expect(canvasElement.textContent).toContain('10 types');
    await expect(canvasElement.textContent).toContain('11 relationships');
    await expect(canvasElement.textContent).not.toContain('caveat');
  },
};

/** One type, one relationship — the counters do not pluralise, the caveats do. */
export const SingleEntity: Story = {
  args: { summary: summary({ entities: 1, relationships: 1 }) },
};

export const Empty: Story = {
  args: { summary: summary({ entities: 0, relationships: 0 }) },
};

/** The window between "the model is on screen" and "elk has answered". */
export const LayingOut: Story = {
  args: { layout: 'laying-out' },
  play: async ({ canvasElement }) => {
    await expect(canvasElement.textContent).toContain('laying out');
  },
};

export const PartiallyHarvested: Story = {
  args: { summary: summary({ partialEntities: 4 }) },
  play: async ({ canvasElement }) => {
    await expect(canvasElement.textContent).toContain('1 caveat');
    await expect(canvasElement.textContent).toContain('4 of 10 types are partially harvested');
  },
};

/** Singular and plural are different sentences, and both are shipped. */
export const OneExternalStub: Story = {
  args: { summary: summary({ externalEntities: 1 }) },
  play: async ({ canvasElement }) => {
    await expect(canvasElement.textContent).toContain('1 related type is outside this scope');
  },
};

export const ManyExternalStubs: Story = {
  args: { summary: summary({ externalEntities: 6 }) },
  play: async ({ canvasElement }) => {
    await expect(canvasElement.textContent).toContain('6 related types are outside this scope');
  },
};

/** An endpoint id that could not be parsed at all: counted, never hidden. */
export const DroppedRelationships: Story = {
  args: { summary: summary({ droppedEdges: 2 }) },
  play: async ({ canvasElement }) => {
    await expect(canvasElement.textContent).toContain('2 relationships could not be drawn');
  },
};

/** The elk worker would not start, so the picture is on card 09's grid. */
export const LayoutFallback: Story = {
  args: { layout: 'fallback', layoutNote: 'worker failed to start' },
  play: async ({ canvasElement }) => {
    await expect(canvasElement.textContent).toContain('Automatic layout is unavailable');
    await expect(canvasElement.textContent).toContain('worker failed to start');
  },
};

/** `meta.notes` verbatim — the harvest's own account of what it could not see. */
export const HarvestNotes: Story = {
  args: {
    summary: summary({
      notes: [
        'No type hierarchy provider is available for TypeScript, so supertypes were inferred from syntax only.',
      ],
    }),
  },
};

/**
 * Everything at once. Five caveats, and the badge's tooltip is five sentences —
 * the count and the tooltip are derived from the same array, and this is the
 * story that says so.
 */
export const EveryCaveat: Story = {
  args: {
    summary: summary({
      partialEntities: 4,
      externalEntities: 3,
      droppedEdges: 1,
      notes: ['Associations were not resolved: harvest phase 3 did not run.'],
    }),
    layout: 'fallback',
    layoutNote: 'elk-worker.js could not be fetched',
  },
  play: async ({ canvasElement }) => {
    const badge = must(
      canvasElement.querySelector<HTMLElement>('span[title*="partially harvested"]'),
      'the caveat badge',
    );
    await expect(badge.textContent?.trim()).toBe('5 caveats');
    await expect(badge.title.split('\n')).toHaveLength(5);
  },
};

/**
 * Hovering the caveat badge. The tooltip itself is the browser's, so what is
 * assertable — and what actually matters — is that the element under the
 * pointer carries every caveat sentence, not just the one the strip has room
 * to show.
 */
export const CaveatTooltip: Story = {
  args: {
    summary: summary({ partialEntities: 2, externalEntities: 1 }),
  },
  play: async ({ canvasElement }) => {
    const badge = must(
      canvasElement.querySelector<HTMLElement>('span[title*="partially harvested"]'),
      'the caveat badge',
    );

    await userEvent.hover(badge);

    await waitFor(async () => {
      await expect(badge.title).toContain('2 of 10 types are partially harvested');
      await expect(badge.title).toContain('1 related type is outside this scope');
    });
    // The truncated strip beside the badge shows the first caveat and carries
    // the same tooltip, so hovering either tells the whole story.
    const strip = must(
      canvasElement.querySelector<HTMLElement>('span.truncate[title*="partially harvested"]'),
      'the caveat strip',
    );
    await expect(strip.title).toBe(badge.title);
  },
};

export const LightTheme: Story = {
  args: { summary: summary({ partialEntities: 2, externalEntities: 1 }) },
  parameters: { vscodeTheme: 'light' },
};

export const DarkTheme: Story = {
  args: { summary: summary({ partialEntities: 2, externalEntities: 1 }) },
  parameters: { vscodeTheme: 'dark' },
};
