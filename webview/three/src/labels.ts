/**
 * Billboarded text labels, drawn on an offscreen 2D canvas and uploaded as a
 * texture.
 *
 * ## Why sprites and not `CSS2DRenderer`
 *
 * `CSS2DRenderer` positions each label with an inline `style="transform: …"`
 * attribute, which CSP counts as an inline style — so adopting it would force
 * `'unsafe-inline'` into the 3D view's `style-src`, the one concession the
 * canvas has to make and this view does not (src/three/html.ts,
 * decisions/16-3d-system-view.md). A `CanvasTexture` needs nothing: it reads
 * pixels from a `<canvas>` element that never enters the document.
 *
 * The cost is honest and worth naming: sprite text is raster, so it softens if
 * the user zooms a long way in. Labels are drawn at 2× device scale to push
 * that point further out.
 */

import { CanvasTexture, LinearFilter, Sprite, SpriteMaterial, type Texture } from 'three';

/** Rendered at 2× so the texture still holds up at close range. */
const SCALE = 2;
const FONT_PX = 26;
const PADDING = 10;

export interface LabelSprite {
  readonly sprite: Sprite;
  readonly texture: Texture;
  /**
   * Returned alongside the sprite rather than read back off it: `Sprite.material`
   * is typed as `Material | Material[]`, so every caller would otherwise have to
   * narrow it before disposing or fading it.
   */
  readonly material: SpriteMaterial;
}

/**
 * One label. `worldHeight` is how tall the sprite stands in world units; the
 * width follows from the text, so nothing is ever stretched.
 */
export function createLabel(
  text: string,
  options: { color: string; halo: string; worldHeight: number; opacity?: number },
): LabelSprite | undefined {
  const measure = document.createElement('canvas').getContext('2d');
  if (measure === null) {
    // A context can be refused (a headless build with 2D disabled). A scene
    // without labels is still a scene; a thrown error is not.
    return undefined;
  }
  measure.font = `600 ${FONT_PX * SCALE}px system-ui, sans-serif`;
  const width = Math.ceil(measure.measureText(text).width) + PADDING * 2 * SCALE;
  const height = Math.ceil(FONT_PX * SCALE * 1.45);

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(2, width);
  canvas.height = Math.max(2, height);
  const context = canvas.getContext('2d');
  if (context === null) {
    return undefined;
  }

  context.font = `600 ${FONT_PX * SCALE}px system-ui, sans-serif`;
  context.textBaseline = 'middle';
  context.textAlign = 'center';

  // A halo rather than a solid plate: the label has to stay readable over a
  // sphere *and* over empty space, and a plate would punch a rectangle out of
  // the starfield behind it.
  context.fillStyle = options.halo;
  roundedRect(context, 0, 0, canvas.width, canvas.height, 8 * SCALE);
  context.fill();

  context.fillStyle = options.color;
  context.fillText(text, canvas.width / 2, canvas.height / 2);

  const texture = new CanvasTexture(canvas);
  texture.minFilter = LinearFilter;
  texture.magFilter = LinearFilter;
  // Labels are UI, not geometry: never let them hide behind a sphere they
  // belong to, but do let the scene's fog carry them into the distance.
  const material = new SpriteMaterial({
    map: texture,
    transparent: true,
    depthWrite: false,
    opacity: options.opacity ?? 1,
    fog: true,
  });

  const sprite = new Sprite(material);
  const aspect = canvas.width / canvas.height;
  sprite.scale.set(options.worldHeight * aspect, options.worldHeight, 1);
  return { sprite, texture, material };
}

function roundedRect(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  const r = Math.min(radius, width / 2, height / 2);
  context.beginPath();
  context.moveTo(x + r, y);
  context.lineTo(x + width - r, y);
  context.quadraticCurveTo(x + width, y, x + width, y + r);
  context.lineTo(x + width, y + height - r);
  context.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  context.lineTo(x + r, y + height);
  context.quadraticCurveTo(x, y + height, x, y + height - r);
  context.lineTo(x, y + r);
  context.quadraticCurveTo(x, y, x + r, y);
  context.closePath();
}

/**
 * The soft round dot every flow bead is drawn with — a radial gradient on a
 * 64×64 canvas, exactly as the reference view does it.
 *
 * A default `PointsMaterial` point is an aliased square; with this texture and
 * additive blending it reads as a travelling light instead.
 */
export function createDotTexture(): Texture | undefined {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const context = canvas.getContext('2d');
  if (context === null) {
    return undefined;
  }
  const gradient = context.createRadialGradient(32, 32, 0, 32, 32, 32);
  gradient.addColorStop(0, 'rgba(255,255,255,1)');
  gradient.addColorStop(0.35, 'rgba(255,255,255,0.85)');
  gradient.addColorStop(0.7, 'rgba(255,255,255,0.22)');
  gradient.addColorStop(1, 'rgba(255,255,255,0)');
  context.fillStyle = gradient;
  context.fillRect(0, 0, 64, 64);

  const texture = new CanvasTexture(canvas);
  texture.minFilter = LinearFilter;
  texture.magFilter = LinearFilter;
  return texture;
}
