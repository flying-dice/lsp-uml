/**
 * The webview half of the 3D bridge (boards/project-backlog/30).
 *
 * The same five-line fake `webview/canvas/src/bridge.test.ts` uses, for the
 * same reason: `acquireVsCodeApi` may only be called once per page, so the API
 * is a parameter and the module is testable under bare vitest.
 */

import { describe, expect, it, vi } from 'vitest';

import { THREE_PROTOCOL_VERSION, isThreeOutbound } from '../../../src/threeBridge/protocol';
import { createThreeBridge, type VsCodeApi } from './bridge';

function fakeApi(initial: unknown = undefined): VsCodeApi & { sent: unknown[]; state: unknown } {
  const api = {
    sent: [] as unknown[],
    state: initial,
    postMessage(message: unknown) {
      api.sent.push(message);
    },
    getState() {
      return api.state;
    },
    setState(state: unknown) {
      api.state = state;
    },
  };
  return api;
}

const LOCATION = {
  uri: 'file:///w/src/domain/media.ts',
  range: { start: { line: 3, character: 2 }, end: { line: 3, character: 9 } },
};

describe('outbound messages', () => {
  it('sends only messages the host guard accepts', () => {
    const api = fakeApi();
    const bridge = createThreeBridge(api);

    bridge.ready();
    bridge.revealLocation(LOCATION);
    bridge.persist({ animating: false });

    expect(api.sent).toHaveLength(3);
    for (const message of api.sent) {
      expect(isThreeOutbound(message)).toBe(true);
      expect((message as { protocolVersion: number }).protocolVersion).toBe(THREE_PROTOCOL_VERSION);
    }
  });
});

describe('accept', () => {
  it('passes a well-formed inbound message and drops anything else', () => {
    const bridge = createThreeBridge(fakeApi());
    expect(bridge.accept({ protocolVersion: THREE_PROTOCOL_VERSION, type: 'theme', kind: 'dark' })).toEqual(
      { protocolVersion: THREE_PROTOCOL_VERSION, type: 'theme', kind: 'dark' },
    );
    expect(bridge.accept({ protocolVersion: 99, type: 'theme', kind: 'dark' })).toBeUndefined();
    expect(bridge.accept('hello')).toBeUndefined();
    expect(bridge.accept(undefined)).toBeUndefined();
  });
});

describe('persistence', () => {
  it('merges patches, writes them through setState, and mirrors them to the host', () => {
    const api = fakeApi();
    const bridge = createThreeBridge(api);

    bridge.persist({ camera: { x: 1, y: 2, z: 3 } });
    const state = bridge.persist({ animating: false });

    expect(state).toEqual({ camera: { x: 1, y: 2, z: 3 }, animating: false });
    expect(api.state).toEqual(state);
    expect(api.sent.at(-1)).toMatchObject({ type: 'stateChanged', state });
  });

  it('drops a key set to undefined rather than storing it', () => {
    const api = fakeApi();
    const bridge = createThreeBridge(api);
    bridge.persist({ camera: { x: 1, y: 2, z: 3 } });
    expect(bridge.persist({ camera: undefined })).toEqual({});
  });
});

describe('restore', () => {
  it('reads back a state this build wrote', () => {
    const bridge = createThreeBridge(fakeApi({ camera: { x: 4, y: 5, z: 6 }, animating: false }));
    expect(bridge.restored).toEqual({ camera: { x: 4, y: 5, z: 6 }, animating: false });
  });

  it('discards an older build blob rather than trusting it — the view must still boot', () => {
    for (const blob of [
      { viewport: { x: 1, y: 2, zoom: 3 } },
      { camera: { x: 1, y: 2 } },
      { camera: 'far' },
      { animating: 'yes' },
      'a string',
      42,
      null,
    ]) {
      expect(createThreeBridge(fakeApi(blob)).restored).toEqual({});
    }
  });

  it('survives a getState that throws', () => {
    const api = fakeApi();
    api.getState = vi.fn(() => {
      throw new Error('no storage');
    });
    expect(createThreeBridge(api).restored).toEqual({});
  });

  it('keeps the half of a partial blob that is well formed', () => {
    expect(createThreeBridge(fakeApi({ animating: true, camera: { x: 1 } })).restored).toEqual({
      animating: true,
    });
  });
});
