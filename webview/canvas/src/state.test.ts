import { describe, expect, it } from 'vitest';

import { modelMessage, themeMessage } from '../../../src/canvasBridge/protocol';
import { COMPLETENESS_FULL, createModel, makeEntityId } from '../../../src/ir';
import type { UmlModel } from '../../../src/ir';
import { INITIAL_STATE, isEmpty, reduce } from './state';

const URI = 'file:///work/src/library.ts';

function modelWith(names: readonly string[]): UmlModel {
  return createModel({
    entities: names.map((name) => ({
      id: makeEntityId(URI, name),
      name,
      qualifiedName: name,
      kind: 'class' as const,
      members: [],
      location: {
        uri: URI,
        range: { start: { line: 0, character: 0 }, end: { line: 1, character: 0 } },
      },
      completeness: COMPLETENESS_FULL,
    })),
    meta: { generatedAt: '2026-08-30T00:00:00.000Z' },
  });
}

describe('reduce — model', () => {
  it('stores the model and its derived graph', () => {
    const next = reduce(INITIAL_STATE, modelMessage(modelWith(['Book', 'Shelf']), 1));
    expect(next.revision).toBe(1);
    expect(next.graph.nodes).toHaveLength(2);
    expect(isEmpty(next)).toBe(false);
  });

  it('ignores a model that is not newer than the one on screen', () => {
    // The panel answers `ready` with the current model *and* pushes on
    // `update`, so a canvas that becomes visible mid-harvest can genuinely see
    // these out of order (src/canvas/canvasPanel.ts:79-84).
    const shown = reduce(INITIAL_STATE, modelMessage(modelWith(['Book', 'Shelf']), 7));
    const stale = reduce(shown, modelMessage(modelWith(['Old']), 6));
    expect(stale).toBe(shown);
    const same = reduce(shown, modelMessage(modelWith(['Old']), 7));
    expect(same).toBe(shown);
  });

  it('accepts the next revision', () => {
    const shown = reduce(INITIAL_STATE, modelMessage(modelWith(['Book']), 7));
    const next = reduce(shown, modelMessage(modelWith(['Book', 'Shelf']), 8));
    expect(next.revision).toBe(8);
    expect(next.graph.nodes).toHaveLength(2);
  });

  it('keeps the theme across a model change', () => {
    const dark = reduce(INITIAL_STATE, themeMessage('high-contrast'));
    const next = reduce(dark, modelMessage(modelWith(['Book']), 1));
    expect(next.theme).toBe('high-contrast');
  });
});

describe('reduce — theme', () => {
  it('records the new theme kind', () => {
    expect(reduce(INITIAL_STATE, themeMessage('light')).theme).toBe('light');
    expect(reduce(INITIAL_STATE, themeMessage('high-contrast-light')).theme).toBe(
      'high-contrast-light',
    );
  });

  it('returns the same object when the theme did not actually change', () => {
    // Identity matters: `state` is a Svelte `$state` cell, and reassigning an
    // equal-but-new object would re-run every effect that reads it.
    const same = reduce(INITIAL_STATE, themeMessage(INITIAL_STATE.theme));
    expect(same).toBe(INITIAL_STATE);
  });

  it('leaves an already-delivered model alone', () => {
    const shown = reduce(INITIAL_STATE, modelMessage(modelWith(['Book']), 3));
    const themed = reduce(shown, themeMessage('light'));
    expect(themed.revision).toBe(3);
    expect(themed.graph).toBe(shown.graph);
  });
});

describe('isEmpty', () => {
  it('is true until the first model arrives', () => {
    expect(isEmpty(INITIAL_STATE)).toBe(true);
    expect(isEmpty(reduce(INITIAL_STATE, themeMessage('light')))).toBe(true);
    expect(isEmpty(reduce(INITIAL_STATE, modelMessage(modelWith([]), 1)))).toBe(false);
  });
});
