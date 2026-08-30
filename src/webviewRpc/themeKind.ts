/**
 * The one webview theme vocabulary.
 *
 * Both bridges used to restate this list — `CanvasThemeKind` in
 * src/canvasBridge/protocol.ts and `ThreeThemeKind` in
 * src/threeBridge/protocol.ts were character-for-character identical unions,
 * each with its own `THEME_KINDS` array beside its guards. That is a *shared
 * vocabulary*, not a per-protocol message shape: `vscode.ColorThemeKind` has
 * four members and every webview this extension will ever ship maps onto the
 * same four.
 *
 * Message shapes and protocol versions deliberately stay separate per
 * decisions/16-3d-system-view.md; this is only the vocabulary underneath them.
 * Each protocol still exports its own *name* (`CanvasThemeKind`,
 * `ThreeThemeKind`) as an alias of {@link WebviewThemeKind}, so no call site on
 * either side of either bridge had to change.
 *
 * Nothing here imports `vscode` or the DOM — it is compiled into the extension
 * host's CommonJS bundle *and* into both browser bundles.
 */

/**
 * The active VS Code colour theme, as the webviews see it. Mapped from
 * `vscode.ColorThemeKind` by `webviewThemeKindOf` (./panelHelpers.ts).
 */
export type WebviewThemeKind = 'light' | 'dark' | 'high-contrast' | 'high-contrast-light';

/**
 * The same union as a runtime list, for the bridge guards. Typed as
 * `readonly WebviewThemeKind[]` so adding a member to the union without adding
 * it here is a compile error rather than a message silently rejected at run
 * time.
 */
export const WEBVIEW_THEME_KINDS: readonly WebviewThemeKind[] = [
  'light',
  'dark',
  'high-contrast',
  'high-contrast-light',
];

/** Narrowing guard for an inbound `theme` message's `kind` field. */
export function isWebviewThemeKind(value: unknown): value is WebviewThemeKind {
  return typeof value === 'string' && (WEBVIEW_THEME_KINDS as readonly string[]).includes(value);
}
