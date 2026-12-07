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
 * the host open a document, `expandEntity` makes it re-harvest a file and
 * `expandCall` makes it walk call hierarchy from a position, so
 * {@link isCanvasOutbound} validates them field by field. Host → webview
 * messages are checked for *shape* only — `model` is a `UmlModel` and
 * `callGraph` a `CallGraph` the host just built, and deep-validating a few
 * thousand entities on every delivery would cost more than it could ever catch.
 *
 * ## Version history
 *
 * - **1** — card 09's scaffold: `model`/`theme` in, `ready`/`revealLocation`/
 *   `stateChanged` out.
 * - **2** — card 10: adds the `expandEntity` outbound message
 *   (features/canvas-interaction.feature, "Pull in related types on demand") and
 *   `collapsedEntityIds` to {@link CanvasPersistedState} so per-node
 *   expand/collapse survives a hide. Both are additive, but a v1 webview
 *   restored into a v2 host would persist a state the host's guard rejects, so
 *   the version moves.
 * - **3** — card 11: the export round trip (features/export.feature) —
 *   `requestExport` in, `exportResult`/`exportFailed` out. This is the first
 *   *request/response* pair on a channel that was one-way until now, which is
 *   why it carries a `requestId`: the host may have a slow PNG and a fast SVG
 *   in flight at once, and correlating on the id is cheaper than serialising
 *   them. A v2 webview would silently ignore `requestExport` and the host would
 *   sit out its timeout, so the version moves.
 * - **4** — card 28: sequence diagrams on the canvas
 *   (decisions/14-canvas-sequence-layout.md). `callGraph` in, alongside
 *   `model`, so the canvas can be handed either IR structure; `expandCall` out,
 *   for deepening a truncated call from inside the diagram
 *   (features/generate-sequence-diagram.feature). Additive again, but a v3
 *   webview handed a `callGraph` would drop it and sit on an empty canvas
 *   forever, so the version moves.
 */

import type { CallGraph, SourceLocation, UmlModel } from '../ir';
import {
  isFiniteNumber,
  isRecord,
  isSourceLocationLike,
  isVersioned as isVersionedAs,
  isWebviewThemeKind,
} from '../webviewRpc/bridgeGuards';
import type { WebviewThemeKind } from '../webviewRpc/bridgeGuards';

/** Bumped when a message shape below changes incompatibly. */
export const CANVAS_PROTOCOL_VERSION = 4;

/**
 * What the canvas can hand back (boards/project-backlog/11).
 *
 * Both are produced *in the webview*, and for the canvas that is not an
 * implementation detail but the whole point: node positions live in
 * svelte-flow's node array after the user has dragged them, and the host has
 * never been told about them. Only the webview knows what is on screen.
 */
export type CanvasExportFormat = 'svg' | 'png';

/**
 * The active VS Code colour theme, mapped from `vscode.ColorThemeKind`. The
 * webview also gets `body.vscode-*` classes for free, but an explicit message
 * means the canvas can react in one place instead of observing the DOM.
 *
 * An **alias** of the shared vocabulary (src/webviewRpc/themeKind.ts), not a
 * restatement of it: this and `ThreeThemeKind` were the same four members
 * written twice. The name stays so nothing on either side of this bridge had to
 * change — the protocols themselves remain separate (decisions/16).
 */
export type CanvasThemeKind = WebviewThemeKind;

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
  /**
   * Entities whose member compartment the user collapsed
   * (features/canvas-interaction.feature, "Expand and collapse members").
   * Collapsed is the exception, so the *set of exceptions* is what is stored:
   * an entity that arrives in a later model is expanded by default.
   */
  readonly collapsedEntityIds?: readonly string[];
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

/**
 * A new call graph to draw as a sequence diagram (card 28,
 * decisions/14-canvas-sequence-layout.md).
 *
 * A *sibling* of {@link CanvasModelMessage}, not a variant of it: the two IR
 * structures are independent (decisions/08-sequence-call-model.md) and the
 * canvas draws them with two different views. `revision` counts the same
 * sequence as the model's, so a canvas that switches from a class diagram to a
 * sequence diagram never sees a message that looks stale.
 */
export interface CanvasCallGraphMessage {
  readonly protocolVersion: number;
  readonly type: 'callGraph';
  readonly graph: CallGraph;
  readonly revision: number;
}

/** The active colour theme changed (or is being announced for the first time). */
export interface CanvasThemeMessage {
  readonly protocolVersion: number;
  readonly type: 'theme';
  readonly kind: CanvasThemeKind;
}

/**
 * "Hand me the picture you are showing, at the layout it is showing it in."
 * Answered with exactly one {@link CanvasExportResultMessage} or
 * {@link CanvasExportFailedMessage} carrying the same `requestId`.
 */
export interface CanvasRequestExportMessage {
  readonly protocolVersion: number;
  readonly type: 'requestExport';
  readonly requestId: string;
  readonly format: CanvasExportFormat;
  /** Raster multiplier for `png`; ignored for `svg`. */
  readonly scale: number;
}

export type CanvasInbound =
  | CanvasModelMessage
  | CanvasCallGraphMessage
  | CanvasThemeMessage
  | CanvasRequestExportMessage;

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

/**
 * "Harvest the file this entity came from and merge what you find into the
 * model I am showing" — features/canvas-interaction.feature's "Pull in related
 * types on demand".
 *
 * The payload is an {@link import('../ir').EntityId}, i.e. `<uri>#<qualifiedName>`,
 * and it is deliberately the *only* thing the webview gets to say. The host
 * decides what harvesting it implies, runs it through the `SymbolSource` port,
 * merges with `mergeModels`, and answers with an ordinary `model` message at a
 * new revision. The canvas never names a file, a scope, or a provider command.
 */
export interface CanvasExpandEntityMessage {
  readonly protocolVersion: number;
  readonly type: 'expandEntity';
  readonly entityId: string;
}

/**
 * "This call was truncated at the depth limit — go and look at what it calls,
 * and merge that into the diagram I am showing"
 * (features/generate-sequence-diagram.feature, "Expanding depth from within the
 * diagram"; decisions/14-canvas-sequence-layout.md).
 *
 * Two fields, each doing one job:
 *
 * - `callNodeId` is the `CallNodeId` of the callee that was not expanded. It is
 *   the *identity* the host merges on — it is what makes the answer attach to
 *   the node already on screen instead of creating a twin — and it is what the
 *   log line names.
 * - `location` is where to aim the walk. Sending it explicitly, rather than
 *   making the host parse a URI and a position back out of the id, is the same
 *   choice `revealLocation` makes: this is a trust boundary, and a
 *   field-by-field-validated `SourceLocation` is a much smaller thing to trust
 *   than a string-splitting parser.
 *
 * Fire-and-forget. The deeper graph comes back as an ordinary `callGraph`
 * message at a new revision.
 */
export interface CanvasExpandCallMessage {
  readonly protocolVersion: number;
  readonly type: 'expandCall';
  readonly callNodeId: string;
  readonly location: SourceLocation;
}

/**
 * The picture, as text: SVG markup for `svg`, base64 (no data-URI prefix) for
 * `png`. Base64 rather than bytes because host↔webview `postMessage` is a JSON
 * channel — a `Uint8Array` arrives as an object with numeric keys.
 */
export interface CanvasExportResultMessage {
  readonly protocolVersion: number;
  readonly type: 'exportResult';
  readonly requestId: string;
  readonly format: CanvasExportFormat;
  readonly data: string;
}

/** Nothing to export (no model yet), or rasterising failed. */
export interface CanvasExportFailedMessage {
  readonly protocolVersion: number;
  readonly type: 'exportFailed';
  readonly requestId: string;
  readonly message: string;
}

export type CanvasOutbound =
  | CanvasReadyMessage
  | CanvasRevealLocationMessage
  | CanvasStateChangedMessage
  | CanvasExpandEntityMessage
  | CanvasExpandCallMessage
  | CanvasExportResultMessage
  | CanvasExportFailedMessage;

// ---------------------------------------------------------------------------
// Guards
// ---------------------------------------------------------------------------

// The shape-agnostic primitives — `isRecord`, `isFiniteNumber`,
// `isPositionLike`/`isRangeLike`/`isSourceLocationLike`, the version check and
// the theme vocabulary — come from src/webviewRpc/bridgeGuards.ts, which the 3D
// bridge shares. Everything below is *this* protocol's own message shapes,
// which stay here (decisions/16).

function isVersioned(value: unknown): value is Record<string, unknown> {
  return isVersionedAs(value, CANVAS_PROTOCOL_VERSION);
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

/**
 * Shape check for a `CallGraph`, on the same terms as
 * {@link isUmlModelLike} — see "Trust" above. `root` is checked as a non-empty
 * string because the sequence view keys its whole traversal off it.
 */
function isCallGraphLike(value: unknown): value is CallGraph {
  return (
    isRecord(value) &&
    typeof value.root === 'string' &&
    value.root.length > 0 &&
    Array.isArray(value.participants) &&
    Array.isArray(value.nodes) &&
    Array.isArray(value.calls) &&
    isRecord(value.meta)
  );
}

function isViewportLike(value: unknown): boolean {
  return (
    isRecord(value) && isFiniteNumber(value.x) && isFiniteNumber(value.y) && isFiniteNumber(value.zoom)
  );
}

function isStringArray(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function isPersistedStateLike(value: unknown): value is CanvasPersistedState {
  if (!isRecord(value)) {
    return false;
  }
  if (value.viewport !== undefined && !isViewportLike(value.viewport)) {
    return false;
  }
  if (value.collapsedEntityIds !== undefined && !isStringArray(value.collapsedEntityIds)) {
    return false;
  }
  return value.selectedEntityId === undefined || typeof value.selectedEntityId === 'string';
}

const EXPORT_FORMATS: readonly string[] = ['svg', 'png'];

function isRequestId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function isExportFormat(value: unknown): value is CanvasExportFormat {
  return typeof value === 'string' && EXPORT_FORMATS.includes(value);
}

/** Host → webview. Anything that fails this is dropped by the canvas. */
export function isCanvasInbound(value: unknown): value is CanvasInbound {
  if (!isVersioned(value)) {
    return false;
  }
  switch (value.type) {
    case 'model':
      return isUmlModelLike(value.model) && isFiniteNumber(value.revision);
    case 'callGraph':
      return isCallGraphLike(value.graph) && isFiniteNumber(value.revision);
    case 'theme':
      return isWebviewThemeKind(value.kind);
    case 'requestExport':
      return (
        isRequestId(value.requestId) &&
        isExportFormat(value.format) &&
        isFiniteNumber(value.scale) &&
        value.scale > 0
      );
    default:
      return false;
  }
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
    case 'expandEntity':
      // Non-empty because the host splits it into a URI it will open
      // (`parseEntityId`); an empty string could only ever be a bug.
      return typeof value.entityId === 'string' && value.entityId.length > 0;
    case 'expandCall':
      // Both halves matter: the host opens `location` and walks from it, and it
      // merges the answer onto `callNodeId`. A message missing either would
      // produce a walk with nowhere to land.
      return (
        typeof value.callNodeId === 'string' &&
        value.callNodeId.length > 0 &&
        isSourceLocationLike(value.location)
      );
    case 'exportResult':
      return (
        isRequestId(value.requestId) &&
        isExportFormat(value.format) &&
        typeof value.data === 'string' &&
        // An empty payload is a failure wearing a success's clothes: the host
        // would happily write a zero-byte `.svg`.
        value.data.length > 0
      );
    case 'exportFailed':
      return isRequestId(value.requestId) && typeof value.message === 'string';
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

export function callGraphMessage(graph: CallGraph, revision: number): CanvasCallGraphMessage {
  return { protocolVersion: CANVAS_PROTOCOL_VERSION, type: 'callGraph', graph, revision };
}

export function themeMessage(kind: CanvasThemeKind): CanvasThemeMessage {
  return { protocolVersion: CANVAS_PROTOCOL_VERSION, type: 'theme', kind };
}

export function readyMessage(): CanvasReadyMessage {
  return { protocolVersion: CANVAS_PROTOCOL_VERSION, type: 'ready' };
}

function copySourceLocation({ uri, range: { start, end } }: SourceLocation): SourceLocation {
  return {
    uri,
    range: {
      start: { line: start.line, character: start.character },
      end: { line: end.line, character: end.character },
    },
  };
}

export function revealLocationMessage(location: SourceLocation): CanvasRevealLocationMessage {
  return { protocolVersion: CANVAS_PROTOCOL_VERSION, type: 'revealLocation', location: copySourceLocation(location) };
}

export function stateChangedMessage(state: CanvasPersistedState): CanvasStateChangedMessage {
  return { protocolVersion: CANVAS_PROTOCOL_VERSION, type: 'stateChanged', state };
}

export function expandEntityMessage(entityId: string): CanvasExpandEntityMessage {
  return { protocolVersion: CANVAS_PROTOCOL_VERSION, type: 'expandEntity', entityId };
}

export function expandCallMessage(
  callNodeId: string,
  location: SourceLocation,
): CanvasExpandCallMessage {
  return {
    protocolVersion: CANVAS_PROTOCOL_VERSION,
    type: 'expandCall',
    callNodeId,
    location: copySourceLocation(location),
  };
}

export function requestExportMessage(
  requestId: string,
  format: CanvasExportFormat,
  scale: number,
): CanvasRequestExportMessage {
  return {
    protocolVersion: CANVAS_PROTOCOL_VERSION,
    type: 'requestExport',
    requestId,
    format,
    scale,
  };
}

export function exportResultMessage(
  requestId: string,
  format: CanvasExportFormat,
  data: string,
): CanvasExportResultMessage {
  return {
    protocolVersion: CANVAS_PROTOCOL_VERSION,
    type: 'exportResult',
    requestId,
    format,
    data,
  };
}

export function exportFailedMessage(
  requestId: string,
  message: string,
): CanvasExportFailedMessage {
  return { protocolVersion: CANVAS_PROTOCOL_VERSION, type: 'exportFailed', requestId, message };
}
