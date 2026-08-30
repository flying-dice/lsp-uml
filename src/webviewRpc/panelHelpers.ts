/**
 * The host-side chores every webview panel does, in one place.
 *
 * src/canvas/canvasPanel.ts and src/three/threePanel.ts each ended with the
 * same three private functions — `revealLocation`, `themeKindOf`, `createNonce`
 * — copied verbatim, and a fourth, `escapeHtml`, was triplicated across
 * src/canvas/html.ts, src/three/html.ts and src/preview/html.ts. None of them
 * is *about* a canvas or a 3D scene; they are the plumbing of "run a webview in
 * VS Code", which is what `src/webviewRpc/` already is (see ./pendingRequests.ts).
 *
 * Unlike the rest of `src/webviewRpc/`, this module **does** import `vscode`:
 * revealing a location and reading the colour theme are host operations by
 * definition. It is therefore imported only by the panels, which already import
 * `vscode` themselves.
 *
 * `escapeHtml` and `createNonce` are *not* here — they are in ./htmlShell.ts,
 * because the HTML builders that need them are `vscode`-free by contract and
 * unit-tested under bare vitest. They are re-exported at the bottom so a panel
 * still has one import.
 *
 * The `vscode`-free part of this folder (./pendingRequests.ts,
 * ./bridgeGuards.ts, ./themeKind.ts, ./htmlShell.ts) is what the webview
 * bundles and the pure unit tests compile against; nothing outside a panel
 * reaches this file.
 */

import * as vscode from 'vscode';

import type { SourceLocation } from '../ir';
import type { WebviewThemeKind } from './themeKind';

/** `vscode.ColorThemeKind` → the bridges' shared theme vocabulary. */
export function webviewThemeKindOf(kind: vscode.ColorThemeKind): WebviewThemeKind {
  switch (kind) {
    case vscode.ColorThemeKind.Light:
      return 'light';
    case vscode.ColorThemeKind.HighContrast:
      return 'high-contrast';
    case vscode.ColorThemeKind.HighContrastLight:
      return 'high-contrast-light';
    default:
      return 'dark';
  }
}

/** The theme of the window right now, in the bridges' vocabulary. */
export function activeWebviewThemeKind(): WebviewThemeKind {
  return webviewThemeKindOf(vscode.window.activeColorTheme.kind);
}

/**
 * Open the document behind a webview node and put the cursor on it.
 *
 * `preserveFocus: false` — the user asked to go to the source, so focus follows
 * them there. `ViewColumn.One` keeps the editor where editors live rather than
 * replacing the canvas (or the 3D view) that was clicked.
 *
 * A miss is silent apart from a status-bar line: a stale model can point at a
 * file that has since moved or been deleted, and a modal notification per miss
 * would be noise.
 */
export async function revealLocation(location: SourceLocation): Promise<void> {
  let uri: vscode.Uri;
  try {
    uri = vscode.Uri.parse(location.uri, true);
  } catch {
    return;
  }

  const { start, end } = location.range;
  const range = new vscode.Range(start.line, start.character, end.line, end.character);

  try {
    const document = await vscode.workspace.openTextDocument(uri);
    await vscode.window.showTextDocument(document, {
      viewColumn: vscode.ViewColumn.One,
      preserveFocus: false,
      selection: range,
    });
  } catch {
    void vscode.window.setStatusBarMessage('LSP UML: could not open that location', 3_000);
  }
}

export { createNonce, embedJson, escapeHtml } from './htmlShell';
