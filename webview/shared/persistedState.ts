/**
 * Utilities shared by every webview app in this repo.
 *
 * ## Why `webview/shared/` and not `src/webviewRpc/`
 *
 * `src/webviewRpc/` is the *host's* shared plumbing, and the vscode-free part
 * of it (the bridge guards, the theme vocabulary) is shared with the webviews
 * only because the message protocols sit in the middle and both sides import
 * them. This is different: nothing in the extension host has any use for it —
 * it manipulates the `getState`/`setState` blob, which exists solely inside a
 * webview. Putting it under `src/` would mean host code could import a helper
 * that can never apply to it.
 *
 * Both bundles reach it the same way they reach `../../src/ir`: by relative
 * path. esbuild follows the import (webview/canvas/build.mjs,
 * webview/three/build.mjs), and both tsconfigs name `../shared/**` in their
 * `include` so `npm run typecheck:canvas` and `typecheck:three` read it too.
 * `webview/**` is already excluded from the VSIX — only the built output ships.
 */

/**
 * Merge a patch into a persisted-state record, with `undefined` meaning
 * **remove this key** rather than "set it to undefined".
 *
 * That distinction is the whole reason this is not `{ ...state, ...patch }`.
 * The state goes through `setState`, i.e. through JSON: a key whose value is
 * `undefined` disappears on the way out and comes back absent, so a spread that
 * kept it would make the in-memory state disagree with what a reload restores.
 * Clearing a selection (`persist({ selectedEntityId: undefined })`) has to mean
 * the same thing before and after a hide.
 *
 * `webview/canvas/src/bridge.ts` and `webview/three/src/bridge.ts` each had this
 * loop, character for character, inside their own `persist`.
 *
 * @returns a new record; neither argument is mutated.
 */
export function mergePersistedPatch<T extends object>(state: T, patch: Partial<T>): T {
  const merged: Record<string, unknown> = { ...(state as Record<string, unknown>) };
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) {
      delete merged[key];
    } else {
      merged[key] = value;
    }
  }
  return merged as T;
}
