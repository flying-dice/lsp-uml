/**
 * The preview's zoom and source-pane rules.
 *
 * None of this could be tested before card 31: it lived inside a template
 * literal in src/preview/html.ts, and the closest the suite could get was
 * `expect(document).toContain("vscode.setState({ zoom: zoom, …")` — an
 * assertion that the *text of the source* had not changed, which is not the
 * same as an assertion that the clamping works.
 */

import { describe, expect, it } from 'vitest';

import {
  DEFAULT_VIEW_STATE,
  ZOOM_MAX,
  ZOOM_MIN,
  clampZoom,
  resetZoom,
  restoreViewState,
  sourceToggleLabel,
  toggleSource,
  withSourceVisible,
  withZoom,
  zoomIn,
  zoomLabel,
  zoomOut,
} from './viewState';

describe('restoreViewState', () => {
  it('starts at 100% with the source hidden when there is nothing saved', () => {
    expect(restoreViewState(undefined)).toEqual(DEFAULT_VIEW_STATE);
    expect(restoreViewState(null)).toEqual(DEFAULT_VIEW_STATE);
    expect(restoreViewState({})).toEqual(DEFAULT_VIEW_STATE);
  });

  it('restores what a previous panel persisted', () => {
    expect(restoreViewState({ zoom: 1.5, showSource: true })).toEqual({
      zoom: 1.5,
      showSource: true,
    });
  });

  it('treats an out-of-range or nonsense zoom as one to clamp, not to trust', () => {
    // The value comes back from a webview an older build may have written.
    expect(restoreViewState({ zoom: 99 }).zoom).toBe(ZOOM_MAX);
    expect(restoreViewState({ zoom: 0 }).zoom).toBe(ZOOM_MIN);
    expect(restoreViewState({ zoom: Number.NaN }).zoom).toBe(1);
    expect(restoreViewState({ zoom: '2' }).zoom).toBe(1);
  });

  it('treats anything but a literal true as "source hidden"', () => {
    expect(restoreViewState({ showSource: 'yes' }).showSource).toBe(false);
    expect(restoreViewState({ showSource: 1 }).showSource).toBe(false);
  });

  it('ignores a saved value that is not an object at all', () => {
    expect(restoreViewState('nope')).toEqual(DEFAULT_VIEW_STATE);
    expect(restoreViewState(42)).toEqual(DEFAULT_VIEW_STATE);
  });
});

describe('clampZoom', () => {
  it('holds the diagram between the readable and the survivable', () => {
    expect(clampZoom(0.01)).toBe(ZOOM_MIN);
    expect(clampZoom(100)).toBe(ZOOM_MAX);
    expect(clampZoom(1)).toBe(1);
  });

  it('rounds to whole percents so the label and the transform cannot disagree', () => {
    expect(clampZoom(1.23456)).toBe(1.23);
    expect(clampZoom(0.999999)).toBe(1);
  });

  it('never lets a non-finite zoom reach a CSS transform', () => {
    expect(clampZoom(Number.NaN)).toBe(1);
    expect(clampZoom(Number.POSITIVE_INFINITY)).toBe(1);
  });
});

describe('zoom steps', () => {
  it('zooms in and out by the same factor', () => {
    const once = zoomIn(DEFAULT_VIEW_STATE);
    expect(once.zoom).toBe(1.25);
    expect(zoomOut(once).zoom).toBe(1);
  });

  it('returns to exactly 1 after in-then-out, with no floating-point drift', () => {
    let state = DEFAULT_VIEW_STATE;
    for (let i = 0; i < 5; i += 1) {
      state = zoomIn(state);
    }
    for (let i = 0; i < 5; i += 1) {
      state = zoomOut(state);
    }
    expect(state.zoom).toBe(1);
  });

  it('stops at the ends rather than running away', () => {
    let state = DEFAULT_VIEW_STATE;
    for (let i = 0; i < 40; i += 1) {
      state = zoomIn(state);
    }
    expect(state.zoom).toBe(ZOOM_MAX);
    for (let i = 0; i < 80; i += 1) {
      state = zoomOut(state);
    }
    expect(state.zoom).toBe(ZOOM_MIN);
  });

  it('resets to 100% without touching the source pane', () => {
    const zoomed = withSourceVisible(withZoom(DEFAULT_VIEW_STATE, 3), true);
    expect(resetZoom(zoomed)).toEqual({ zoom: 1, showSource: true });
  });
});

describe('the source pane', () => {
  it('toggles, and its button says what pressing it will do', () => {
    expect(sourceToggleLabel(DEFAULT_VIEW_STATE)).toBe('Show source');
    const shown = toggleSource(DEFAULT_VIEW_STATE);
    expect(shown.showSource).toBe(true);
    expect(sourceToggleLabel(shown)).toBe('Hide source');
    expect(toggleSource(shown).showSource).toBe(false);
  });

  it('can be forced open, which is what the engine-failure path does', () => {
    expect(withSourceVisible(DEFAULT_VIEW_STATE, true).showSource).toBe(true);
    expect(withSourceVisible(withSourceVisible(DEFAULT_VIEW_STATE, true), true).showSource).toBe(
      true,
    );
  });
});

describe('zoomLabel', () => {
  it('reads as whole percentages', () => {
    expect(zoomLabel(DEFAULT_VIEW_STATE)).toBe('100%');
    expect(zoomLabel(withZoom(DEFAULT_VIEW_STATE, 1.25))).toBe('125%');
    expect(zoomLabel(withZoom(DEFAULT_VIEW_STATE, 0.2))).toBe('20%');
  });
});

describe('immutability', () => {
  it('never mutates the state it is given', () => {
    const original = { zoom: 1, showSource: false };
    zoomIn(original);
    toggleSource(original);
    expect(original).toEqual({ zoom: 1, showSource: false });
  });
});
