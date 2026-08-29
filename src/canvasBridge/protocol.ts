/**
 * The typed message bridge between the extension host and the canvas webview
 * (CLAUDE.md hard boundary 3: the webview talks to the host only through this).
 *
 * This module is the *shared* half of the bridge — the one file imported by
 * both sides:
 *
 * ```
 * src/canvas/canvasPanel.ts   ──┐
 *                               ├──> src/canvasBridge/protocol.ts
 * webview/canvas/src/bridge.ts ─┘
 * ```
 *
 * It therefore imports nothing but types from `src/ir` — no `vscode`, no DOM,
 * no adapter — so the same source compiles under the extension host's CommonJS
 * build, under esbuild's browser build, and under bare vitest. That is also why
 * it does not live inside `src/canvas/` (which imports `vscode`) or inside
 * `webview/` (which the host must not reach into).
 *
 * ## Versioning
 *
 * Every message carries {@link CANVAS_PROTOCOL_VERSION}, and both guards reject
 * a message whose version does not match. The two sides are always shipped
 * together in one VSIX, so a mismatch means a stale webview restored from
 * `getState` after an extension update: dropping those messages is the right
 * failure mode — the webview re-announces `ready` and the host re-sends the
 * model at the current version.
 *
 * Bump the constant whenever a message's shape changes incompatibly.
 *
 * ## Trust
 *
 * Webview → host messages are the real trust boundary: `revealLocation` makes
 * the host open a document, so {@link isCanvasOutbound} validates it field by
 * field. Host → webview messages are checked for *shape* only — `model` is a
 * `UmlModel` the host just built, and deep-validating a few thousand entities on
 * every delivery would cost more than it could ever catch.
 */

import type { SourceLocation, UmlModel } from '../ir';

/** Bumped when a message shape below changes incompatibly. */
export const CANVAS_PROTOCOL_VERSION = 1;

/**
 * The active VS Code colour theme, mapped from `vscode.ColorThemeKind`. The
 * webview also gets `body.vscode-*` classes for free, but an explicit message
 * means the canvas can react in one place instead of observing the DOM.
 */
export type CanvasThemeKind = 'light' | 'dark' | 'high-contrast' | 'high-contrast-light';

/** Viewport as svelte-flow reports it; persisted so a reopened tab looks the same. */
export interface CanvasViewport {
  readonly x: number;
  readonly y: number;
  readonly zoom: number;
}

/**
 * What the webview persists through `getState`/`setState`. Deliberately tiny:
 * `retainContextWhenHidden` is off, so this is rebuilt-from-nothing state, and
 * anything expensive (the model, the layout) is re-sent by the host instead.
 */
export interface CanvasPersistedState {
  readonly viewport?: CanvasViewport;
  readonly selectedEntityId?: string;
}

// ---------------------------------------------------------------------------
// Host → webview
// ---------------------------------------------------------------------------

/** A new model to draw. `revision` increases; the webview ignores stale ones. */
export interface CanvasModelMessage {
  readonly protocolVersion: number;
  readonly type: 'model';
  readonly model: UmlModel;
  readonly revision: number;
}

/** The active colour theme changed (or is being announced for the first time). */
export interface CanvasThemeMessage {
  readonly protocolVersion: number;
  readonly type: 'theme';
  readonly kind: CanvasThemeKind;
}

export type CanvasInbound = CanvasModelMessage | CanvasThemeMessage;

// ---------------------------------------------------------------------------
// Webview → host
// ---------------------------------------------------------------------------

/** The webview booted, restored its persisted state, and is listening. */
export interface CanvasReadyMessage {
  readonly protocolVersion: number;
  readonly type: 'ready';
}

/** "Open this in the editor" — a node click, and later a member click. */
export interface CanvasRevealLocationMessage {
  readonly protocolVersion: number;
  readonly type: 'revealLocation';
  readonly location: SourceLocation;
}

/** Viewport/selection moved; the host does nothing but the webview persists it. */
export interface CanvasStateChangedMessage {
  readonly protocolVersion: number;
  readonly type: 'stateChanged';
  readonly state: CanvasPersistedState;
}

export type CanvasOutbound =
  | CanvasReadyMessage
  | CanvasRevealLocationMessage
  | CanvasStateChangedMessage;

// ---------------------------------------------------------------------------
// Guards
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** A finite number — rejects `NaN` and `Infinity`, which survive JSON round-trips as `null`. */
function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isVersioned(value: unknown): value is Record<string, unknown> {
  return isRecord(value) && value.protocolVersion === CANVAS_PROTOCOL_VERSION;
}

/**
 * Shape check for a `UmlModel`, not a validation of one. See "Trust" above.
 */
function isUmlModelLike(value: unknown): value is UmlModel {
  return (
    isRecord(value) &&
    Array.isArray(value.entities) &&
    Array.isArray(value.relationships) &&
    isRecord(value.meta)
  );
}

function isPositionLike(value: unknown): boolean {
  return isRecord(value) && isFiniteNumber(value.line) && isFiniteNumber(value.character);
}

function isRangeLike(value: unknown): boolean {
  return isRecord(value) && isPositionLike(value.start) && isPositionLike(value.end);
}

function isSourceLocationLike(value: unknown): value is SourceLocation {
  return isRecord(value) && typeof value.uri === 'string' && isRangeLike(value.range);
}

function isViewportLike(value: unknown): boolean {
  return (
    isRecord(value) && isFiniteNumber(value.x) && isFiniteNumber(value.y) && isFiniteNumber(value.zoom)
  );
}

function isPersistedStateLike(value: unknown): value is CanvasPersistedState {
  if (!isRecord(value)) {
    return false;
  }
  if (value.viewport !== undefined && !isViewportLike(value.viewport)) {
    return false;
  }
  return value.selectedEntityId === undefined || typeof value.selectedEntityId === 'string';
}

const THEME_KINDS: readonly string[] = ['light', 'dark', 'high-contrast', 'high-contrast-light'];

/** Host → webview. Anything that fails this is dropped by the canvas. */
export function isCanvasInbound(value: unknown): value is CanvasInbound {
  if (!isVersioned(value)) {
    return false;
  }
  if (value.type === 'model') {
    return isUmlModelLike(value.model) && isFiniteNumber(value.revision);
  }
  return value.type === 'theme' && typeof value.kind === 'string' && THEME_KINDS.includes(value.kind);
}

/** Webview → host. Anything that fails this is ignored by the panel. */
export function isCanvasOutbound(value: unknown): value is CanvasOutbound {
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
// Both sides build messages through these rather than object literals, so the
// version stamp can never be forgotten on a new call site.

export function modelMessage(model: UmlModel, revision: number): CanvasModelMessage {
  return { protocolVersion: CANVAS_PROTOCOL_VERSION, type: 'model', model, revision };
}

export function themeMessage(kind: CanvasThemeKind): CanvasThemeMessage {
  return { protocolVersion: CANVAS_PROTOCOL_VERSION, type: 'theme', kind };
}

export function readyMessage(): CanvasReadyMessage {
  return { protocolVersion: CANVAS_PROTOCOL_VERSION, type: 'ready' };
}

export function revealLocationMessage(location: SourceLocation): CanvasRevealLocationMessage {
  return { protocolVersion: CANVAS_PROTOCOL_VERSION, type: 'revealLocation', location };
}

export function stateChangedMessage(state: CanvasPersistedState): CanvasStateChangedMessage {
  return { protocolVersion: CANVAS_PROTOCOL_VERSION, type: 'stateChanged', state };
}
