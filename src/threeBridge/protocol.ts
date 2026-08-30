/**
 * The typed message bridge between the extension host and the **3D system
 * view** webview (boards/project-backlog/30, decisions/16-3d-system-view.md).
 *
 * ```
 * src/three/threePanel.ts    ──┐
 *                              ├──> src/threeBridge/protocol.ts
 * webview/three/src/bridge.ts ─┘
 * ```
 *
 * ## Why this is not in `src/canvasBridge/`
 *
 * The canvas protocol is at version 4 and is shared by a shipped, tested
 * webview with three views and an export round trip. Adding `scene` to it would
 * push it to version 5 and force that webview to re-validate for a message it
 * will never receive, so that an *experiment* could reuse four guard helpers.
 *
 * Keeping the surfaces separate is what makes the 3D view deletable in one
 * commit, and lets its shape move freely while it is still being designed.
 * `CANVAS_PROTOCOL_VERSION` is untouched by this card.
 *
 * ## Trust
 *
 * The same asymmetry the canvas bridge documents, for the same reason. Webview
 * → host is the real boundary — `revealLocation` makes the host open a
 * document — so it is validated field by field down to `line`/`character` being
 * finite numbers. Host → webview is a shape check: `scene` is a
 * `Scene3dModel` the host built moments ago.
 *
 * ## Version history
 *
 * - **1** — card 30: `scene`/`theme` in; `ready`/`revealLocation`/
 *   `stateChanged` out.
 */

import type { Scene3dModel, SourceLocation } from '../ir';
import {
  isFiniteNumber,
  isRecord,
  isSourceLocationLike,
  isVersioned as isVersionedAs,
  isWebviewThemeKind,
} from '../webviewRpc/bridgeGuards';
import type { WebviewThemeKind } from '../webviewRpc/bridgeGuards';

/** Bumped when a message shape below changes incompatibly. */
export const THREE_PROTOCOL_VERSION = 1;

/**
 * The active VS Code colour theme. The webview also reads `--vscode-*` custom
 * properties for its DOM chrome, but a WebGL scene paints from JavaScript
 * values, not CSS, so it needs the kind as data.
 *
 * An **alias** of the shared vocabulary (src/webviewRpc/themeKind.ts), not a
 * restatement of it — this and `CanvasThemeKind` were the same four members
 * written twice. The name stays so nothing on either side of this bridge had to
 * change; the protocols themselves remain separate (see "Why this is not in
 * src/canvasBridge" above).
 */
export type ThreeThemeKind = WebviewThemeKind;

/** Where the camera is, as a spherical offset from the orbit target. */
export interface ThreeCameraState {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/**
 * What the webview persists through `getState`/`setState`. Tiny on purpose:
 * `retainContextWhenHidden` is off, so this is rebuilt-from-nothing state and
 * the scene itself is re-sent by the host.
 */
export interface ThreePersistedState {
  readonly camera?: ThreeCameraState;
  /** Whether pulse animation is running. Persisted so a paused view stays paused. */
  readonly animating?: boolean;
}

// ---------------------------------------------------------------------------
// Host → webview
// ---------------------------------------------------------------------------

/** A new scene to draw. `revision` increases; the webview ignores stale ones. */
export interface ThreeSceneMessage {
  readonly protocolVersion: number;
  readonly type: 'scene';
  readonly scene: Scene3dModel;
  readonly revision: number;
}

export interface ThreeThemeMessage {
  readonly protocolVersion: number;
  readonly type: 'theme';
  readonly kind: ThreeThemeKind;
}

export type ThreeInbound = ThreeSceneMessage | ThreeThemeMessage;

// ---------------------------------------------------------------------------
// Webview → host
// ---------------------------------------------------------------------------

/** The webview booted, restored its persisted state, and is listening. */
export interface ThreeReadyMessage {
  readonly protocolVersion: number;
  readonly type: 'ready';
}

/** A sphere was clicked: open its declaration. */
export interface ThreeRevealLocationMessage {
  readonly protocolVersion: number;
  readonly type: 'revealLocation';
  readonly location: SourceLocation;
}

/** Camera moved or animation was toggled; persisted webview-side only. */
export interface ThreeStateChangedMessage {
  readonly protocolVersion: number;
  readonly type: 'stateChanged';
  readonly state: ThreePersistedState;
}

export type ThreeOutbound =
  | ThreeReadyMessage
  | ThreeRevealLocationMessage
  | ThreeStateChangedMessage;

// ---------------------------------------------------------------------------
// Guards
// ---------------------------------------------------------------------------

// The shape-agnostic primitives — `isRecord`, `isFiniteNumber`,
// `isPositionLike`/`isRangeLike`/`isSourceLocationLike`, the version check and
// the theme vocabulary — come from src/webviewRpc/bridgeGuards.ts, shared with
// the canvas bridge. Everything below is *this* protocol's own message shapes,
// which stay here: sharing six primitives is not the same as merging two
// protocols, and the version constants are still independent.

function isVersioned(value: unknown): value is Record<string, unknown> {
  return isVersionedAs(value, THREE_PROTOCOL_VERSION);
}

/**
 * Shape check for a `Scene3dModel`, not a validation of one — see "Trust".
 * `meta.staticCallDisclosure` is part of the check because the view is
 * contractually not allowed to draw pulses without it
 * (decisions/16-3d-system-view.md): a scene that lost it in transit must be
 * dropped, not rendered.
 */
function isScene3dModelLike(value: unknown): value is Scene3dModel {
  return (
    isRecord(value) &&
    Array.isArray(value.spheres) &&
    Array.isArray(value.links) &&
    Array.isArray(value.flows) &&
    isRecord(value.meta) &&
    typeof (value.meta as Record<string, unknown>).staticCallDisclosure === 'string' &&
    ((value.meta as Record<string, unknown>).staticCallDisclosure as string).length > 0
  );
}

function isCameraLike(value: unknown): boolean {
  return isRecord(value) && isFiniteNumber(value.x) && isFiniteNumber(value.y) && isFiniteNumber(value.z);
}

function isPersistedStateLike(value: unknown): value is ThreePersistedState {
  if (!isRecord(value)) {
    return false;
  }
  if (value.camera !== undefined && !isCameraLike(value.camera)) {
    return false;
  }
  return value.animating === undefined || typeof value.animating === 'boolean';
}

/** Host → webview. Anything that fails this is dropped by the view. */
export function isThreeInbound(value: unknown): value is ThreeInbound {
  if (!isVersioned(value)) {
    return false;
  }
  switch (value.type) {
    case 'scene':
      return isScene3dModelLike(value.scene) && isFiniteNumber(value.revision);
    case 'theme':
      return isWebviewThemeKind(value.kind);
    default:
      return false;
  }
}

/** Webview → host. Anything that fails this is ignored by the panel. */
export function isThreeOutbound(value: unknown): value is ThreeOutbound {
  if (!isVersioned(value)) {
    return false;
  }
  switch (value.type) {
    case 'ready':
      return true;
    case 'revealLocation':
      return isSourceLocationLike(value.location);
    case 'stateChanged':
      return isPersistedStateLike(value.state);
    default:
      return false;
  }
}

// ---------------------------------------------------------------------------
// Constructors
// ---------------------------------------------------------------------------
//
// Both sides build messages through these, so the version stamp cannot be
// forgotten at a new call site.

export function sceneMessage(scene: Scene3dModel, revision: number): ThreeSceneMessage {
  return { protocolVersion: THREE_PROTOCOL_VERSION, type: 'scene', scene, revision };
}

export function threeThemeMessage(kind: ThreeThemeKind): ThreeThemeMessage {
  return { protocolVersion: THREE_PROTOCOL_VERSION, type: 'theme', kind };
}

export function threeReadyMessage(): ThreeReadyMessage {
  return { protocolVersion: THREE_PROTOCOL_VERSION, type: 'ready' };
}

export function threeRevealLocationMessage(location: SourceLocation): ThreeRevealLocationMessage {
  return { protocolVersion: THREE_PROTOCOL_VERSION, type: 'revealLocation', location };
}

export function threeStateChangedMessage(state: ThreePersistedState): ThreeStateChangedMessage {
  return { protocolVersion: THREE_PROTOCOL_VERSION, type: 'stateChanged', state };
}
