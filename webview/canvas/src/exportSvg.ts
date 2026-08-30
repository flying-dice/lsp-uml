/**
 * The canvas, as a standalone SVG file (boards/project-backlog/11,
 * features/export.feature — "the exported image preserves the canvas layout as
 * displayed").
 *
 * ## Why this is a serializer and not a screenshot
 *
 * svelte-flow draws its nodes as **HTML**, not SVG. There are two ways to get
 * that into a file and only one of them survives contact with reality:
 *
 * 1. **Wrap the live DOM in `<foreignObject>`** (what `html-to-image` and
 *    friends do). It is a dozen lines and it produces an SVG that renders
 *    correctly in exactly one place: a browser that has the page's stylesheet.
 *    Everything the canvas draws is Tailwind utility classes resolving
 *    `--vscode-*` custom properties, so the styles have to be inlined by
 *    walking `getComputedStyle` over every element; web fonts have to be
 *    embedded; and even then Inkscape, librsvg, GitHub's SVG sanitiser and most
 *    documentation pipelines either ignore `foreignObject` outright or render
 *    it as a blank rectangle. An "SVG export" that only opens in Chrome is not
 *    an export.
 * 2. **Draw the same picture from the same data** — this module. The compartment
 *    boxes are already fully described by `EntityNodeData` (name, stereotype,
 *    member rows, sizes — all computed in `./graph.ts`, none of it measured
 *    from the DOM), and the positions are whatever the layout and the user's
 *    dragging left them at. So the export is `(graph, positions) → SVG` with no
 *    DOM in the loop at all, which makes it a pure function, unit-testable
 *    under bare vitest, and portable to any renderer that can read plain SVG.
 *
 * **The honest cost of choice 2**: this is a second implementation of how a UML
 * box looks, and it *will* drift from `EntityNode.svelte` if someone restyles
 * the node and forgets this file. It is not pixel-identical today either —
 * hover chrome, the collapse caret, the `＋` expand button and the selection
 * ring are deliberately absent (they are interaction affordances, not the
 * diagram), and text is truncated by character-width arithmetic rather than by
 * the browser's `text-overflow`. What it *is* faithful to is everything the
 * spec asks for: the same entities, the same members, the same edges, the same
 * arrowheads, the same layout, and the same caveats.
 *
 * ## Colours
 *
 * An exported file has no `--vscode-*` variables, so every colour is resolved
 * to a literal here. {@link defaultPalette} is the fallback pair of palettes;
 * `App.svelte` overlays whatever it can read out of the live theme, so an
 * export made in a light theme is a light picture and one made in a dark theme
 * is a dark picture.
 */

import type { CanvasThemeKind } from '../../../src/canvasBridge/protocol';
// The same vocabulary tables the live node renders from, deliberately reused
// rather than restated: a glyph that changes must change in both pictures.
import { KIND_STEREOTYPES, MEMBER_GLYPHS, VISIBILITY_GLYPHS } from './actions';
import type {
  CanvasEdge,
  CanvasGraph,
  CanvasNode,
  EntityNodeData,
  GhostNodeData,
  XY,
} from './graph';
import { DASHED_KINDS } from './graph';
// ---------------------------------------------------------------------------
// Geometry
//
// Imported, not restated. These six numbers used to be written out again here
// under a comment reading "deliberately the same numbers EntityNode.svelte
// uses" — which is what a drift bug looks like the day before it happens. The
// same node is drawn three times (the live component, this exporter, and elk,
// which is told the size the other two must match), so the numbers live in one
// place: ./nodeGeometry.ts.
// ---------------------------------------------------------------------------
import {
  CHAR_WIDTH,
  COMPARTMENT_TOP_PAD,
  HEADER_HEIGHT,
  HEADER_TEXT_X,
  MEMBER_ROW_HEIGHT,
  MEMBER_TEXT_X,
} from './nodeGeometry';

// --- this exporter's own chrome, which has no counterpart in the live canvas -

const PADDING = 28;
const TITLE_HEIGHT = 30;
const LEGEND_LINE_HEIGHT = 16;
const LEGEND_TOP_GAP = 18;
const CORNER = 4;

const FONT_STACK = `'Segoe UI', system-ui, -apple-system, 'Helvetica Neue', Arial, sans-serif`;

// ---------------------------------------------------------------------------
// Palette
// ---------------------------------------------------------------------------

export interface ExportPalette {
  readonly background: string;
  readonly nodeFill: string;
  readonly nodeStroke: string;
  readonly separator: string;
  readonly text: string;
  readonly mutedText: string;
  readonly edge: string;
  readonly warningFill: string;
  readonly warningText: string;
}

const DARK_PALETTE: ExportPalette = {
  background: '#1f1f1f',
  nodeFill: '#252526',
  nodeStroke: '#454545',
  separator: '#454545',
  text: '#cccccc',
  mutedText: '#9d9d9d',
  edge: '#9d9d9d',
  warningFill: '#4d3800',
  warningText: '#cca700',
};

const LIGHT_PALETTE: ExportPalette = {
  background: '#ffffff',
  nodeFill: '#f3f3f3',
  nodeStroke: '#c8c8c8',
  separator: '#c8c8c8',
  text: '#1f1f1f',
  mutedText: '#616161',
  edge: '#616161',
  warningFill: '#fff4ce',
  warningText: '#7a5c00',
};

export function defaultPalette(theme: CanvasThemeKind): ExportPalette {
  return theme === 'light' || theme === 'high-contrast-light' ? LIGHT_PALETTE : DARK_PALETTE;
}

/**
 * Which `@theme` token stands behind each exported colour (webview/canvas/src/app.css).
 * Kept as data so the resolution below is one loop rather than nine lookups.
 */
export const PALETTE_TOKENS: Readonly<Record<keyof ExportPalette, string | undefined>> = {
  background: '--color-background',
  nodeFill: '--color-card',
  nodeStroke: '--color-border',
  separator: '--color-border',
  text: '--color-foreground',
  mutedText: '--color-muted-foreground',
  edge: '--color-muted-foreground',
  // No VS Code token maps cleanly to a warning *background*; the literal stays.
  warningFill: undefined,
  warningText: '--color-warning',
};

/**
 * Resolve the palette against the theme actually on screen.
 *
 * `read` is `getComputedStyle(element).getPropertyValue`, injected rather than
 * reached for so this stays pure and testable. Anything blank falls back to
 * {@link defaultPalette} — `getPropertyValue` answers `''` for a variable that
 * is not set, and an empty `fill` paints black.
 */
export function resolvePalette(
  theme: CanvasThemeKind,
  read: (token: string) => string | undefined,
): ExportPalette {
  const base = defaultPalette(theme);
  const resolved: Record<string, string> = { ...base };
  for (const [key, token] of Object.entries(PALETTE_TOKENS)) {
    if (token === undefined) {
      continue;
    }
    const value = read(token);
    if (typeof value === 'string' && value.trim() !== '') {
      resolved[key] = value.trim();
    }
  }
  return resolved as unknown as ExportPalette;
}

// ---------------------------------------------------------------------------
// Text helpers
// ---------------------------------------------------------------------------

/** XML text/attribute escaping. `'` and `"` included — both appear in attributes. */
export function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * SVG has no `text-overflow`, so an over-long member line would run out of its
 * box and over the next node. Truncation is arithmetic on the same character
 * width `estimateNodeSize` used to pick the box, which keeps the two consistent
 * — an under-estimate there shows as an ellipsis here rather than as overlap.
 */
export function truncateToWidth(text: string, availablePx: number, charWidth = CHAR_WIDTH): string {
  const max = Math.floor(availablePx / charWidth);
  if (max <= 0) {
    return '';
  }
  if (text.length <= max) {
    return text;
  }
  if (max === 1) {
    return '…';
  }
  return `${text.slice(0, max - 1)}…`;
}

function textEl(
  x: number,
  y: number,
  value: string,
  attributes: Readonly<Record<string, string | number>>,
): string {
  const attrs = Object.entries(attributes)
    .map(([name, item]) => ` ${name}="${escapeXml(String(item))}"`)
    .join('');
  return `<text x="${round(x)}" y="${round(y)}"${attrs}>${escapeXml(value)}</text>`;
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

// ---------------------------------------------------------------------------
// Edges
// ---------------------------------------------------------------------------

interface Box {
  readonly position: XY;
  readonly width: number;
  readonly height: number;
}

/**
 * Where a handle sits on a box. Handle ids are `s-top` / `t-bottom` / … as
 * `chooseHandles` assigns them (./graph.ts), so the side is the tail.
 */
export function handlePoint(box: Box, handle: string): XY {
  const side = handle.slice(handle.indexOf('-') + 1);
  const { x, y } = box.position;
  switch (side) {
    case 'top':
      return { x: x + box.width / 2, y };
    case 'bottom':
      return { x: x + box.width / 2, y: y + box.height };
    case 'left':
      return { x, y: y + box.height / 2 };
    default:
      return { x: x + box.width, y: y + box.height / 2 };
  }
}

/**
 * An orthogonal step between two handles, the shape svelte-flow's `smoothstep`
 * draws — minus its rounded corners, which are decoration a static export does
 * not need and which would cost a bezier per bend for no legibility.
 */
export function stepPath(from: XY, to: XY, vertical: boolean): string {
  if (vertical) {
    const mid = (from.y + to.y) / 2;
    return `M ${round(from.x)} ${round(from.y)} L ${round(from.x)} ${round(mid)} L ${round(to.x)} ${round(mid)} L ${round(to.x)} ${round(to.y)}`;
  }
  const mid = (from.x + to.x) / 2;
  return `M ${round(from.x)} ${round(from.y)} L ${round(mid)} ${round(from.y)} L ${round(mid)} ${round(to.y)} L ${round(to.x)} ${round(to.y)}`;
}

function markers(palette: ExportPalette): string {
  return `<defs>
<marker id="uml-triangle" viewBox="0 0 14 12" refX="13" refY="6" markerWidth="14" markerHeight="12" markerUnits="userSpaceOnUse" orient="auto-start-reverse">
<path d="M 1 1 L 13 6 L 1 11 Z" fill="${palette.background}" stroke="${palette.edge}" stroke-width="1.25" stroke-linejoin="miter" />
</marker>
<marker id="uml-open-arrow" viewBox="0 0 12 12" refX="11" refY="6" markerWidth="12" markerHeight="12" markerUnits="userSpaceOnUse" orient="auto-start-reverse">
<path d="M 2 1 L 11 6 L 2 11" fill="none" stroke="${palette.edge}" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round" />
</marker>
</defs>`;
}

function renderEdge(edge: CanvasEdge, byId: ReadonlyMap<string, CanvasNode>, palette: ExportPalette): string {
  const source = byId.get(edge.source);
  const target = byId.get(edge.target);
  if (source === undefined || target === undefined) {
    return '';
  }
  const from = handlePoint(source, edge.sourceHandle);
  const to = handlePoint(target, edge.targetHandle);
  const vertical = edge.sourceHandle.endsWith('top') || edge.sourceHandle.endsWith('bottom');
  const dash = DASHED_KINDS.includes(edge.kind) ? ' stroke-dasharray="6 4"' : '';
  return (
    `<path d="${stepPath(from, to, vertical)}" fill="none" stroke="${palette.edge}" stroke-width="1.25"${dash}` +
    ` marker-end="url(#${escapeXml(edge.markerEnd)})" />`
  );
}

// ---------------------------------------------------------------------------
// Nodes
// ---------------------------------------------------------------------------

function renderEntity(node: CanvasNode, data: EntityNodeData, palette: ExportPalette): string {
  const { x, y } = node.position;
  const { width, height } = node;
  const stereotype = KIND_STEREOTYPES[data.kind] ?? '';
  const parts: string[] = [];

  parts.push(
    `<rect x="${round(x)}" y="${round(y)}" width="${round(width)}" height="${round(height)}" rx="${CORNER}" ry="${CORNER}" fill="${palette.nodeFill}" stroke="${palette.nodeStroke}" stroke-width="1" />`,
  );
  // No header band: the live node does not have one either — the header is the
  // card's own background, separated from the members by a rule.

  // The partial badge (features/export.feature: the degradation notice travels
  // with the picture, not just with the summary at the bottom).
  const badgeWidth = 44;
  const nameSpace = width - HEADER_TEXT_X - 8 - (data.partial ? badgeWidth + 6 : 0);
  if (data.partial) {
    const bx = x + width - 8 - badgeWidth;
    parts.push(
      `<rect x="${round(bx)}" y="${round(y + 9)}" width="${badgeWidth}" height="16" rx="8" ry="8" fill="${palette.warningFill}" />`,
    );
    parts.push(
      textEl(bx + badgeWidth / 2, y + 20.5, 'partial', {
        'font-size': 9,
        'text-anchor': 'middle',
        fill: palette.warningText,
      }),
    );
  }

  if (stereotype !== '') {
    parts.push(
      textEl(x + HEADER_TEXT_X, y + 13, truncateToWidth(stereotype, nameSpace, 5.2), {
        'font-size': 9,
        fill: palette.mutedText,
      }),
    );
    parts.push(
      textEl(x + HEADER_TEXT_X, y + 26, truncateToWidth(data.name, nameSpace, 7), {
        'font-size': 12,
        'font-weight': 600,
        'font-style': data.kind === 'interface' ? 'italic' : 'normal',
        fill: palette.text,
      }),
    );
  } else {
    parts.push(
      textEl(x + HEADER_TEXT_X, y + 21, truncateToWidth(data.name, nameSpace, 7), {
        'font-size': 12,
        'font-weight': 600,
        fill: palette.text,
      }),
    );
  }

  if (data.collapsed) {
    return parts.join('\n');
  }

  parts.push(
    `<line x1="${round(x)}" y1="${round(y + HEADER_HEIGHT)}" x2="${round(x + width)}" y2="${round(y + HEADER_HEIGHT)}" stroke="${palette.separator}" stroke-width="1" />`,
  );

  let row = y + HEADER_HEIGHT + COMPARTMENT_TOP_PAD;
  const baseline = (top: number): number => top + 13;
  const nameX = x + MEMBER_TEXT_X + 24;
  const available = width - (MEMBER_TEXT_X + 24) - 6;

  for (const member of data.members) {
    parts.push(
      textEl(x + MEMBER_TEXT_X + 3.5, baseline(row), VISIBILITY_GLYPHS[member.visibility] ?? '', {
        'font-size': 11,
        'text-anchor': 'middle',
        fill: palette.mutedText,
      }),
    );
    parts.push(
      textEl(x + MEMBER_TEXT_X + 15.5, baseline(row), MEMBER_GLYPHS[member.kind] ?? '•', {
        'font-size': 11,
        'text-anchor': 'middle',
        fill: palette.mutedText,
      }),
    );
    const detail = member.detail === undefined || member.detail === '' ? '' : ` ${member.detail}`;
    parts.push(
      textEl(nameX, baseline(row), truncateToWidth(`${member.name}${detail}`, available), {
        'font-size': 11,
        'font-style': member.isAbstract ? 'italic' : 'normal',
        'text-decoration': member.isStatic ? 'underline' : 'none',
        fill: palette.text,
      }),
    );
    row += MEMBER_ROW_HEIGHT;
  }

  const hidden = data.memberCount - data.visibleMembers;
  if (hidden > 0) {
    parts.push(
      textEl(x + MEMBER_TEXT_X, baseline(row), `+ ${hidden} more`, {
        'font-size': 11,
        fill: palette.mutedText,
      }),
    );
  } else if (data.members.length === 0) {
    parts.push(
      textEl(
        x + MEMBER_TEXT_X,
        baseline(row),
        data.partialReasons.length > 0 ? 'no members harvested' : 'no members',
        { 'font-size': 11, fill: palette.mutedText },
      ),
    );
  }

  return parts.join('\n');
}

function renderGhost(node: CanvasNode, data: GhostNodeData, palette: ExportPalette): string {
  const { x, y } = node.position;
  const { width, height } = node;
  return [
    `<rect x="${round(x)}" y="${round(y)}" width="${round(width)}" height="${round(height)}" rx="${CORNER}" ry="${CORNER}" fill="${palette.background}" stroke="${palette.nodeStroke}" stroke-width="1" stroke-dasharray="4 3" />`,
    textEl(x + 10, y + 17, '«external»', { 'font-size': 9, fill: palette.mutedText }),
    textEl(x + 10, y + 32, truncateToWidth(data.name, width - 20, 7), {
      'font-size': 12,
      'font-weight': 600,
      fill: palette.mutedText,
    }),
  ].join('\n');
}

// ---------------------------------------------------------------------------
// The document
// ---------------------------------------------------------------------------

export interface RenderGraphSvgOptions {
  /** The diagram title, drawn along the top. */
  readonly title: string;
  readonly palette: ExportPalette;
}

/**
 * The caveat block (features/export.feature: "the degradation notice is
 * included so the export is not mistaken for a complete picture").
 *
 * The PlantUML emitter already writes `model.meta.notes` into the picture
 * (src/render/plantuml/emit.ts), so its exports carry them for free. The canvas
 * shows them in a top bar that is chrome, not diagram — so the export has to
 * draw its own, and it does so unconditionally whenever anything is partial.
 */
export function completenessLines(graph: CanvasGraph): readonly string[] {
  const { summary } = graph;
  const lines: string[] = [];
  if (summary.partialEntities > 0) {
    lines.push(
      `${summary.partialEntities} of ${summary.entities} type${summary.entities === 1 ? '' : 's'} ` +
        'could only be harvested in part — badged “partial” above.',
    );
  }
  if (summary.externalEntities > 0) {
    lines.push(
      `${summary.externalEntities} related type${summary.externalEntities === 1 ? '' : 's'} ` +
        'outside the harvested scope are shown as «external» stubs.',
    );
  }
  if (summary.droppedEdges > 0) {
    lines.push(
      `${summary.droppedEdges} relationship${summary.droppedEdges === 1 ? '' : 's'} could not be drawn.`,
    );
  }
  for (const note of summary.notes) {
    lines.push(note);
  }
  return lines;
}

/** True when the export must carry the "this is not the whole picture" block. */
export function isPartialExport(graph: CanvasGraph): boolean {
  return completenessLines(graph).length > 0;
}

/**
 * `graph` must already carry the positions the user is looking at — call
 * `positionGraph(graph, positions)` with svelte-flow's live node positions
 * first, so a dragged node exports where it was dragged to.
 */
export function renderGraphSvg(graph: CanvasGraph, options: RenderGraphSvgOptions): string {
  const { palette } = options;
  const nodes = graph.nodes;

  let minX = 0;
  let minY = 0;
  let maxX = 0;
  let maxY = 0;
  if (nodes.length > 0) {
    minX = Number.POSITIVE_INFINITY;
    minY = Number.POSITIVE_INFINITY;
    maxX = Number.NEGATIVE_INFINITY;
    maxY = Number.NEGATIVE_INFINITY;
    for (const node of nodes) {
      minX = Math.min(minX, node.position.x);
      minY = Math.min(minY, node.position.y);
      maxX = Math.max(maxX, node.position.x + node.width);
      maxY = Math.max(maxY, node.position.y + node.height);
    }
  }

  const graphWidth = Math.max(1, maxX - minX);
  const graphHeight = Math.max(1, maxY - minY);
  const caveats = completenessLines(graph);
  const legendHeight =
    caveats.length === 0 ? 0 : LEGEND_TOP_GAP + (caveats.length + 1) * LEGEND_LINE_HEIGHT;

  const legendTextWidth =
    caveats.length === 0
      ? 0
      : Math.max(...caveats.map((line) => line.length)) * 6 + 20;
  const titleWidth = options.title.length * 8 + 20;
  const width = Math.ceil(Math.max(graphWidth, legendTextWidth, titleWidth) + PADDING * 2);
  const height = Math.ceil(graphHeight + PADDING * 2 + TITLE_HEIGHT + legendHeight);

  // Graph space → document space: shift so the top-left node sits at the
  // padding, under the title.
  const offsetX = PADDING - minX;
  const offsetY = PADDING + TITLE_HEIGHT - minY;

  const byId = new Map(nodes.map((node) => [node.id, node]));

  const body: string[] = [];
  body.push(`<g transform="translate(${round(offsetX)}, ${round(offsetY)})">`);
  for (const edge of graph.edges) {
    const rendered = renderEdge(edge, byId, palette);
    if (rendered !== '') {
      body.push(rendered);
    }
  }
  for (const node of nodes) {
    body.push(
      node.type === 'ghost'
        ? renderGhost(node, node.data, palette)
        : renderEntity(node, node.data, palette),
    );
  }
  body.push('</g>');

  const legend: string[] = [];
  if (caveats.length > 0) {
    let ly = PADDING + TITLE_HEIGHT + graphHeight + LEGEND_TOP_GAP + 12;
    legend.push(
      textEl(PADDING, ly, 'Partial data — this diagram is not a complete picture:', {
        'font-size': 11,
        'font-weight': 600,
        fill: palette.warningText,
      }),
    );
    for (const line of caveats) {
      ly += LEGEND_LINE_HEIGHT;
      legend.push(
        textEl(PADDING, ly, `• ${line}`, { 'font-size': 11, fill: palette.mutedText }),
      );
    }
  }

  return `<?xml version="1.0" encoding="UTF-8" standalone="no"?>
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="${FONT_STACK}">
<title>${escapeXml(options.title)}</title>
${markers(palette)}
<rect x="0" y="0" width="${width}" height="${height}" fill="${palette.background}" />
${textEl(PADDING, PADDING - 6, options.title, { 'font-size': 14, 'font-weight': 600, fill: palette.text })}
${body.join('\n')}
${legend.join('\n')}
</svg>
`;
}
