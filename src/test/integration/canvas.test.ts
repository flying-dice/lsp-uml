/**
 * Card 09's end-to-end proof: `lsp-uml.openInCanvas` opens the canvas.
 *
 * Deliberately one test, and deliberately shallow. The host can see that a
 * webview tab exists but not what is inside it, so everything *inside* the
 * canvas — bridge validation, the reducer, model → graph — is covered by vitest
 * (src/canvasBridge/protocol.test.ts, webview/canvas/src/*.test.ts) where it can
 * be asserted properly. What only a real host can prove is the wiring: the
 * command is registered, it harvests, and it puts a panel of the right view type
 * beside the editor without disturbing the PlantUML preview.
 *
 * It also asserts the two built assets exist, because the canvas CSP points at
 * fixed filenames and a build that silently stopped emitting them would produce
 * a blank panel rather than an error.
 */

import * as assert from 'node:assert/strict';

import * as vscode from 'vscode';

import type { LspUmlApi, LspUmlTestApi } from '../../extension';

const EXTENSION_ID = 'jonathanturnock.lsp-uml';
const COMMAND = 'lsp-uml.openInCanvas';
const VIEW_TYPE = 'lsp-uml.canvas';

function canvasTabs(): vscode.Tab[] {
  return vscode.window.tabGroups.all
    .flatMap((group) => group.tabs)
    .filter(
      (tab) => tab.input instanceof vscode.TabInputWebview && tab.input.viewType.includes(VIEW_TYPE),
    );
}

async function waitFor(predicate: () => boolean, what: string): Promise<void> {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (predicate()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.fail(`timed out waiting for ${what}`);
}

describe('open-in-canvas command, end to end', function () {
  this.timeout(180_000);

  let api: LspUmlTestApi;
  let extensionUri: vscode.Uri;

  before(async () => {
    const extension = vscode.extensions.getExtension<LspUmlApi>(EXTENSION_ID);
    assert.ok(extension, `extension ${EXTENSION_ID} not found in the host`);
    extensionUri = extension.extensionUri;
    // Everything a host test can observe lives under `__test` — the extension
    // itself has no public API (src/extension.ts).
    api = (await extension.activate()).__test;
    assert.ok(api, 'activate() returned no API — this suite reads lastCanvas from it');
  });

  after(async () => {
    await vscode.window.tabGroups.close(canvasTabs());
  });

  it('is contributed to the palette and the LSP-UML submenu on editor/context', () => {
    const packageJson = vscode.extensions.getExtension(EXTENSION_ID)?.packageJSON as {
      contributes?: {
        commands?: { command: string; title: string; category?: string }[];
        menus?: Record<string, { command?: string; submenu?: string; group?: string }[]>;
      };
    };

    const command = packageJson.contributes?.commands?.find((entry) => entry.command === COMMAND);
    assert.ok(command, `${COMMAND} is not contributed`);
    assert.equal(command.title, 'Open in Canvas');
    assert.equal(command.category, 'LSP UML');

    // Card 26 grouped editor/context under the LSP-UML submenu, so the command
    // lives in the submenu's own section, and editor/context just points at it.
    const editorMenu = packageJson.contributes?.menus?.['editor/context'] ?? [];
    const submenuEntry = editorMenu.find((item) => item.submenu === 'lsp-uml.menu');
    assert.ok(submenuEntry, 'the LSP-UML submenu is missing from editor/context');
    assert.equal(submenuEntry.group, 'lsp-uml', 'must share the lsp-uml group with the other commands');

    const submenu = packageJson.contributes?.menus?.['lsp-uml.menu'] ?? [];
    const entry = submenu.find((item) => item.command === COMMAND);
    assert.ok(entry, `${COMMAND} is missing from the lsp-uml.menu submenu`);
    assert.equal(entry.group, 'lsp-uml', 'must share the lsp-uml group with the other commands');
  });

  it('ships the bundle and stylesheet the canvas CSP points at', async () => {
    for (const asset of ['canvas.js', 'canvas.css']) {
      const uri = vscode.Uri.joinPath(extensionUri, 'out', 'media', 'canvas', asset);
      const stat = await vscode.workspace.fs.stat(uri);
      assert.equal(stat.type, vscode.FileType.File, `${asset} is not a file`);
      // A stub or a truncated build would not clear this. The real bundle is
      // ~270 KB minified; the stylesheet ~25 KB.
      assert.ok(stat.size > 10_000, `${asset} is only ${stat.size} bytes`);
    }
  });

  it('harvests the active editor and opens one canvas panel beside it', async () => {
    const folder = vscode.workspace.workspaceFolders?.[0];
    assert.ok(folder, 'no workspace folder open — runTests.ts must launch with corpus/typescript');
    const target = vscode.Uri.joinPath(folder.uri, 'src', 'domain', 'media.ts');

    const document = await vscode.workspace.openTextDocument(target);
    await vscode.window.showTextDocument(document, vscode.ViewColumn.One);

    await vscode.commands.executeCommand(COMMAND);
    await waitFor(() => canvasTabs().length === 1, 'the canvas tab to open');

    const tab = canvasTabs()[0];
    assert.ok(tab?.label.startsWith('Canvas — '), `unexpected panel title ${tab?.label}`);

    // The model is what actually crosses the bridge, so assert on it rather
    // than on rendered text — there is none on this side.
    const opened = api.lastCanvas;
    assert.ok(opened, 'the command did not record a model');
    assert.equal(opened.title, 'media.ts');
    assert.ok(opened.model.entities.length > 0, 'harvested no entities from media.ts');
    assert.equal(opened.model.meta.irVersion, '1');

    // A second invocation reuses the one panel rather than stacking.
    await vscode.commands.executeCommand(COMMAND);
    await waitFor(() => canvasTabs().length === 1, 'the canvas tab to still be the only one');
  });
});
