/**
 * The primitive guards every webview bridge builds its message guards out of.
 *
 * src/canvasBridge/protocol.ts and src/threeBridge/protocol.ts had these six
 * line-for-line identical — `isRecord`, `isFiniteNumber`, `isPositionLike`,
 * `isRangeLike`, `isSourceLocationLike`, plus a `protocolVersion` check and a
 * theme-kind list. A third webview would have copied them a third time.
 *
 * ## What belongs here, and what deliberately does not
 *
 * Only **shape-agnostic primitives**: things that say "is this a finite
 * number", "is this an IR `SourceLocation`", "does this carry version N". They
 * are about JSON and about the IR, not about either protocol's vocabulary.
 *
 * Message shapes and protocol versions stay separate per
 * decisions/16-3d-system-view.md — the canvas protocol is at version 4 with a
 * shipped webview behind it and the 3D view's is at version 1 while its shape
 * is still being designed. Merging the protocols would couple those release
 * cadences; sharing `isFiniteNumber` does not. Hence {@link isVersioned} takes
 * the expected version as an argument rather than reading a constant: each
 * protocol keeps its own.
 *
 * Nothing here imports `vscode` or the DOM, because this file is compiled into
 * both browser bundles along with the protocols that import it (CLAUDE.md
 * boundary 3, eslint rule 1).
 */

import type { SourceLocation } from '../ir';

/** Any non-null object. The starting point of every other guard here. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/**
 * A finite number — rejects `NaN` and `Infinity`, which do not survive a JSON
 * round trip (they arrive as `null`) and would otherwise poison a layout.
 */
export function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/**
 * Carries the protocol version the caller expects. Both sides are shipped
 * together in one VSIX, so a mismatch means a stale webview restored from
 * `getState` after an extension update: dropping the message is the right
 * failure mode, because the webview re-announces `ready` and the host re-sends
 * at the current version.
 */
export function isVersioned(value: unknown, version: number): value is Record<string, unknown> {
  return isRecord(value) && value.protocolVersion === version;
}

/** An IR `Position` — `{ line, character }`, both finite. */
export function isPositionLike(value: unknown): boolean {
  return isRecord(value) && isFiniteNumber(value.line) && isFiniteNumber(value.character);
}

/** An IR `Range` — `{ start, end }`, both positions. */
export function isRangeLike(value: unknown): boolean {
  return isRecord(value) && isPositionLike(value.start) && isPositionLike(value.end);
}

/**
 * An IR `SourceLocation`. This is the guard that actually matters: every
 * bridge's `revealLocation` makes the *host* open a document, so it is the one
 * place a webview message crosses into the file system.
 */
export function isSourceLocationLike(value: unknown): value is SourceLocation {
  return isRecord(value) && typeof value.uri === 'string' && isRangeLike(value.range);
}

export type { WebviewThemeKind } from './themeKind';
export { WEBVIEW_THEME_KINDS, isWebviewThemeKind } from './themeKind';
