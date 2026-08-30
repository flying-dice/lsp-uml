/**
 * SVG → PNG, in the browser (boards/project-backlog/11).
 *
 * Kept apart from `./exportSvg.ts` on purpose: that module is a pure function
 * with no DOM in it, which is what makes the picture unit-testable. This one is
 * all DOM — an `Image`, a `<canvas>` and `toDataURL` — and is therefore covered
 * by the headless check rather than by vitest.
 *
 * The SVG this rasterises is the *same* SVG the `svg` export writes, so the two
 * formats can never disagree about what was on screen. Its `width`/`height`
 * attributes are the natural size, which is why nothing has to be passed in.
 *
 * `data:` rather than a `blob:` URL: a blob URL taints the canvas in some
 * engines and `toDataURL` then throws a `SecurityError`, while a `data:` URI is
 * same-origin everywhere. The canvas panel's CSP allows `img-src … data:` for
 * exactly this.
 */

/** Bounds the raster: 1× is pointless, and 8× of a large diagram is gigabytes. */
export const MIN_SCALE = 1;
export const MAX_SCALE = 8;

export function clampScale(scale: number): number {
  if (!Number.isFinite(scale)) {
    return 2;
  }
  return Math.max(MIN_SCALE, Math.min(MAX_SCALE, scale));
}

/**
 * Rasterise `svgText` and return base64 PNG bytes (no `data:` prefix — the host
 * writes them straight to a file).
 */
export async function rasterizeSvg(
  svgText: string,
  scale: number,
  background: string,
): Promise<string> {
  const factor = clampScale(scale);
  const image = await loadImage(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgText)}`);

  const width = Math.max(1, Math.round((image.naturalWidth || image.width) * factor));
  const height = Math.max(1, Math.round((image.naturalHeight || image.height) * factor));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (context === null) {
    throw new Error('this webview has no 2d canvas context');
  }
  // The exported SVG paints its own background rect, so this only matters for
  // the sub-pixel edges — but a transparent fringe around a diagram pasted
  // into a light document looks like a rendering bug, so it is painted anyway.
  context.fillStyle = background;
  context.fillRect(0, 0, width, height);
  context.drawImage(image, 0, 0, width, height);

  const url = canvas.toDataURL('image/png');
  return url.slice(url.indexOf(',') + 1);
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
      resolve(image);
    };
    image.onerror = () => {
      reject(new Error('the exported SVG could not be rasterised'));
    };
    image.src = src;
  });
}
