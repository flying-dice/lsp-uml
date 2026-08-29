import { describe, expect, it } from 'vitest';

import { COMPLETENESS_FULL, createModel, makeEntityId } from '../ir';
import type { SourceLocation, UmlModel } from '../ir';
import {
  CANVAS_PROTOCOL_VERSION,
  isCanvasInbound,
  isCanvasOutbound,
  modelMessage,
  readyMessage,
  revealLocationMessage,
  stateChangedMessage,
  themeMessage,
} from './protocol';

const URI = 'file:///work/src/library.ts';
const LOCATION: SourceLocation = {
  uri: URI,
  range: { start: { line: 3, character: 0 }, end: { line: 9, character: 1 } },
};

function sampleModel(): UmlModel {
  return createModel({
    entities: [
      {
        id: makeEntityId(URI, 'Book'),
        name: 'Book',
        qualifiedName: 'Book',
        kind: 'class',
        members: [],
        location: LOCATION,
        completeness: COMPLETENESS_FULL,
      },
    ],
    meta: { generatedAt: '2026-08-30T00:00:00.000Z' },
  });
}

/**
 * Every message a side can send must survive a JSON round-trip and its own
 * guard: `postMessage` is structured-clone, so anything that does not survive
 * `JSON.parse(JSON.stringify(x))` is a message we cannot actually send.
 */
describe('canvas protocol — constructors round-trip through their own guard', () => {
  it('accepts every host → webview message', () => {
    const messages = [modelMessage(sampleModel(), 1), themeMessage('dark')];
    for (const message of messages) {
      expect(isCanvasInbound(JSON.parse(JSON.stringify(message)))).toBe(true);
      // ...and the *other* direction's guard must reject it.
      expect(isCanvasOutbound(message)).toBe(false);
    }
  });

  it('accepts every webview → host message', () => {
    const messages = [
      readyMessage(),
      revealLocationMessage(LOCATION),
      stateChangedMessage({ viewport: { x: -10, y: 4.5, zoom: 1.25 }, selectedEntityId: 'x#Y' }),
      stateChangedMessage({}),
    ];
    for (const message of messages) {
      expect(isCanvasOutbound(JSON.parse(JSON.stringify(message)))).toBe(true);
      expect(isCanvasInbound(message)).toBe(false);
    }
  });

  it('stamps the current protocol version on everything it builds', () => {
    expect(modelMessage(sampleModel(), 0).protocolVersion).toBe(CANVAS_PROTOCOL_VERSION);
    expect(readyMessage().protocolVersion).toBe(CANVAS_PROTOCOL_VERSION);
  });
});

describe('canvas protocol — version mismatch', () => {
  it('rejects a message from a different protocol version in both directions', () => {
    const stale = CANVAS_PROTOCOL_VERSION + 1;
    expect(isCanvasInbound({ ...themeMessage('light'), protocolVersion: stale })).toBe(false);
    expect(isCanvasOutbound({ ...readyMessage(), protocolVersion: stale })).toBe(false);
    // An unversioned message — e.g. one leaking in from another webview — too.
    expect(isCanvasInbound({ type: 'theme', kind: 'light' })).toBe(false);
    expect(isCanvasOutbound({ type: 'ready' })).toBe(false);
  });
});

describe('isCanvasInbound', () => {
  it('rejects non-objects and unknown types', () => {
    for (const value of [undefined, null, 0, 'model', [], true]) {
      expect(isCanvasInbound(value)).toBe(false);
    }
    expect(isCanvasInbound({ protocolVersion: CANVAS_PROTOCOL_VERSION, type: 'nope' })).toBe(false);
  });

  it('requires a model-shaped payload and a finite revision', () => {
    const good = modelMessage(sampleModel(), 3);
    expect(isCanvasInbound({ ...good, model: { entities: [] } })).toBe(false);
    expect(isCanvasInbound({ ...good, model: null })).toBe(false);
    expect(isCanvasInbound({ ...good, revision: 'first' })).toBe(false);
    // JSON turns NaN/Infinity into null; a revision that is not a real number
    // would break the staleness comparison in the webview's reducer.
    expect(isCanvasInbound({ ...good, revision: Number.NaN })).toBe(false);
  });

  it('only accepts the four VS Code theme kinds', () => {
    for (const kind of ['light', 'dark', 'high-contrast', 'high-contrast-light']) {
      expect(isCanvasInbound({ ...themeMessage('light'), kind })).toBe(true);
    }
    expect(isCanvasInbound({ ...themeMessage('light'), kind: 'solarized' })).toBe(false);
    expect(isCanvasInbound({ ...themeMessage('light'), kind: 2 })).toBe(false);
  });
});

describe('isCanvasOutbound', () => {
  it('validates revealLocation field by field — the host opens a document from it', () => {
    const good = revealLocationMessage(LOCATION);
    expect(isCanvasOutbound({ ...good, location: undefined })).toBe(false);
    expect(isCanvasOutbound({ ...good, location: { uri: 1, range: LOCATION.range } })).toBe(false);
    expect(isCanvasOutbound({ ...good, location: { uri: URI } })).toBe(false);
    expect(isCanvasOutbound({ ...good, location: { uri: URI, range: { start: LOCATION.range.start } } })).toBe(
      false,
    );
    expect(
      isCanvasOutbound({
        ...good,
        location: { uri: URI, range: { start: { line: '3', character: 0 }, end: LOCATION.range.end } },
      }),
    ).toBe(false);
  });

  it('validates the persisted state payload', () => {
    const good = stateChangedMessage({});
    expect(isCanvasOutbound({ ...good, state: { viewport: { x: 0, y: 0 } } })).toBe(false);
    expect(isCanvasOutbound({ ...good, state: { selectedEntityId: 42 } })).toBe(false);
    expect(isCanvasOutbound({ ...good, state: null })).toBe(false);
    // Unknown extra keys are tolerated — a newer webview may persist more.
    expect(isCanvasOutbound({ ...good, state: { future: true } })).toBe(true);
  });

  it('rejects non-objects and unknown types', () => {
    for (const value of [undefined, null, 0, 'ready', []]) {
      expect(isCanvasOutbound(value)).toBe(false);
    }
    expect(isCanvasOutbound({ protocolVersion: CANVAS_PROTOCOL_VERSION, type: 'copySource' })).toBe(
      false,
    );
  });
});
