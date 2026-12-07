import { describe, expect, it } from 'vitest';

import {
  CANVAS_PROTOCOL_VERSION,
  isCanvasOutbound,
  themeMessage,
} from '../../../src/canvasBridge/protocol';
import type { SourceLocation } from '../../../src/ir';
import { createBridge, type VsCodeApi } from './bridge';

const LOCATION: SourceLocation = {
  uri: 'file:///work/src/library.ts',
  range: { start: { line: 4, character: 2 }, end: { line: 9, character: 3 } },
};

/** The five lines of `acquireVsCodeApi()` the bridge actually uses. */
function fakeApi(initial: unknown = undefined): VsCodeApi & { sent: unknown[]; stored: unknown } {
  const api = {
    sent: [] as unknown[],
    stored: initial,
    postMessage(message: unknown) {
      api.sent.push(message);
    },
    getState() {
      return api.stored;
    },
    setState(state: unknown) {
      api.stored = state;
    },
  };
  return api;
}

describe('createBridge — outbound', () => {
  it('sends only messages the host will accept', () => {
    const api = fakeApi();
    const bridge = createBridge(api);

    bridge.ready();
    const proxiedLocation = new Proxy({
      ...LOCATION,
      range: new Proxy({
        start: new Proxy(LOCATION.range.start, {}),
        end: new Proxy(LOCATION.range.end, {}),
      }, {}),
    }, {});
    bridge.revealLocation(proxiedLocation);
    bridge.persist({ viewport: { x: 1, y: 2, zoom: 0.5 } });
    bridge.expandEntity('file:///work/src/library.ts#Book');
    bridge.expandCall('file:///work/src/library.ts#Library.checkout@3:2', proxiedLocation);

    expect(api.sent).toHaveLength(5);
    for (const message of api.sent) {
      // The host's own guard is the acceptance criterion, and it must survive
      // the structured clone postMessage performs.
      expect(isCanvasOutbound(structuredClone(message))).toBe(true);
    }
    expect(api.sent[0]).toEqual({ protocolVersion: CANVAS_PROTOCOL_VERSION, type: 'ready' });
    expect(api.sent[1]).toMatchObject({ type: 'revealLocation', location: LOCATION });
    expect(api.sent[3]).toMatchObject({
      type: 'expandEntity',
      entityId: 'file:///work/src/library.ts#Book',
    });
    // Card 28: the identity the host merges on, plus the location it walks
    // from — see the note on `CanvasExpandCallMessage`.
    expect(api.sent[4]).toMatchObject({
      type: 'expandCall',
      callNodeId: 'file:///work/src/library.ts#Library.checkout@3:2',
      location: LOCATION,
    });
  });
});

describe('createBridge — persist', () => {
  it('merges patches, writes them through setState, and mirrors them to the host', () => {
    const api = fakeApi();
    const bridge = createBridge(api);

    bridge.persist({ viewport: { x: 1, y: 2, zoom: 0.5 } });
    const merged = bridge.persist({ selectedEntityId: 'file:///a.ts#Book' });

    expect(merged).toEqual({
      viewport: { x: 1, y: 2, zoom: 0.5 },
      selectedEntityId: 'file:///a.ts#Book',
    });
    expect(api.stored).toEqual(merged);
    expect(api.sent.at(-1)).toMatchObject({ type: 'stateChanged', state: merged });
  });

  it('treats an explicit undefined as "clear this key"', () => {
    const api = fakeApi();
    const bridge = createBridge(api);
    bridge.persist({ selectedEntityId: 'x#Y' });

    const cleared = bridge.persist({ selectedEntityId: undefined });

    expect('selectedEntityId' in cleared).toBe(false);
    // ...and the cleared shape must still pass the host's guard, which an
    // explicit `undefined` property would not survive JSON serialisation into.
    expect(isCanvasOutbound(JSON.parse(JSON.stringify(api.sent.at(-1))))).toBe(true);
  });
});

describe('createBridge — restore', () => {
  it('restores a well-formed persisted state', () => {
    const stored = {
      viewport: { x: -40, y: 12, zoom: 1.5 },
      selectedEntityId: 'x#Y',
      collapsedEntityIds: ['x#Y', 'x#Z'],
    };
    expect(createBridge(fakeApi(stored)).restored).toEqual(stored);
  });

  it('round-trips the collapsed set, which is what makes collapse survive a hide', () => {
    // features/canvas-interaction.feature's collapse scenario, end to end on
    // this side: the canvas persists the set, the host's guard accepts it, and
    // a fresh webview reads it back.
    const api = fakeApi();
    const bridge = createBridge(api);
    bridge.persist({ collapsedEntityIds: ['a#B'] });

    expect(isCanvasOutbound(JSON.parse(JSON.stringify(api.sent.at(-1))))).toBe(true);
    expect(createBridge(fakeApi(api.stored)).restored.collapsedEntityIds).toEqual(['a#B']);
  });

  it('starts empty when there is nothing persisted', () => {
    expect(createBridge(fakeApi()).restored).toEqual({});
    expect(createBridge(fakeApi(null)).restored).toEqual({});
  });

  it('discards a persisted blob it does not recognise rather than failing to boot', () => {
    // An older build's state shape, or a half-written one. The canvas must
    // still open — the host re-sends the model regardless.
    expect(createBridge(fakeApi('nonsense')).restored).toEqual({});
    expect(createBridge(fakeApi({ viewport: { x: 1, y: 2 } })).restored).toEqual({});
    expect(createBridge(fakeApi({ viewport: { x: 1, y: 2, zoom: 'big' } })).restored).toEqual({});
    expect(createBridge(fakeApi({ selectedEntityId: 42 })).restored).toEqual({});
    expect(createBridge(fakeApi({ collapsedEntityIds: 'x#Y' })).restored).toEqual({});
    expect(createBridge(fakeApi({ collapsedEntityIds: ['x#Y', 7] })).restored).toEqual({});
    // A partially valid blob keeps the valid half.
    expect(createBridge(fakeApi({ viewport: null, selectedEntityId: 'x#Y' })).restored).toEqual({
      selectedEntityId: 'x#Y',
    });
  });
});

describe('createBridge — accept', () => {
  it('passes through a valid inbound message', () => {
    const bridge = createBridge(fakeApi());
    const message = themeMessage('light');
    expect(bridge.accept(JSON.parse(JSON.stringify(message)))).toEqual(message);
  });

  it('rejects anything else', () => {
    const bridge = createBridge(fakeApi());
    for (const value of [undefined, null, 'theme', { type: 'theme', kind: 'light' }, {}]) {
      expect(bridge.accept(value)).toBeUndefined();
    }
    // Including our own outbound messages, which bounce around the same
    // `message` event in some webview hosts.
    expect(bridge.accept({ protocolVersion: CANVAS_PROTOCOL_VERSION, type: 'ready' })).toBeUndefined();
  });
});

/**
 * The export answer (boards/project-backlog/11). The bridge is the only place
 * in the canvas app allowed to speak to the host, so the export handler in
 * `App.svelte` posts through here and nowhere else.
 */
describe('createBridge — export answers', () => {
  it('sends a result the host will accept, for both formats', () => {
    const api = fakeApi();
    const bridge = createBridge(api);

    bridge.exportResult('req-1', 'svg', '<svg></svg>');
    bridge.exportResult('req-2', 'png', 'iVBORw0KGgo=');

    expect(api.sent).toHaveLength(2);
    for (const message of api.sent) {
      expect(isCanvasOutbound(message)).toBe(true);
      expect((message as { protocolVersion: number }).protocolVersion).toBe(
        CANVAS_PROTOCOL_VERSION,
      );
    }
  });

  it('sends a failure the host will accept', () => {
    const api = fakeApi();
    createBridge(api).exportFailed('req-1', 'there is no diagram on the canvas yet');
    expect(isCanvasOutbound(api.sent[0])).toBe(true);
  });

  it('accepts an export request from the host', () => {
    const api = fakeApi();
    const bridge = createBridge(api);
    const request = {
      protocolVersion: CANVAS_PROTOCOL_VERSION,
      type: 'requestExport',
      requestId: 'req-1',
      format: 'png',
      scale: 2,
    };
    expect(bridge.accept(request)).toEqual(request);
    // A request from an older host is dropped rather than half-answered.
    expect(bridge.accept({ ...request, protocolVersion: 1 })).toBeUndefined();
  });
});
