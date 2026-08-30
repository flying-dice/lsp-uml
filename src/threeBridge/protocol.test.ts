/**
 * The 3D view's message guards (boards/project-backlog/30).
 *
 * The asymmetry the module documents is what these tests are mostly about:
 * webview → host is validated field by field because `revealLocation` makes the
 * host open a document, while host → webview is a shape check on a scene the
 * host built moments ago.
 *
 * One rule is specific to this view: a `scene` whose
 * `meta.staticCallDisclosure` is missing or empty is **rejected**, not drawn.
 * Decision 16 makes carrying the disclosure a property of the data, and a guard
 * that let a stripped scene through would make that guarantee decorative.
 */

import { describe, expect, it } from 'vitest';

import type { Scene3dModel } from '../ir';
import { STATIC_CALL_DISCLOSURE, buildScene3dModel, createModel } from '../ir';
import {
  THREE_PROTOCOL_VERSION,
  isThreeInbound,
  isThreeOutbound,
  sceneMessage,
  threeReadyMessage,
  threeRevealLocationMessage,
  threeStateChangedMessage,
  threeThemeMessage,
} from './protocol';
import { CANVAS_PROTOCOL_VERSION } from '../canvasBridge';

const SCENE: Scene3dModel = buildScene3dModel(
  createModel({ meta: { generatedAt: '2026-08-30T00:00:00.000Z' } }),
);

const LOCATION = {
  uri: 'file:///w/src/domain/media.ts',
  range: { start: { line: 3, character: 2 }, end: { line: 3, character: 9 } },
};

describe('versioning', () => {
  it('is version 1 — a new surface, not a canvas revision', () => {
    expect(THREE_PROTOCOL_VERSION).toBe(1);
  });

  it('leaves the canvas protocol alone', () => {
    // Card 30's brief, and the reason this bridge exists as its own module: a
    // shipped webview must not be made to re-validate for an experiment.
    expect(CANVAS_PROTOCOL_VERSION).toBe(4);
  });

  it('rejects a message stamped with another version', () => {
    expect(isThreeInbound({ ...sceneMessage(SCENE, 1), protocolVersion: 99 })).toBe(false);
    expect(isThreeOutbound({ ...threeReadyMessage(), protocolVersion: 99 })).toBe(false);
    // Including the canvas's, which shares field names but not meanings.
    expect(isThreeOutbound({ protocolVersion: CANVAS_PROTOCOL_VERSION, type: 'ready' })).toBe(false);
  });
});

describe('isThreeInbound', () => {
  it('accepts what the constructors build', () => {
    expect(isThreeInbound(sceneMessage(SCENE, 1))).toBe(true);
    expect(isThreeInbound(threeThemeMessage('dark'))).toBe(true);
    expect(isThreeInbound(threeThemeMessage('high-contrast-light'))).toBe(true);
  });

  it('rejects a scene missing any of its three collections', () => {
    for (const key of ['spheres', 'links', 'flows'] as const) {
      const broken = { ...SCENE, [key]: undefined };
      expect(isThreeInbound(sceneMessage(broken as unknown as Scene3dModel, 1))).toBe(false);
    }
  });

  it('rejects a scene that lost its static-call disclosure', () => {
    const stripped = { ...SCENE, meta: { ...SCENE.meta, staticCallDisclosure: '' } };
    expect(isThreeInbound(sceneMessage(stripped, 1))).toBe(false);

    const absent = { ...SCENE, meta: { ...SCENE.meta } } as { meta: Record<string, unknown> };
    delete absent.meta.staticCallDisclosure;
    expect(isThreeInbound(sceneMessage(absent as unknown as Scene3dModel, 1))).toBe(false);

    expect(isThreeInbound(sceneMessage(SCENE, 1))).toBe(true);
    expect(SCENE.meta.staticCallDisclosure).toBe(STATIC_CALL_DISCLOSURE);
  });

  it('rejects a revision that is not a finite number', () => {
    // NaN and Infinity survive a JSON round trip as `null`, and a null revision
    // compares as newer than everything.
    for (const revision of [Number.NaN, Number.POSITIVE_INFINITY, null, '2']) {
      expect(isThreeInbound({ ...sceneMessage(SCENE, 1), revision })).toBe(false);
    }
  });

  it('rejects an unknown theme kind and an unknown type', () => {
    expect(isThreeInbound({ ...threeThemeMessage('dark'), kind: 'sepia' })).toBe(false);
    expect(isThreeInbound({ protocolVersion: THREE_PROTOCOL_VERSION, type: 'nope' })).toBe(false);
  });

  it('rejects non-objects', () => {
    for (const value of [undefined, null, 7, 'scene', []]) {
      expect(isThreeInbound(value)).toBe(false);
    }
  });
});

describe('isThreeOutbound', () => {
  it('accepts what the constructors build', () => {
    expect(isThreeOutbound(threeReadyMessage())).toBe(true);
    expect(isThreeOutbound(threeRevealLocationMessage(LOCATION))).toBe(true);
    expect(isThreeOutbound(threeStateChangedMessage({}))).toBe(true);
    expect(
      isThreeOutbound(threeStateChangedMessage({ camera: { x: 1, y: 2, z: 3 }, animating: false })),
    ).toBe(true);
  });

  it('validates a reveal location field by field', () => {
    // This one makes the host open a file, so it is the real trust boundary.
    expect(isThreeOutbound({ ...threeRevealLocationMessage(LOCATION), location: undefined })).toBe(
      false,
    );
    expect(
      isThreeOutbound({
        ...threeRevealLocationMessage(LOCATION),
        location: { uri: 'file:///x', range: { start: { line: 1 }, end: { line: 2, character: 0 } } },
      }),
    ).toBe(false);
    expect(
      isThreeOutbound({
        ...threeRevealLocationMessage(LOCATION),
        location: { ...LOCATION, range: { ...LOCATION.range, start: { line: Number.NaN, character: 0 } } },
      }),
    ).toBe(false);
    expect(
      isThreeOutbound({ ...threeRevealLocationMessage(LOCATION), location: { ...LOCATION, uri: 3 } }),
    ).toBe(false);
  });

  it('rejects a persisted state whose camera is not three finite numbers', () => {
    for (const camera of [{ x: 1, y: 2 }, { x: 1, y: 2, z: Number.NaN }, 'far away', null]) {
      expect(isThreeOutbound(threeStateChangedMessage({ camera } as never))).toBe(false);
    }
  });

  it('rejects a non-boolean animating flag', () => {
    expect(isThreeOutbound(threeStateChangedMessage({ animating: 'yes' } as never))).toBe(false);
  });

  it('rejects an unknown type', () => {
    expect(isThreeOutbound({ protocolVersion: THREE_PROTOCOL_VERSION, type: 'expandEntity' })).toBe(
      false,
    );
  });
});

describe('constructors', () => {
  it('stamp the version so a new call site cannot forget it', () => {
    const built = [
      sceneMessage(SCENE, 3),
      threeThemeMessage('light'),
      threeReadyMessage(),
      threeRevealLocationMessage(LOCATION),
      threeStateChangedMessage({ animating: true }),
    ];
    for (const message of built) {
      expect(message.protocolVersion).toBe(THREE_PROTOCOL_VERSION);
    }
  });

  it('round-trips a scene through JSON, as postMessage will', () => {
    const message = sceneMessage(SCENE, 1);
    expect(isThreeInbound(JSON.parse(JSON.stringify(message)))).toBe(true);
  });
});
