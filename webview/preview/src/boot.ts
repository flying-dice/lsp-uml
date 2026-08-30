/**
 * What the host bakes into the document for the client to pick up on load.
 *
 * The inline controller got these two by different routes: the source came out
 * of a `<script type="application/json">` block and the engine URI was
 * *interpolated into the script itself* as `const PLANTUML_URI = …`. The second
 * route stops existing the moment the client becomes a separate file, so both
 * travel in the JSON block now.
 *
 * They cannot travel over the message bridge instead: the engine URI is needed
 * before `ready` is posted, and the source is baked into the HTML on purpose —
 * a hidden preview is torn down and re-evaluates its stored HTML on reveal
 * (src/preview/plantumlPreview.ts:119-131), so the document has to be able to
 * render on its own with no host round trip.
 */

/** The `id` of the `<script type="application/json">` block carrying {@link PreviewBoot}. */
export const BOOT_ELEMENT_ID = 'preview-boot';

export interface PreviewBoot {
  /** PlantUML source, exactly as the emitter produced it. */
  readonly source: string;
  /** `asWebviewUri` of `out/media/plantuml/plantuml.js`, for the dynamic import. */
  readonly plantumlUri: string;
}

const EMPTY_BOOT: PreviewBoot = { source: '', plantumlUri: '' };

/**
 * Parse the boot block. Total: a missing or malformed block yields empty
 * strings, and the page then shows an engine-load failure with an empty source
 * pane rather than throwing before a single listener is attached.
 */
export function parseBoot(json: string | null | undefined): PreviewBoot {
  if (json === null || json === undefined || json.length === 0) {
    return EMPTY_BOOT;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return EMPTY_BOOT;
  }
  if (typeof parsed !== 'object' || parsed === null) {
    return EMPTY_BOOT;
  }
  const record = parsed as Record<string, unknown>;
  return {
    source: typeof record.source === 'string' ? record.source : '',
    plantumlUri: typeof record.plantumlUri === 'string' ? record.plantumlUri : '',
  };
}
