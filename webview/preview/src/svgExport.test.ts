/**
 * The export arithmetic: how big the picture is, and how big the raster is.
 *
 * `measureSvg`'s three-fallback rule carried a comment explaining itself in the
 * old inline controller and no test at all. It is exactly the kind of thing
 * that is wrong in one branch for a year.
 */

import { describe, expect, it } from 'vitest';

import type { AttributeBearing, MeasurableSvg } from './svgExport';
import {
  RASTER_SCALE_MAX,
  RASTER_SCALE_MIN,
  SVG_PROLOG,
  applySvgNamespaces,
  base64FromDataUrl,
  measureSvg,
  rasterCanvasSize,
  serializeSvg,
  svgDataUri,
} from './svgExport';

function fakeElement(initial: Record<string, string> = {}): AttributeBearing & {
  attributes: Record<string, string>;
} {
  const attributes = { ...initial };
  return {
    attributes,
    getAttribute: (name) => attributes[name] ?? null,
    setAttribute: (name, value) => {
      attributes[name] = value;
    },
  };
}

function fakeSvg(overrides: Partial<MeasurableSvg> = {}): MeasurableSvg {
  return {
    viewBox: null,
    getAttribute: () => null,
    getBoundingClientRect: () => ({ width: 0, height: 0 }),
    ...overrides,
  };
}

describe('applySvgNamespaces', () => {
  it('adds what a standalone file needs but an inline SVG can omit', () => {
    const element = fakeElement();
    applySvgNamespaces(element);
    expect(element.attributes.xmlns).toBe('http://www.w3.org/2000/svg');
    expect(element.attributes['xmlns:xlink']).toBe('http://www.w3.org/1999/xlink');
  });

  it('leaves namespaces the engine already set alone', () => {
    const element = fakeElement({ xmlns: 'http://example.test/ns' });
    applySvgNamespaces(element);
    expect(element.attributes.xmlns).toBe('http://example.test/ns');
  });

  it('treats an empty attribute as missing', () => {
    const element = fakeElement({ xmlns: '' });
    applySvgNamespaces(element);
    expect(element.attributes.xmlns).toBe('http://www.w3.org/2000/svg');
  });
});

describe('serializeSvg', () => {
  it('prefixes the XML declaration a standalone .svg needs', () => {
    const text = serializeSvg(fakeElement(), () => '<svg/>');
    expect(text).toBe(`${SVG_PROLOG}<svg/>`);
    expect(text.startsWith('<?xml version="1.0"')).toBe(true);
  });

  it('serialises the element it is handed, namespaces and all', () => {
    const element = fakeElement();
    const text = serializeSvg(element, (node) => JSON.stringify(node.getAttribute('xmlns')));
    expect(text).toContain('http://www.w3.org/2000/svg');
  });
});

describe('measureSvg', () => {
  it('prefers the viewBox — the picture’s own coordinate system', () => {
    const svg = fakeSvg({ viewBox: { baseVal: { width: 800, height: 600 } } });
    expect(measureSvg(svg, 3)).toEqual({ width: 800, height: 600 });
  });

  it('falls back to the width/height attributes', () => {
    const svg = fakeSvg({
      getAttribute: (name) => (name === 'width' ? '420' : name === 'height' ? '240' : null),
    });
    expect(measureSvg(svg, 2)).toEqual({ width: 420, height: 240 });
  });

  it('ignores a degenerate viewBox rather than exporting a 0×0 picture', () => {
    const svg = fakeSvg({
      viewBox: { baseVal: { width: 0, height: 0 } },
      getAttribute: (name) => (name === 'width' ? '10' : name === 'height' ? '20' : null),
    });
    expect(measureSvg(svg, 1)).toEqual({ width: 10, height: 20 });
  });

  it('divides a bounding rect back out by the zoom, as a last resort', () => {
    // The zoom control scales the *wrapper*, so a rect measures whatever the
    // user last zoomed to — not the picture.
    const svg = fakeSvg({ getBoundingClientRect: () => ({ width: 400, height: 200 }) });
    expect(measureSvg(svg, 2)).toEqual({ width: 200, height: 100 });
    expect(measureSvg(svg, 0.5)).toEqual({ width: 800, height: 400 });
  });
});

describe('rasterCanvasSize', () => {
  it('multiplies by the requested scale', () => {
    expect(rasterCanvasSize({ width: 100, height: 50 }, 2)).toEqual({ width: 200, height: 100 });
  });

  it('clamps to the range lsp-uml.export.pngScale allows', () => {
    expect(rasterCanvasSize({ width: 10, height: 10 }, 99).width).toBe(10 * RASTER_SCALE_MAX);
    expect(rasterCanvasSize({ width: 10, height: 10 }, 0.1).width).toBe(10 * RASTER_SCALE_MIN);
  });

  it('treats a missing or nonsense scale as 1×', () => {
    expect(rasterCanvasSize({ width: 7, height: 7 }, Number.NaN)).toEqual({ width: 7, height: 7 });
    expect(rasterCanvasSize({ width: 7, height: 7 }, 0)).toEqual({ width: 7, height: 7 });
  });

  it('never produces a zero dimension, which would throw on toDataURL', () => {
    expect(rasterCanvasSize({ width: 0, height: 0 }, 2)).toEqual({ width: 1, height: 1 });
    expect(rasterCanvasSize({ width: 0.2, height: 0.2 }, 1)).toEqual({ width: 1, height: 1 });
  });

  it('rounds to whole pixels', () => {
    expect(rasterCanvasSize({ width: 10.4, height: 10.6 }, 1)).toEqual({ width: 10, height: 11 });
  });
});

describe('the data: URI hop', () => {
  it('encodes the SVG so the canvas stays untainted', () => {
    // A same-origin data: URI is what keeps toDataURL legal; img-src … data:
    // in the preview CSP exists for exactly this.
    const uri = svgDataUri('<svg width="1"/>');
    expect(uri.startsWith('data:image/svg+xml;charset=utf-8,')).toBe(true);
    expect(uri).toContain('%3Csvg');
    expect(uri).not.toContain('<svg');
  });

  it('strips the prefix off a canvas export, leaving the base64 payload', () => {
    expect(base64FromDataUrl('data:image/png;base64,iVBORw0KGgo=')).toBe('iVBORw0KGgo=');
  });
});
