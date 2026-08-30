/**
 * Card 30's end-to-end proof: `lsp-uml.open3dView` harvests, walks calls, and
 * opens the 3D view.
 *
 * Deliberately one suite, and deliberately shallow — the same reasoning as
 * `canvas.test.ts`. The extension host can see that a webview tab exists but
 * not what is inside it, so everything the view actually *draws* is asserted
 * where it can be: the scene builder in `src/ir/scene3d.test.ts`, the bridge in
 * `src/threeBridge/protocol.test.ts`, the CSP in `src/three/html.test.ts`, and
 * the rendered picture itself in `src/three/threeView.render.test.ts`, which
 * runs the real bundle in a real browser.
 *
 * What only a real host can prove is the wiring: the command is registered and
 * in the submenu, the bundle ships, the two ports really are driven, and a
 * `Scene3dModel` with call-flow edges comes out the other end.
 */

import * as assert from 'node:assert/strict';

import * as vscode from 'vscode';

import type { LspUmlApi, LspUmlTestApi } from '../../extension';

const EXTENSION_ID = 'jonathanturnock.lsp-uml';
const COMMAND = 'lsp-uml.open3dView';
const VIEW_TYPE = 'lsp-uml.threeView';

function threeTabs(): vscode.Tab[] {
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

describe('3D system view command, end to end', function () {
  this.timeout(300_000);

  let api: LspUmlTestApi;
  let extensionUri: vscode.Uri;

  before(async () => {
    const extension = vscode.extensions.getExtension<LspUmlApi>(EXTENSION_ID);
    assert.ok(extension, `extension ${EXTENSION_ID} not found in the host`);
    extensionUri = extension.extensionUri;
    // Everything a host test can observe lives under `__test` — the extension
    // itself has no public API (src/extension.ts).
    api = (await extension.activate()).__test;
    assert.ok(api, 'activate() returned no API — this suite reads lastThreeView from it');
  });

  after(async () => {
    await vscode.window.tabGroups.close(threeTabs());
  });

  it('is contributed to the palette and the LSP-UML submenu, marked experimental', () => {
    const packageJson = vscode.extensions.getExtension(EXTENSION_ID)?.packageJSON as {
      contributes?: {
        commands?: { command: string; title: string; category?: string }[];
        menus?: Record<string, { command?: string; submenu?: string; when?: string }[]>;
      };
    };

    const command = packageJson.contributes?.commands?.find((entry) => entry.command === COMMAND);
    assert.ok(command, `${COMMAND} is not contributed`);
    assert.equal(command.title, '3D View (experimental)');
    assert.equal(command.category, 'LSP UML');

    // Card 26 grouped the entry points under one submenu; this joins them on the
    // same terms, with the same when-clause the other file-scoped commands use.
    const submenu = packageJson.contributes?.menus?.['lsp-uml.menu'] ?? [];
    const entry = submenu.find((item) => item.command === COMMAND);
    assert.ok(entry, `${COMMAND} is missing from the lsp-uml.menu submenu`);
    assert.equal(entry.when, 'resourceScheme == file');
  });

  it('ships the bundle the 3D view CSP points at', async () => {
    const uri = vscode.Uri.joinPath(extensionUri, 'out', 'media', 'three', 'three-view.js');
    const stat = await vscode.workspace.fs.stat(uri);
    assert.equal(stat.type, vscode.FileType.File, 'three-view.js is not a file');
    // three.js alone is several hundred KB minified; a stub or a truncated build
    // would produce a blank panel rather than an error.
    assert.ok(stat.size > 200_000, `three-view.js is only ${stat.size} bytes`);
  });

  it('harvests the active editor, walks its calls, and opens one panel beside it', async () => {
    const folder = vscode.workspace.workspaceFolders?.[0];
    assert.ok(folder, 'no workspace folder open — runTests.ts must launch with corpus/typescript');
    const target = vscode.Uri.joinPath(folder.uri, 'src', 'domain', 'media.ts');

    const document = await vscode.workspace.openTextDocument(target);
    await vscode.window.showTextDocument(document, vscode.ViewColumn.One);

    await vscode.commands.executeCommand(COMMAND);
    await waitFor(() => threeTabs().length === 1, 'the 3D view tab to open');

    const tab = threeTabs()[0];
    assert.ok(tab?.label.startsWith('3D — '), `unexpected panel title ${tab?.label}`);

    // The scene is what crosses the bridge, so assert on it rather than on
    // rendered text — there is none on this side.
    const opened = api.lastThreeView;
    assert.ok(opened, 'the command did not record a scene');
    assert.equal(opened.title, 'media.ts');
    assert.ok(opened.scene.spheres.length > 0, 'harvested no types from media.ts');

    // Every sphere has finished coordinates: the layout runs host-side, so a
    // scene that reached the panel un-laid-out would be a silent black screen.
    for (const sphere of opened.scene.spheres) {
      for (const axis of [sphere.position.x, sphere.position.y, sphere.position.z]) {
        assert.ok(Number.isFinite(axis), `${sphere.name} has a non-finite coordinate`);
      }
      assert.ok(sphere.radius > 0, `${sphere.name} has no radius`);
    }

    // The disclosure travels on the data (decisions/16). Without it the webview's
    // own guard would reject the scene, so this is load-bearing, not cosmetic.
    assert.match(opened.scene.meta.staticCallDisclosure, /not observed execution/);

    // The bounded call pass really ran: it walked at least one root, and no more
    // than the cap. Whether it *found* edges depends on the language server, so
    // the count of flows is deliberately not asserted.
    // (`rootCap` left the budget in card 31: `rootsSkipped` is the only thing
    // anything asked it, and the cap itself is a constant in threeViewCommand.)
    const budget = opened.scene.meta.callBudget;
    assert.ok(budget.rootsWalked > 0, 'the call-graph pass walked no roots');
    assert.ok(budget.rootsSkipped >= 0, 'the budget did not report what it skipped');
    assert.equal(budget.depth, 1);

    // A second invocation reuses the one panel rather than stacking.
    await vscode.commands.executeCommand(COMMAND);
    await waitFor(() => threeTabs().length === 1, 'the 3D view tab to still be the only one');
  });

  it('does not adopt a diagram session — re-running the command is its refresh', () => {
    // decisions/16, "No sessions, no live update". If this ever fails, the 3D
    // view has quietly started competing with the canvas for CANVAS_SESSION_ID.
    const active = api.activeSession;
    assert.ok(
      active === undefined || !active.title.startsWith('3D — '),
      `the 3D view adopted a session: ${active?.title}`,
    );
  });
});
