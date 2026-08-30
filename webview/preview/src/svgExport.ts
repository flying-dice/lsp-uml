/**
 * Turning the rendered SVG into the bytes the host asked for.
 *
 * Every function here takes the *smallest structural type* it actually needs
 * rather than `SVGSVGElement`, for one reason: `npm test` runs under
 * `environment: 'node'` with no DOM at all (vitest.config.ts), and this is the
 * arithmetic most worth pinning — the size rule in particular is subtle enough
 * that it carried a comment explaining itself in the old inline script and no
 * test at all.
 */

/**
 * Standalone SVG needs the XML declaration; some tools reject a `.svg` without
 * one. `standalone="no"` because the document may reference external entities
 * through xlink.
 */
export const SVG_PROLOG = '<?xml version="1.0" encoding="UTF-8" standalone="no"?>\n';

/**
 * Namespaces the engine's inline SVG can omit — it is being written into an
 * HTML document, where they are implied. A standalone file has no such luxury.
 */
export const SVG_NAMESPACES: readonly (readonly [string, string])[] = [
  ['xmlns', 'http://www.w3.org/2000/svg'],
  ['xmlns:xlink', 'http://www.w3.org/1999/xlink'],
];

/** The part of an element this module reads and writes. */
export interface AttributeBearing {
  getAttribute(name: string): string | null;
  setAttribute(name: string, value: string): void;
}

/** The part of the rendered `<svg>` {@link measureSvg} reads. */
export interface MeasurableSvg {
  readonly viewBox?: { readonly baseVal?: { readonly width: number; readonly height: number } } | null;
  getAttribute(name: string): string | null;
  getBoundingClientRect(): { readonly width: number; readonly height: number };
}

export interface Size {
  readonly width: number;
  readonly height: number;
}

/**
 * Add the namespaces a standalone file needs, without clobbering ones the
 * engine already set. Mutates the *clone*, never the element on screen.
 */
export function applySvgNamespaces(element: AttributeBearing): void {
  for (const [name, value] of SVG_NAMESPACES) {
    if (element.getAttribute(name) === null || element.getAttribute(name) === '') {
      element.setAttribute(name, value);
    }
  }
}

/**
 * Serialise a clone of the rendered SVG, prologue and namespaces included.
 *
 * The clone is what the caller passes in — this must serialise the *engine's
 * own* element rather than re-rendering, which is what makes "the export is
 * exactly what is on screen" true.
 */
export function serializeSvg<T extends AttributeBearing>(
  clone: T,
  serialize: (node: T) => string,
): string {
  applySvgNamespaces(clone);
  return SVG_PROLOG + serialize(clone);
}

/**
 * The picture's real size.
 *
 * The zoom control scales the *wrapper*, so a bounding rect is the wrong answer
 * — it measures whatever the user last zoomed to. The SVG's own coordinate
 * system is the truth, in three fallbacks: `viewBox`, then the `width`/`height`
 * attributes, then a bounding rect divided back out by the current zoom.
 */
export function measureSvg(svg: MeasurableSvg, zoom: number): Size {
  const box = svg.viewBox?.baseVal;
  if (box !== undefined && box.width > 0 && box.height > 0) {
    return { width: box.width, height: box.height };
  }
  const width = Number.parseFloat(svg.getAttribute('width') ?? '0');
  const height = Number.parseFloat(svg.getAttribute('height') ?? '0');
  if (width > 0 && height > 0) {
    return { width, height };
  }
  const rect = svg.getBoundingClientRect();
  return { width: rect.width / zoom, height: rect.height / zoom };
}

/** The scale multipliers a raster export accepts, matching `lsp-uml.export.pngScale`. */
export const RASTER_SCALE_MIN = 1;
export const RASTER_SCALE_MAX = 8;

/**
 * The pixel dimensions of the raster canvas. Clamped at both ends and never
 * below 1×1 — a zero-dimension canvas throws on `toDataURL`, which would turn a
 * degenerate diagram into an export failure rather than a tiny picture.
 */
export function rasterCanvasSize(size: Size, scale: number): Size {
  const factor = Math.max(
    RASTER_SCALE_MIN,
    Math.min(RASTER_SCALE_MAX, Number.isFinite(scale) && scale > 0 ? scale : 1),
  );
  return {
    width: Math.max(1, Math.round(size.width * factor)),
    height: Math.max(1, Math.round(size.height * factor)),
  };
}

/**
 * A data: URI for the serialised SVG. Keeping the image a `data:` URI is what
 * leaves the canvas untainted, which is what makes `toDataURL` legal at all;
 * `img-src … data:` in the CSP (src/preview/html.ts) exists for exactly this.
 */
export function svgDataUri(text: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(text)}`;
}

/** Strip the `data:…;base64,` prefix off a canvas export, leaving the payload. */
export function base64FromDataUrl(url: string): string {
  return url.slice(url.indexOf(',') + 1);
}
