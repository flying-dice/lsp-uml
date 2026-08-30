/**
 * `EntityNode.svelte` — the UML class box, in every state `graph.ts` can hand it.
 *
 * The component is deliberately logic-thin, so these stories are mostly about
 * the *mapping tables* it renders through: the stereotype per `EntityKind`, the
 * visibility glyph per `Visibility` (with `unknown` rendering nothing — never
 * guess `public`), the member-kind glyph, the `+N more` truncation line, and
 * the completeness badge with one sentence per incomplete axis. Each of those
 * has a story, because each of them is a table a future edit can quietly break
 * without failing `svelte-check`.
 *
 * The four interaction stories at the end are the contract in
 * `features/canvas-interaction.feature`: header → reveal the declaration,
 * member row → reveal *that member's* line, chevron → collapse, `＋` → ask the
 * host to harvest. They assert the callback *arguments*, not just that
 * something fired — clicking `isbn` and revealing the class declaration would
 * otherwise pass.
 */

import type { Meta, StoryObj } from '@storybook/svelte';
import { expect, fn, userEvent, waitFor } from 'storybook/test';

import { COMPLETENESS_NONE } from '../../../../src/ir';
import type { UmlMember } from '../../../../src/ir';
import { MAX_VISIBLE_MEMBERS } from '../graph';
import CanvasStory from './CanvasStory.svelte';
import {
  BOOK,
  DOMAIN_URI,
  LOAN_STATUS,
  MEDIA,
  at,
  entity,
  member,
  model,
  partialCompleteness,
} from './fixtures';
import { expander, findOnlyNode, header, memberRow, memberRows, toggle } from './testing';

const meta = {
  title: 'Canvas/EntityNode',
  component: CanvasStory,
  args: {
    model: model([BOOK]),
    showTopBar: false,
    height: 340,
    onReveal: fn(),
    onSelect: fn(),
    onToggleCollapsed: fn(),
    onExpandEntity: fn(),
  },
  parameters: { chromatic: { disableSnapshot: false } },
} satisfies Meta<typeof CanvasStory>;

export default meta;
type Story = StoryObj<typeof meta>;

// ---------------------------------------------------------------------------
// Kinds — one story per EntityKind, because each maps to a different stereotype
// ---------------------------------------------------------------------------

/** A plain class: no stereotype at all. An unadorned box *is* a class in UML. */
export const ClassKind: Story = {};

/** `«interface»`, and the name in italics. */
export const InterfaceKind: Story = { args: { model: model([MEDIA]) } };

/** `«enumeration»`, with every member a `▪` enumMember row. */
export const EnumKind: Story = { args: { model: model([LOAN_STATUS]) } };

export const StructKind: Story = {
  args: {
    model: model([
      entity({
        name: 'LoanReceipt',
        kind: 'struct',
        members: [
          member('loanId', { kind: 'field', detail: ': string', visibility: 'public' }),
          member('issuedAt', { kind: 'field', detail: ': Date', visibility: 'public' }),
        ],
      }),
    ]),
  },
};

export const TraitKind: Story = {
  args: {
    model: model([
      entity({
        name: 'Loanable',
        kind: 'trait',
        members: [member('loanPeriodDays', { kind: 'method', detail: '(): number' })],
      }),
    ]),
  },
};

/**
 * `«type»` — what a server that reported a symbol we cannot classify gets. It
 * is honest rather than flattering: the box says "we do not know what this is".
 */
export const UnknownKind: Story = {
  args: {
    model: model([
      entity({
        name: 'OverdueReport',
        kind: 'unknown',
        members: [member('rows', { kind: 'field', detail: ': unknown[]' })],
      }),
    ]),
  },
};

// ---------------------------------------------------------------------------
// Member rendering
// ---------------------------------------------------------------------------

/**
 * All five visibility values at once. `unknown` renders **no glyph** — the row
 * is indented by the same 7px column so the names still line up.
 */
export const VisibilityGlyphs: Story = {
  args: {
    model: model([
      entity({
        name: 'Visibilities',
        members: [
          member('publicMethod', { visibility: 'public', detail: '(): void', line: 2 }),
          member('privateField', {
            kind: 'field',
            visibility: 'private',
            detail: ': string',
            line: 3,
          }),
          member('protectedProperty', {
            kind: 'property',
            visibility: 'protected',
            detail: ': number',
            line: 4,
          }),
          member('packageMethod', { visibility: 'package', detail: '(): void', line: 5 }),
          member('unreported', { visibility: 'unknown', detail: '(): void', line: 6 }),
        ],
      }),
    ]),
  },
  play: async ({ canvasElement }) => {
    const node = await findOnlyNode(canvasElement);
    const glyphOf = (name: string) =>
      memberRow(node, name).querySelector('.uml-visibility')?.textContent?.trim();

    await expect(glyphOf('publicMethod')).toBe('+');
    // ASCII hyphen, not U+2212: the same glyph the PlantUML emitter writes
    // (src/render/plantuml/emit.ts:308). The two tables had diverged — see the
    // TODO on VISIBILITY_GLYPHS in ../actions.ts.
    await expect(glyphOf('privateField')).toBe('-');
    await expect(glyphOf('protectedProperty')).toBe('#');
    await expect(glyphOf('packageMethod')).toBe('~');
    // The whole point: no glyph is invented for a server that reported none.
    await expect(glyphOf('unreported')).toBe('');
  },
};

/** One row per `MemberKind`, so the glyph table has a picture. */
export const MemberKindGlyphs: Story = {
  args: {
    model: model([
      entity({
        name: 'Kinds',
        members: [
          member('field', { kind: 'field', detail: ': string', line: 2 }),
          member('property', { kind: 'property', detail: ': number', line: 3 }),
          member('method', { kind: 'method', detail: '(): void', line: 4 }),
          member('constructor', { kind: 'constructor', detail: '(id: string)', line: 5 }),
          member('enumMember', { kind: 'enumMember', line: 6 }),
        ],
      }),
    ]),
  },
  play: async ({ canvasElement }) => {
    const node = await findOnlyNode(canvasElement);
    const glyphOf = (name: string) =>
      memberRow(node, name).querySelector('.uml-member-kind')?.textContent?.trim();

    await expect(glyphOf('field')).toBe('•');
    await expect(glyphOf('property')).toBe('◆');
    await expect(glyphOf('method')).toBe('ƒ');
    await expect(glyphOf('constructor')).toBe('⊙');
    await expect(glyphOf('enumMember')).toBe('▪');
  },
};

/** UML's two typographic modifiers: static is underlined, abstract is italic. */
export const StaticAndAbstractMembers: Story = {
  args: {
    model: model([
      entity({
        name: 'Modifiers',
        members: [
          member('instanceMethod', { visibility: 'public', detail: '(): void', line: 2 }),
          member('staticFactory', {
            visibility: 'public',
            detail: '(): Modifiers',
            isStatic: true,
            line: 3,
          }),
          member('abstractHook', {
            visibility: 'protected',
            detail: '(): void',
            isAbstract: true,
            line: 4,
          }),
          member('staticAbstract', {
            visibility: 'public',
            detail: '(): void',
            isStatic: true,
            isAbstract: true,
            line: 5,
          }),
        ],
      }),
    ]),
  },
  play: async ({ canvasElement }) => {
    const node = await findOnlyNode(canvasElement);
    // Addressed by class, not by span index: the name and its signature now sit
    // inside a shared truncation wrapper (EntityNode.svelte), and the modifiers
    // must land on the *name* alone — an italic return type is not UML.
    const nameSpan = (name: string) =>
      memberRow(node, name).querySelector<HTMLElement>('.uml-member-name');
    await expect(nameSpan('staticFactory')?.className).toContain('underline');
    await expect(nameSpan('abstractHook')?.className).toContain('italic');
    await expect(nameSpan('instanceMethod')?.className).not.toContain('underline');
  },
};

// ---------------------------------------------------------------------------
// Hover-derived signatures (card 29, decisions/15-hover-display-signatures.md)
// ---------------------------------------------------------------------------

/**
 * What `corpus/typescript` looks like now that the harvest layer fills empty
 * `DocumentSymbol.detail` from the hover provider. Every `detail` below is the
 * *real* cleaned output for that member, copied from
 * `src/harvest/hoverSignature.test.ts`'s captured tsserver fixtures.
 *
 * The assertion is the join rule: a signature that opens with `(` sits flush
 * against the name (`checkout(member: Member…`), an annotation keeps its space
 * (`item : MediaItem`), and an enum initialiser reads as one phrase
 * (`Active = "active"`). That rule lives in `graph.ts` and is shared with the
 * PlantUML emitter, so the two renderers cannot drift.
 */
export const HoverDerivedSignatures: Story = {
  args: {
    model: model([
      entity({
        name: 'LendingService',
        members: [
          member('catalog', { kind: 'property', detail: ': Catalog', line: 2 }),
          member('checkout', {
            kind: 'method',
            detail: '(member: Member, itemId: string, today: Date): Loan | undefined',
            line: 3,
          }),
          member('overdueFine', { kind: 'method', detail: '(daysOverdue: number): number', line: 4 }),
        ],
      }),
    ]),
  },
  play: async ({ canvasElement }) => {
    const node = await findOnlyNode(canvasElement);
    const text = (name: string) =>
      (memberRow(node, name).textContent ?? '').replace(/\s+/g, ' ').trim();

    await expect(text('checkout')).toContain(
      'checkout(member: Member, itemId: string, today: Date): Loan | undefined',
    );
    await expect(text('catalog')).toContain('catalog : Catalog');
  },
};

/** An enum constant's cleaned hover is an initialiser, and reads as one phrase. */
export const EnumMemberInitialisers: Story = {
  args: {
    model: model([
      entity({
        name: 'LoanStatus',
        kind: 'enum',
        members: [
          member('Active', { kind: 'enumMember', detail: '= "active"', line: 2 }),
          member('Overdue', { kind: 'enumMember', detail: '= "overdue"', line: 3 }),
          member('Returned', { kind: 'enumMember', detail: '= "returned"', line: 4 }),
        ],
      }),
    ]),
  },
  play: async ({ canvasElement }) => {
    const node = await findOnlyNode(canvasElement);
    const text = (memberRow(node, 'Active').textContent ?? '').replace(/\s+/g, ' ').trim();
    await expect(text).toContain('Active = "active"');
    // Not `Active : = "active"`, and not `Active= "active"`.
    await expect(text).not.toContain(': =');
  },
};

/**
 * The truncation contract for a signature wider than the 340px node clamp: the
 * row clips, and the **row's `title` carries the whole thing**. That tooltip is
 * the only place the full return type survives once a box is at max width, so
 * this story asserts the text is complete there — not merely that something was
 * truncated.
 */
export const LongSignatureTruncatesWithFullTooltip: Story = {
  args: {
    model: model([
      entity({
        name: 'Repository',
        members: [
          member('registerOverdueNotificationHandler', {
            kind: 'method',
            visibility: 'public',
            detail:
              '(handler: (loan: Loan, member: Member, daysOverdue: number) => Promise<void>, options?: DispatchOptions): Disposable',
            line: 2,
          }),
        ],
      }),
    ]),
  },
  play: async ({ canvasElement }) => {
    const node = await findOnlyNode(canvasElement);
    const row = memberRow(node, 'registerOverdueNotificationHandler');

    // The whole signature, name included, is in the tooltip.
    await expect(row.title).toContain(
      'registerOverdueNotificationHandler(handler: (loan: Loan, member: Member, ' +
        'daysOverdue: number) => Promise<void>, options?: DispatchOptions): Disposable',
    );

    // …and the visible run is one clipped element, so what is painted is a
    // prefix of that tooltip rather than two independently-clipped fragments.
    const clipped = row.querySelector<HTMLElement>('.uml-member-name')?.parentElement;
    await expect(clipped?.className).toContain('truncate');
    await expect(clipped?.scrollWidth ?? 0).toBeGreaterThan(clipped?.clientWidth ?? 0);
  },
};

/**
 * An abstract *class*. The IR has no entity-level `isAbstract`
 * (docs/11-canvas-architecture.md, "Not in the IR"), so the only thing that
 * says "abstract" here is the italic member — the box itself is drawn exactly
 * like a concrete class. This story exists to make that gap visible rather
 * than to celebrate it.
 */
export const AbstractClass: Story = {
  args: {
    model: model([
      entity({
        name: 'AbstractMedia',
        members: [
          member('id', { kind: 'field', visibility: 'protected', detail: ': string', line: 2 }),
          member('title', { visibility: 'public', detail: '(): string', isAbstract: true, line: 3 }),
          member('loanPeriodDays', {
            visibility: 'public',
            detail: '(): number',
            isAbstract: true,
            line: 4,
          }),
        ],
      }),
    ]),
  },
};

/** Past `MAX_VISIBLE_MEMBERS` the compartment summarises the tail. */
export const TruncatedMembers: Story = {
  args: {
    model: model([
      entity({
        name: 'BigCatalog',
        members: Array.from({ length: 22 }, (_unused, index): UmlMember => ({
          name: `field${index}`,
          kind: 'field',
          detail: ': string',
          visibility: 'private',
          location: at(DOMAIN_URI, index + 2),
        })),
      }),
    ]),
  },
  play: async ({ canvasElement }) => {
    const node = await findOnlyNode(canvasElement);
    await expect(memberRows(node)).toHaveLength(MAX_VISIBLE_MEMBERS);
    await expect(node.textContent).toContain(`+ ${22 - MAX_VISIBLE_MEMBERS} more`);
  },
};

/** An empty type we *did* fully harvest says "no members", not "not harvested". */
export const NoMembers: Story = {
  args: { model: model([entity({ name: 'Marker', kind: 'interface' })]) },
  play: async ({ canvasElement }) => {
    const node = await findOnlyNode(canvasElement);
    await expect(node.textContent).toContain('no members');
    await expect(node.textContent).not.toContain('no members harvested');
  },
};

/** …and one we could not harvest says so. The two are different apologies. */
export const NoMembersHarvested: Story = {
  args: {
    model: model([
      entity({ name: 'Opaque', completeness: partialCompleteness({ members: 'none' }) }),
    ]),
  },
  play: async ({ canvasElement }) => {
    const node = await findOnlyNode(canvasElement);
    await expect(node.textContent).toContain('no members harvested');
  },
};

/** A name wider than the 340px clamp truncates rather than overflowing. */
export const LongNameTruncates: Story = {
  args: {
    model: model([
      entity({
        name: 'OverdueLoanNotificationDispatchCoordinatorFactory',
        members: [
          member('dispatchAllPendingOverdueNotifications', {
            visibility: 'public',
            detail: '(today: Date, options: DispatchOptions): Promise<void>',
            line: 2,
          }),
        ],
      }),
    ]),
  },
};

// ---------------------------------------------------------------------------
// Completeness badge
// ---------------------------------------------------------------------------

/** Fully harvested: no badge at all. The absence is the assertion. */
export const CompletenessFull: Story = {
  play: async ({ canvasElement }) => {
    const node = await findOnlyNode(canvasElement);
    await expect(node.textContent).not.toContain('partial');
  },
};

export const CompletenessPartialMembers: Story = {
  args: {
    model: model([
      { ...BOOK, completeness: partialCompleteness({ members: 'partial' }) },
    ]),
  },
  play: async ({ canvasElement }) => {
    const node = await findOnlyNode(canvasElement);
    const badge = node.querySelector('[title]');
    await expect(node.textContent).toContain('partial');
    await expect(
      node.querySelector('span[title*="members were harvested"]')?.textContent,
    ).toContain('partial');
    await expect(badge).not.toBeNull();
  },
};

export const CompletenessNoInheritance: Story = {
  args: {
    model: model([{ ...BOOK, completeness: partialCompleteness({ inheritance: 'none' }) }]),
  },
  play: async ({ canvasElement }) => {
    const node = await findOnlyNode(canvasElement);
    const badge = node.querySelector<HTMLElement>(
      'span[title="Supertypes and implemented interfaces were not resolved."]',
    );
    await expect(badge).not.toBeNull();
  },
};

/**
 * Nothing resolved on any axis: the tooltip is three sentences, one per axis,
 * rather than the word "partial" repeated.
 */
export const CompletenessNone: Story = {
  args: { model: model([{ ...BOOK, completeness: COMPLETENESS_NONE }]) },
  play: async ({ canvasElement }) => {
    const node = await findOnlyNode(canvasElement);
    const badge = node.querySelector<HTMLElement>('span[title*="Members were not harvested"]');
    await expect(badge).not.toBeNull();
    await expect((badge?.title ?? '').split('\n')).toHaveLength(3);
  },
};

// ---------------------------------------------------------------------------
// Collapse
// ---------------------------------------------------------------------------

/** Collapsed on arrival — the state persisted through `collapsedEntityIds`. */
export const Collapsed: Story = {
  args: { model: model([BOOK]), collapsed: [BOOK.id] },
  play: async ({ canvasElement }) => {
    const node = await findOnlyNode(canvasElement);
    await expect(node.dataset['collapsed']).toBe('true');
    await expect(node.querySelector('.uml-members')).toBeNull();
    await expect(toggle(node).getAttribute('aria-expanded')).toBe('false');
  },
};

// ---------------------------------------------------------------------------
// Interactions
// ---------------------------------------------------------------------------

/** Clicking the header reveals the *type's* declaration and selects the node. */
export const HeaderClickRevealsDeclaration: Story = {
  play: async ({ canvasElement, args }) => {
    const node = await findOnlyNode(canvasElement);
    await userEvent.click(header(node));

    await expect(args.onSelect).toHaveBeenCalledWith(BOOK.id);
    await expect(args.onReveal).toHaveBeenCalledWith(BOOK.location);
  },
};

/**
 * Clicking a member row reveals *that member's* line — the assertion that
 * separates working code from a component that reveals the class for every row.
 */
export const MemberClickRevealsMemberLine: Story = {
  play: async ({ canvasElement, args }) => {
    const node = await findOnlyNode(canvasElement);
    const isbn = BOOK.members.find((each) => each.name === 'isbn');
    await expect(isbn).toBeDefined();

    await userEvent.click(memberRow(node, 'isbn'));

    await expect(args.onReveal).toHaveBeenCalledWith(isbn?.location);
    await expect(args.onSelect).toHaveBeenCalledWith(BOOK.id);
    // The header handler must not also have fired: every handler stops
    // propagation, or "collapse" would double as "go to source".
    await expect(args.onReveal).toHaveBeenCalledTimes(1);
  },
};

/** The chevron hides the compartment and reports the change for persistence. */
export const CollapseTogglesCompartment: Story = {
  play: async ({ canvasElement, args }) => {
    const node = await findOnlyNode(canvasElement);
    await expect(node.querySelector('.uml-members')).not.toBeNull();

    await userEvent.click(toggle(node));

    await expect(args.onToggleCollapsed).toHaveBeenCalledWith(BOOK.id);
    const collapsedNode = await findOnlyNode(canvasElement);
    await waitFor(async () => {
      await expect(collapsedNode.dataset['collapsed']).toBe('true');
      await expect(collapsedNode.querySelector('.uml-members')).toBeNull();
    });
    // Collapsing is not "go to source": nothing was revealed.
    await expect(args.onReveal).not.toHaveBeenCalled();

    // …and it toggles back.
    await userEvent.click(toggle(await findOnlyNode(canvasElement)));
    await waitFor(async () => {
      const expanded = await findOnlyNode(canvasElement);
      await expect(expanded.querySelector('.uml-members')).not.toBeNull();
    });
    await expect(args.onToggleCollapsed).toHaveBeenCalledTimes(2);
  },
};

/** `＋` asks the host to harvest this type's file — an entity id, nothing more. */
export const ExpandAffordanceRequestsHarvest: Story = {
  play: async ({ canvasElement, args }) => {
    const node = await findOnlyNode(canvasElement);
    await userEvent.click(expander(node));

    await expect(args.onExpandEntity).toHaveBeenCalledWith(BOOK.id);
    await expect(args.onReveal).not.toHaveBeenCalled();
  },
};

// ---------------------------------------------------------------------------
// Themes
// ---------------------------------------------------------------------------

export const LightTheme: Story = {
  args: { model: model([BOOK]), colorMode: 'light' },
  parameters: { vscodeTheme: 'light' },
};

export const DarkTheme: Story = {
  args: { model: model([BOOK]), colorMode: 'dark' },
  parameters: { vscodeTheme: 'dark' },
};
