/**
 * The preview's persisted view state — zoom and source-pane visibility — as
 * pure reducers.
 *
 * This is the `getState`/`setState` payload the panel policy depends on:
 * `retainContextWhenHidden` is off (src/preview/plantumlPreview.ts:29-34), so a
 * hidden preview is torn down and rebuilds from exactly these two numbers.
 * Nothing else survives a hide, which is why nothing else belongs here.
 *
 * Every function is total and side-effect free, so the clamping rules that used
 * to live inside an untyped template literal are now testable
 * (./viewState.test.ts) rather than merely believed.
 */

export interface PreviewViewState {
  /** Diagram scale factor. Always within [{@link ZOOM_MIN}, {@link ZOOM_MAX}]. */
  readonly zoom: number;
  /** Whether the PlantUML source pane is showing beside the diagram. */
  readonly showSource: boolean;
}

/** Below this the diagram is unreadable; above it, a browser starts to struggle. */
export const ZOOM_MIN = 0.2;
export const ZOOM_MAX = 5;
/** One press of the +/− buttons. 1.25 is ~4 presses per doubling. */
export const ZOOM_STEP = 1.25;

export const DEFAULT_VIEW_STATE: PreviewViewState = { zoom: 1, showSource: false };

/**
 * Rebuild the state from whatever `vscode.getState()` returns.
 *
 * Deliberately forgiving, and deliberately field-by-field: the value comes back
 * from a webview that may have been written by an *older* build of this
 * extension, so anything unrecognised falls back to the default rather than
 * being trusted. A non-finite zoom is treated as absent — `NaN` would propagate
 * into a CSS transform and blank the page.
 */
export function restoreViewState(raw: unknown): PreviewViewState {
  if (typeof raw !== 'object' || raw === null) {
    return DEFAULT_VIEW_STATE;
  }
  const saved = raw as Record<string, unknown>;
  const zoom =
    typeof saved.zoom === 'number' && Number.isFinite(saved.zoom)
      ? clampZoom(saved.zoom)
      : DEFAULT_VIEW_STATE.zoom;
  return { zoom, showSource: saved.showSource === true };
}

/**
 * Clamp and round a zoom factor.
 *
 * Rounded to whole percents so the label and the transform can never disagree,
 * and so repeated `× 1.25` / `÷ 1.25` presses return to exactly 1 instead of
 * drifting to 0.9999999999999999.
 */
export function clampZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) {
    return DEFAULT_VIEW_STATE.zoom;
  }
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(zoom * 100) / 100));
}

export function withZoom(state: PreviewViewState, zoom: number): PreviewViewState {
  return { ...state, zoom: clampZoom(zoom) };
}

export function zoomIn(state: PreviewViewState): PreviewViewState {
  return withZoom(state, state.zoom * ZOOM_STEP);
}

export function zoomOut(state: PreviewViewState): PreviewViewState {
  return withZoom(state, state.zoom / ZOOM_STEP);
}

export function resetZoom(state: PreviewViewState): PreviewViewState {
  return withZoom(state, DEFAULT_VIEW_STATE.zoom);
}

export function withSourceVisible(state: PreviewViewState, showSource: boolean): PreviewViewState {
  return { ...state, showSource };
}

export function toggleSource(state: PreviewViewState): PreviewViewState {
  return withSourceVisible(state, !state.showSource);
}

/** The text on the reset button — the zoom as a whole percentage. */
export function zoomLabel(state: PreviewViewState): string {
  return `${Math.round(state.zoom * 100)}%`;
}

/** The label on the source toggle, which doubles as its state readout. */
export function sourceToggleLabel(state: PreviewViewState): string {
  return state.showSource ? 'Hide source' : 'Show source';
}
