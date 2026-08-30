/**
 * The two pure functions every webview *document builder* needs.
 *
 * Split out of ./panelHelpers.ts for one hard reason: src/preview/html.ts,
 * src/canvas/html.ts and src/three/html.ts are `vscode`-free by contract — that
 * is what lets them be unit-tested under bare vitest with no webview and no VS
 * Code process in sight (see each file's header). A shared escaper that lived
 * beside `revealLocation` would drag `import * as vscode` into all three test
 * files and break them at load time.
 *
 * So: anything a *document* needs lives here, anything a *panel* needs lives in
 * ./panelHelpers.ts, which re-exports these two so a panel still has one import.
 */

/**
 * Escape text destined for element content or a double-quoted attribute.
 *
 * All five characters rather than the strict minimum for either context: one
 * function that is safe in both is one fewer decision at each of the ~15
 * interpolation sites across the three HTML builders. This was triplicated
 * character-for-character before.
 */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Embed a value in a `<script type="application/json">` block. `</` is broken
 * up because an HTML parser ends the element at the first `</script`, whatever
 * the JSON around it says.
 */
export function embedJson(value: unknown): string {
  return JSON.stringify(value).replace(/<\//g, '<\\/');
}

/** A fresh nonce per HTML write — reusing one would defeat the point. */
export function createNonce(): string {
  return globalThis.crypto.randomUUID().replace(/-/g, '');
}
