import { describe, expect, it } from 'vitest';

import {
  COMPLETENESS_FULL,
  COMPLETENESS_NONE,
  createModel,
  makeEntityId,
} from '../../../src/ir';
import type { Completeness, UmlEntity, UmlMember, UmlModel, UmlRelationship } from '../../../src/ir';
import {
  completenessLines,
  defaultPalette,
  escapeXml,
  handlePoint,
  isPartialExport,
  renderGraphSvg,
  resolvePalette,
  stepPath,
  truncateToWidth,
} from './exportSvg';
import { buildGraph, positionGraph } from './graph';
import type { CanvasGraph } from './graph';

const URI = 'file:///work/src/library.ts';
const ELSEWHERE = 'file:///work/src/people.ts';

function at(line: number) {
  return { uri: URI, range: { start: { line, character: 0 }, end: { line, character: 8 } } };
}

function member(name: string, overrides: Partial<UmlMember> = {}): UmlMember {
  return { name, kind: 'method', location: at(3), ...overrides };
}

function entity(
  name: string,
  completeness: Completeness = COMPLETENESS_FULL,
  members: readonly UmlMember[] = [],
  kind: UmlEntity['kind'] = 'class',
): UmlEntity {
  return {
    id: makeEntityId(URI, name),
    name,
    qualifiedName: name,
    kind,
    members,
    location: at(1),
    completeness,
  };
}

function model(
  entities: readonly UmlEntity[],
  relationships: readonly UmlRelationship[] = [],
  notes?: readonly string[],
): UmlModel {
  return createModel({
    entities,
    relationships,
    meta: { generatedAt: '2026-08-30T00:00:00.000Z', ...(notes ? { notes } : {}) },
  });
}

/** A laid-out graph: two classes, one inheritance edge, at known positions. */
function laidOut(overrides: { notes?: readonly string[] } = {}): CanvasGraph {
  const graph = buildGraph(
    model(
      [
        entity('Book', COMPLETENESS_FULL, [member('checkout', { visibility: 'public' })]),
        entity('Media', COMPLETENESS_FULL, []),
      ],
      [{ kind: 'inheritance', from: makeEntityId(URI, 'Book'), to: makeEntityId(URI, 'Media') }],
      overrides.notes,
    ),
  );
  return positionGraph(graph, {
    [makeEntityId(URI, 'Book')]: { x: 0, y: 200 },
    [makeEntityId(URI, 'Media')]: { x: 20, y: 0 },
  });
}

const PALETTE = defaultPalette('dark');

function svg(graph: CanvasGraph, title = 'Canvas — library.ts'): string {
  return renderGraphSvg(graph, { title, palette: PALETTE });
}

// ---------------------------------------------------------------------------

describe('escapeXml', () => {
  it('escapes everything that would break markup or an attribute', () => {
    expect(escapeXml(`<a href="x">& 'y'</a>`)).toBe(
      '&lt;a href=&quot;x&quot;&gt;&amp; &apos;y&apos;&lt;/a&gt;',
    );
  });
});

describe('truncateToWidth', () => {
  it('leaves text that fits alone', () => {
    expect(truncateToWidth('checkout', 200)).toBe('checkout');
  });

  it('ellipsises text that does not, so it cannot run over the next node', () => {
    // SVG has no text-overflow; without this a long signature would draw
    // straight across its neighbour.
    const truncated = truncateToWidth('aVeryLongMemberNameIndeed', 40, 6.4);
    expect(truncated.endsWith('…')).toBe(true);
    expect(truncated.length).toBeLessThan('aVeryLongMemberNameIndeed'.length);
  });

  it('degrades to nothing rather than overflowing a zero-width box', () => {
    expect(truncateToWidth('abc', 0)).toBe('');
    expect(truncateToWidth('abc', 6.4)).toBe('…');
  });
});

describe('handlePoint', () => {
  const box = { position: { x: 10, y: 20 }, width: 100, height: 40 };

  it('maps each handle id onto the right side of the box', () => {
    expect(handlePoint(box, 's-top')).toEqual({ x: 60, y: 20 });
    expect(handlePoint(box, 't-bottom')).toEqual({ x: 60, y: 60 });
    expect(handlePoint(box, 's-left')).toEqual({ x: 10, y: 40 });
    expect(handlePoint(box, 't-right')).toEqual({ x: 110, y: 40 });
  });
});

describe('stepPath', () => {
  it('bends once vertically and once horizontally, like smoothstep without the curves', () => {
    expect(stepPath({ x: 0, y: 0 }, { x: 40, y: 100 }, true)).toBe('M 0 0 L 0 50 L 40 50 L 40 100');
    expect(stepPath({ x: 0, y: 0 }, { x: 100, y: 40 }, false)).toBe(
      'M 0 0 L 50 0 L 50 40 L 100 40',
    );
  });
});

describe('resolvePalette', () => {
  it('prefers the live theme values it can read', () => {
    const palette = resolvePalette('dark', (token) =>
      token === '--color-background' ? ' rgb(1, 2, 3) ' : '',
    );
    expect(palette.background).toBe('rgb(1, 2, 3)');
    // Everything unreadable falls back — an empty `fill` would paint black.
    expect(palette.text).toBe(defaultPalette('dark').text);
  });

  it('picks the light palette for the two light theme kinds', () => {
    const read = () => '';
    expect(resolvePalette('light', read)).toEqual(defaultPalette('light'));
    expect(resolvePalette('high-contrast-light', read)).toEqual(defaultPalette('light'));
    expect(resolvePalette('high-contrast', read)).toEqual(defaultPalette('dark'));
  });
});

describe('renderGraphSvg', () => {
  it('is a standalone SVG document with no HTML in it', () => {
    const document = svg(laidOut());
    expect(document.startsWith('<?xml version="1.0"')).toBe(true);
    expect(document).toContain('xmlns="http://www.w3.org/2000/svg"');
    // The whole reason this module exists: a foreignObject export only renders
    // in a browser that has the page's stylesheet. See the module header.
    expect(document).not.toContain('foreignObject');
    expect(document).not.toContain('var(--');
  });

  it('draws every entity, with its name and its members', () => {
    const document = svg(laidOut());
    expect(document).toContain('>Book<');
    expect(document).toContain('>Media<');
    expect(document).toContain('>checkout<');
    // A class carries no stereotype — an unadorned box *is* a class in UML.
    expect(document).not.toContain('«interface»');
  });

  it('stereotypes and italicises an interface, as the live node does', () => {
    const graph = positionGraph(
      buildGraph(model([entity('Borrowable', COMPLETENESS_FULL, [], 'interface')])),
      { [makeEntityId(URI, 'Borrowable')]: { x: 0, y: 0 } },
    );
    const document = svg(graph);
    expect(document).toContain('«interface»');
    expect(document).toContain('font-style="italic"');
  });

  it('draws an edge with the arrowhead its relationship kind calls for', () => {
    const document = svg(laidOut());
    expect(document).toContain('<marker id="uml-triangle"');
    expect(document).toContain('marker-end="url(#uml-triangle)"');
    // Inheritance is the solid pair; only implementation and dependency dash.
    expect(document).not.toContain('stroke-dasharray="6 4"');
  });

  it('dashes an implementation edge', () => {
    const graph = positionGraph(
      buildGraph(
        model(
          [entity('Book'), entity('Borrowable', COMPLETENESS_FULL, [], 'interface')],
          [
            {
              kind: 'implementation',
              from: makeEntityId(URI, 'Book'),
              to: makeEntityId(URI, 'Borrowable'),
            },
          ],
        ),
      ),
      {
        [makeEntityId(URI, 'Book')]: { x: 0, y: 200 },
        [makeEntityId(URI, 'Borrowable')]: { x: 0, y: 0 },
      },
    );
    expect(svg(graph)).toContain('stroke-dasharray="6 4"');
  });

  it('places nodes where the layout put them, so a dragged node exports where it was dragged', () => {
    // features/export.feature: "the exported image preserves the canvas layout
    // as displayed". The positions are the graph's, not a fresh layout's.
    const document = svg(laidOut());
    // Book at y=200 and Media at y=0 means the Media rect must come out above.
    const rects = [...document.matchAll(/<rect x="([\d.]+)" y="([\d.]+)"/g)].map((match) => ({
      x: Number(match[1]),
      y: Number(match[2]),
    }));
    // The first rect is the page background at 0,0; the node rects follow.
    const nodes = rects.slice(1);
    expect(nodes.length).toBe(2);
    expect(Math.min(...nodes.map((rect) => rect.y))).toBeLessThan(
      Math.max(...nodes.map((rect) => rect.y)),
    );
  });

  it('draws an out-of-scope endpoint as an «external» stub', () => {
    const graph = positionGraph(
      buildGraph(
        model(
          [entity('Book')],
          [
            {
              kind: 'association',
              from: makeEntityId(URI, 'Book'),
              to: makeEntityId(ELSEWHERE, 'Person'),
            },
          ],
        ),
      ),
      {
        [makeEntityId(URI, 'Book')]: { x: 0, y: 0 },
        [makeEntityId(ELSEWHERE, 'Person')]: { x: 0, y: 120 },
      },
    );
    const document = svg(graph);
    expect(document).toContain('«external»');
    expect(document).toContain('>Person<');
  });

  it('escapes a name that would otherwise break the document', () => {
    const graph = positionGraph(buildGraph(model([entity('List<T & U>')])), {
      [makeEntityId(URI, 'List<T & U>')]: { x: 0, y: 0 },
    });
    const document = svg(graph);
    expect(document).not.toContain('<T & U>');
    expect(document).toContain('&lt;T &amp; U&gt;');
  });

  it('titles the document', () => {
    expect(svg(laidOut(), 'Canvas — media.ts')).toContain('<title>Canvas — media.ts</title>');
  });
});

// ---------------------------------------------------------------------------
// The degradation notice — features/export.feature's fourth scenario
// ---------------------------------------------------------------------------

describe('the completeness caveats', () => {
  it('says nothing when nothing is partial', () => {
    const graph = laidOut();
    expect(completenessLines(graph)).toEqual([]);
    expect(isPartialExport(graph)).toBe(false);
    expect(svg(graph)).not.toContain('Partial data');
  });

  it('carries the harvest’s own notes into the exported file', () => {
    const graph = laidOut({ notes: ['the language server has no type hierarchy provider'] });
    expect(isPartialExport(graph)).toBe(true);
    const document = svg(graph);
    expect(document).toContain('Partial data');
    expect(document).toContain('the language server has no type hierarchy provider');
  });

  it('counts partially harvested types, and badges them individually', () => {
    const graph = positionGraph(
      buildGraph(model([entity('Book', COMPLETENESS_NONE), entity('Media', COMPLETENESS_FULL)])),
      {
        [makeEntityId(URI, 'Book')]: { x: 0, y: 0 },
        [makeEntityId(URI, 'Media')]: { x: 300, y: 0 },
      },
    );
    expect(completenessLines(graph)[0]).toContain('1 of 2 types');
    const document = svg(graph);
    // Both halves: the per-node badge and the block at the bottom, so a reader
    // of the file knows *which* box is incomplete as well as that one is.
    expect(document).toContain('>partial<');
    expect(document).toContain('Partial data — this diagram is not a complete picture:');
  });

  it('names external stubs and undrawable edges as caveats of their own', () => {
    const graph = buildGraph(
      model(
        [entity('Book')],
        [
          {
            kind: 'association',
            from: makeEntityId(URI, 'Book'),
            to: makeEntityId(ELSEWHERE, 'Person'),
          },
          { kind: 'association', from: makeEntityId(URI, 'Book'), to: 'not-an-entity-id' },
        ],
      ),
    );
    const lines = completenessLines(graph).join('\n');
    expect(lines).toContain('«external» stubs');
    expect(lines).toContain('could not be drawn');
  });
});
