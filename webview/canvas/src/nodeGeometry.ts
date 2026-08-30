/**
 * How big a canvas node is, and what text goes in its rows.
 *
 * ## Why the numbers live here rather than in a stylesheet
 *
 * elk needs a width and a height for every node *before* anything is rendered,
 * and svelte-flow needs the node box to match what elk was told or the edges
 * anchor to the wrong place. Measuring would mean render → measure → lay out →
 * re-render, with a visible reflow in the middle. So the box is *estimated*
 * from the text that will go in it ({@link estimateNodeSize}) and the component
 * is then pinned to exactly that size. Estimation errs on the generous side and
 * the member text truncates with an ellipsis, so a bad estimate is ugly, never
 * overlapping.
 *
 * ## One set of numbers, three consumers
 *
 * The same node is drawn three times over: by `components/EntityNode.svelte` in
 * the live canvas, by `./exportSvg.ts` in an exported picture, and — implicitly
 * — by elk, which is told the size the other two must agree on. Those numbers
 * used to be written out three times, and `exportSvg.ts` carried a comment
 * saying "deliberately the same numbers EntityNode.svelte uses", which is the
 * shape a drift bug takes before it happens. They are exported from here now
 * and all three read them.
 */

import type { MemberKind, SourceLocation, UmlMember, Visibility } from '../../../src/ir';

// ---------------------------------------------------------------------------
// The numbers
// ---------------------------------------------------------------------------

/** Legacy export kept for the placeholder grid fallback and its tests. */
export const NODE_WIDTH = 220;
export const NODE_HEIGHT = 72;

/** The name/kind row. Fixed: the header never wraps, it truncates. */
export const HEADER_HEIGHT = 34;
/** One member row, at the 11px type size the compartment uses. */
export const MEMBER_ROW_HEIGHT = 18;
/** Padding above and below the member list, together. */
export const COMPARTMENT_PADDING = 10;
/** Half of {@link COMPARTMENT_PADDING} — the compartment's own top inset. */
export const COMPARTMENT_TOP_PAD = COMPARTMENT_PADDING / 2;
/**
 * A 300-member class would otherwise be a 5,000px-tall node that dwarfs the
 * rest of the diagram and makes elk's layering meaningless. Past this many
 * members the compartment shows a "+N more" row; the full list is still one
 * click away in the source.
 */
export const MAX_VISIBLE_MEMBERS = 14;

export const NODE_MIN_WIDTH = 190;
export const NODE_MAX_WIDTH = 340;
/** Roughly the advance width of the 11px UI font. Deliberately a little wide. */
export const CHAR_WIDTH = 6.4;
/** Horizontal padding plus the visibility glyph and member-kind icon columns. */
export const MEMBER_CHROME = 46;
export const HEADER_CHROME = 34;

/**
 * Text inset inside a row. In the live node these are Tailwind's `px-2` (8px);
 * the header's is two pixels more because the collapse caret sits in front of
 * the name. An exported SVG has no Tailwind, so it positions from these.
 */
export const HEADER_TEXT_X = 10;
export const MEMBER_TEXT_X = 8;

export const GHOST_WIDTH = 170;
export const GHOST_HEIGHT = 44;

// ---------------------------------------------------------------------------
// Shapes
// ---------------------------------------------------------------------------

export interface XY {
  readonly x: number;
  readonly y: number;
}

export interface NodeSize {
  readonly width: number;
  readonly height: number;
}

/** One row of the members compartment. Flattened so the component stays dumb. */
export interface CanvasMember {
  readonly name: string;
  readonly kind: MemberKind;
  readonly detail?: string;
  /** Always present here; `'unknown'` where the server reported no modifier. */
  readonly visibility: Visibility;
  readonly isStatic: boolean;
  readonly isAbstract: boolean;
  readonly location: SourceLocation;
}

// ---------------------------------------------------------------------------
// Row text
// ---------------------------------------------------------------------------

/**
 * The detail as it attaches to the member's name — with a space, or without.
 *
 * A signature that opens with its parameter list (`(id: string): Loan`) or its
 * type parameters (`<U>(f: (t: T) => U): U[]`) is part of the same token run as
 * the name, so a space there would read as two things. A type annotation
 * (`: string`) or an initialiser (`= "active"`) is a separate phrase and keeps
 * its space. Same rule as the PlantUML emitter's `memberBody`
 * (src/render/plantuml/emit.ts), so a member reads identically in both
 * renderers; `detail` is display text either way and is never parsed.
 *
 * Returns `''` when there is no detail — the bare-name case tsserver produced
 * for every member before decisions/15.
 */
export function memberDetailSuffix(member: CanvasMember | UmlMember): string {
  const detail = member.detail;
  if (detail === undefined || detail === '') {
    return '';
  }
  return detail.startsWith('(') || detail.startsWith('<') ? detail : ` ${detail}`;
}

/**
 * The text a member row renders, used for sizing, for the row itself and for
 * its tooltip — one function, so the tooltip can never disagree with the row it
 * belongs to.
 */
export function memberLine(member: CanvasMember | UmlMember): string {
  return `${member.name}${memberDetailSuffix(member)}`;
}

// ---------------------------------------------------------------------------
// Size estimation
// ---------------------------------------------------------------------------

function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

/**
 * The box elk is told about and the component is pinned to.
 *
 * Height is exact arithmetic over fixed row heights. Width is an estimate from
 * character counts — generous, clamped, and backed by `text-overflow: ellipsis`
 * in the component so an under-estimate truncates rather than overflows.
 */
export function estimateNodeSize(data: {
  readonly name: string;
  readonly kind: string;
  readonly members: readonly CanvasMember[];
  readonly memberCount: number;
  readonly collapsed: boolean;
}): NodeSize {
  const rows = data.collapsed ? 0 : Math.max(1, data.members.length) + overflowRows(data);
  const height = HEADER_HEIGHT + (rows === 0 ? 0 : COMPARTMENT_PADDING + rows * MEMBER_ROW_HEIGHT);

  let widest = (data.name.length + data.kind.length) * CHAR_WIDTH + HEADER_CHROME;
  if (!data.collapsed) {
    for (const member of data.members) {
      widest = Math.max(widest, memberLine(member).length * CHAR_WIDTH + MEMBER_CHROME);
    }
  }

  return { width: Math.round(clamp(widest, NODE_MIN_WIDTH, NODE_MAX_WIDTH)), height };
}

/** The "+N more" row, when the compartment is showing fewer than were harvested. */
function overflowRows(data: {
  readonly members: readonly CanvasMember[];
  readonly memberCount: number;
}): number {
  return data.memberCount > data.members.length ? 1 : 0;
}

/** Ghost stubs are a fixed size: they carry a name and nothing else. */
export function estimateGhostSize(name: string): NodeSize {
  return {
    width: Math.round(clamp(name.length * CHAR_WIDTH + 48, GHOST_WIDTH, NODE_MAX_WIDTH)),
    height: GHOST_HEIGHT,
  };
}
