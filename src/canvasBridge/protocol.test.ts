import { describe, expect, it } from 'vitest';

import { COMPLETENESS_FULL, createCallGraph, createModel, makeEntityId } from '../ir';
import type { CallGraph, SourceLocation, UmlModel } from '../ir';
import {
  CANVAS_PROTOCOL_VERSION,
  callGraphMessage,
  expandCallMessage,
  expandEntityMessage,
  exportFailedMessage,
  exportResultMessage,
  isCanvasInbound,
  isCanvasOutbound,
  modelMessage,
  readyMessage,
  requestExportMessage,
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

function sampleGraph(): CallGraph {
  const owner = `${URI}#Library`;
  return createCallGraph({
    root: `${owner}.checkout@3:2`,
    participants: [{ id: owner, name: 'Library', kind: 'entity', isExternal: false }],
    nodes: [
      {
        id: `${owner}.checkout@3:2`,
        participantId: owner,
        symbolName: 'checkout',
        isExternal: false,
      },
    ],
    calls: [],
    meta: { generatedAt: '2026-08-30T00:00:00.000Z', maxDepth: 3 },
  });
}

/**
 * Every message a side can send must survive a JSON round-trip and its own
 * guard: `postMessage` is structured-clone, so anything that does not survive
 * `JSON.parse(JSON.stringify(x))` is a message we cannot actually send.
 */
describe('canvas protocol — constructors round-trip through their own guard', () => {
  it('accepts every host → webview message', () => {
    const messages = [
      modelMessage(sampleModel(), 1),
      callGraphMessage(sampleGraph(), 1),
      themeMessage('dark'),
    ];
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
      stateChangedMessage({ collapsedEntityIds: ['x#Y', 'x#Z'] }),
      stateChangedMessage({}),
      expandEntityMessage('file:///work/src/library.ts#Book'),
      expandCallMessage('file:///work/src/library.ts#Library.checkout@3:2', LOCATION),
    ];
    for (const message of messages) {
      expect(isCanvasOutbound(JSON.parse(JSON.stringify(message)))).toBe(true);
      expect(isCanvasInbound(message)).toBe(false);
    }
  });

  it('stamps the current protocol version on everything it builds', () => {
    expect(modelMessage(sampleModel(), 0).protocolVersion).toBe(CANVAS_PROTOCOL_VERSION);
    expect(readyMessage().protocolVersion).toBe(CANVAS_PROTOCOL_VERSION);
    expect(expandEntityMessage('x#Y').protocolVersion).toBe(CANVAS_PROTOCOL_VERSION);
  });

  it('is at version 4 — card 28 added the sequence-diagram pair', () => {
    // Pinned deliberately: both guards reject a mismatch, so this constant is
    // the contract between a shipped webview and a shipped host. Changing it
    // without changing a message shape would drop messages for no reason.
    expect(CANVAS_PROTOCOL_VERSION).toBe(4);
  });
});

/**
 * Sequence diagrams on the canvas (boards/project-backlog/28,
 * decisions/14-canvas-sequence-layout.md).
 */
describe('canvas protocol — call graphs', () => {
  it('round-trips a call graph through the inbound guard', () => {
    const message = callGraphMessage(sampleGraph(), 7);
    expect(isCanvasInbound(JSON.parse(JSON.stringify(message)))).toBe(true);
    expect(isCanvasOutbound(message)).toBe(false);
  });

  it('requires a graph-shaped payload, a root, and a finite revision', () => {
    const good = callGraphMessage(sampleGraph(), 7);
    expect(isCanvasInbound({ ...good, graph: { participants: [] } })).toBe(false);
    expect(isCanvasInbound({ ...good, graph: null })).toBe(false);
    // A root is not optional: the sequence layout keys its whole traversal off
    // it, and an empty one would silently produce a diagram of nothing.
    expect(isCanvasInbound({ ...good, graph: { ...sampleGraph(), root: '' } })).toBe(false);
    expect(isCanvasInbound({ ...good, graph: { ...sampleGraph(), calls: null } })).toBe(false);
    expect(isCanvasInbound({ ...good, revision: 'first' })).toBe(false);
    expect(isCanvasInbound({ ...good, revision: Number.NaN })).toBe(false);
  });

  it('validates expandCall — it makes the host open a file and walk from it', () => {
    const good = expandCallMessage('lib.ts#Library.checkout@3:2', LOCATION);
    expect(isCanvasOutbound(good)).toBe(true);
    expect(isCanvasOutbound({ ...good, callNodeId: '' })).toBe(false);
    expect(isCanvasOutbound({ ...good, callNodeId: 42 })).toBe(false);
    expect(isCanvasOutbound({ ...good, location: undefined })).toBe(false);
    expect(isCanvasOutbound({ ...good, location: { uri: URI } })).toBe(false);
    expect(
      isCanvasOutbound({ ...good, location: { uri: 1, range: LOCATION.range } }),
    ).toBe(false);
  });
});

/**
 * The export round trip (boards/project-backlog/11, features/export.feature).
 *
 * These are the first request/response messages on the bridge, so the guards
 * carry more than a type check: a `requestId` the host can correlate on, a
 * format it knows how to turn into bytes, and — for a result — a payload that
 * is not empty, because an empty one would be written to disk as a zero-byte
 * file that looks like a successful export.
 */
describe('canvas protocol — export', () => {
  it('round-trips a request through the inbound guard', () => {
    for (const format of ['svg', 'png'] as const) {
      const message = requestExportMessage('req-1', format, 2);
      expect(isCanvasInbound(JSON.parse(JSON.stringify(message)))).toBe(true);
      expect(isCanvasOutbound(message)).toBe(false);
    }
  });

  it('round-trips a result and a failure through the outbound guard', () => {
    const result = exportResultMessage('req-1', 'svg', '<svg></svg>');
    const failure = exportFailedMessage('req-1', 'nothing to export');
    for (const message of [result, failure]) {
      expect(isCanvasOutbound(JSON.parse(JSON.stringify(message)))).toBe(true);
      expect(isCanvasInbound(message)).toBe(false);
    }
  });

  it('rejects a request with no id, an unknown format, or a nonsense scale', () => {
    const good = requestExportMessage('req-1', 'png', 2);
    expect(isCanvasInbound({ ...good, requestId: '' })).toBe(false);
    expect(isCanvasInbound({ ...good, format: 'pdf' })).toBe(false);
    expect(isCanvasInbound({ ...good, scale: 0 })).toBe(false);
    expect(isCanvasInbound({ ...good, scale: -1 })).toBe(false);
    // NaN and Infinity survive a JSON round trip as null, which is not finite.
    expect(isCanvasInbound({ ...good, scale: null })).toBe(false);
  });

  it('rejects an empty export payload — a zero-byte file is not a successful export', () => {
    const good = exportResultMessage('req-1', 'svg', '<svg></svg>');
    expect(isCanvasOutbound({ ...good, data: '' })).toBe(false);
    expect(isCanvasOutbound({ ...good, requestId: '' })).toBe(false);
    expect(isCanvasOutbound({ ...good, format: 'pdf' })).toBe(false);
    expect(isCanvasOutbound({ ...exportFailedMessage('r', 'x'), message: 7 })).toBe(false);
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
    expect(isCanvasOutbound({ ...good, state: { collapsedEntityIds: [] } })).toBe(true);
    expect(isCanvasOutbound({ ...good, state: { collapsedEntityIds: ['a', 2] } })).toBe(false);
    expect(isCanvasOutbound({ ...good, state: { collapsedEntityIds: 'a' } })).toBe(false);
    // Unknown extra keys are tolerated — a newer webview may persist more.
    expect(isCanvasOutbound({ ...good, state: { future: true } })).toBe(true);
  });

  it('validates expandEntity — it makes the host re-harvest a file', () => {
    const good = expandEntityMessage('file:///work/src/library.ts#Book');
    expect(isCanvasOutbound(good)).toBe(true);
    expect(isCanvasOutbound({ ...good, entityId: '' })).toBe(false);
    expect(isCanvasOutbound({ ...good, entityId: 42 })).toBe(false);
    expect(isCanvasOutbound({ ...good, entityId: undefined })).toBe(false);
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
