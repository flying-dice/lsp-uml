/**
 * Card 10's end-to-end proof, and deliberately a *thin* one.
 *
 * ## The split, and why it is where it is
 *
 * The extension host can see that a webview tab exists. It cannot see inside
 * it: `webview.html` is a constant shell, the model arrives over `postMessage`,
 * and the DOM lives in another process the test has no handle on. So an
 * integration test can prove the *wiring* — the command is registered, it
 * harvests a real corpus file through a real language server, it opens exactly
 * one panel, and the assets the CSP points at are on disk — and nothing else.
 *
 * Everything card 10 actually added to the picture is asserted where it can be
 * asserted properly:
 *
 * | What | Where |
 * | --- | --- |
 * | IR → nodes/edges, ghost nodes, sizing, layout planning | webview/canvas/src/graph.test.ts (vitest) |
 * | layout phase, collapse, position pinning | webview/canvas/src/state.test.ts (vitest) |
 * | `expandEntity`, collapse persistence, guards | src/canvasBridge/protocol.test.ts, webview/canvas/src/bridge.test.ts |
 * | CSP incl. `worker-src` | src/canvas/html.test.ts |
 * | rendered compartments, arrowheads, member clicks, elk in a real worker | a headless-Chromium harness driving the built bundle behind the real CSP |
 *
 * The headless harness is a scratch tool rather than a committed suite: it
 * needs Playwright and a browser download, which is a heavy dependency to add
 * to a repo whose CI story is `npm test` plus `@vscode/test-electron`. Its
 * findings are recorded on the card instead — including the two real bugs it
 * caught (a double-wrapped `markerEnd`, and arrowheads whose stroke variable
 * was out of scope), neither of which any of the layers above could have seen.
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

describe('canvasrender: the canvas renders a harvested corpus file', function () {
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

  it('canvasrender: ships the elk layout worker the canvas CSP points at', async () => {
    // The worker is loaded lazily at run time from a URL derived from
    // `import.meta.url` (webview/canvas/src/elkClient.ts), so a build that
    // stopped copying it would not fail anything until a user opened a canvas
    // and got the grid fallback with no error anywhere.
    const uri = vscode.Uri.joinPath(extensionUri, 'out', 'media', 'canvas', 'elk-worker.js');
    const stat = await vscode.workspace.fs.stat(uri);
    assert.equal(stat.type, vscode.FileType.File, 'elk-worker.js is not a file');
    // elkjs's own worker build is ~1.5 MB; a stub or a truncated copy would
    // not clear this.
    assert.ok(stat.size > 500_000, `elk-worker.js is only ${stat.size} bytes`);
  });

  it('canvasrender: opens one panel on a corpus file, with a drawable model', async () => {
    const folder = vscode.workspace.workspaceFolders?.[0];
    assert.ok(folder, 'no workspace folder open — runTests.ts must launch with corpus/typescript');
    const target = vscode.Uri.joinPath(folder.uri, 'src', 'domain', 'media.ts');

    const document = await vscode.workspace.openTextDocument(target);
    await vscode.window.showTextDocument(document, vscode.ViewColumn.One);

    await vscode.commands.executeCommand(COMMAND);
    await waitFor(() => canvasTabs().length === 1, 'the canvas tab to open');

    const opened = api.lastCanvas;
    assert.ok(opened, 'the command did not record a model');
    assert.equal(opened.title, 'media.ts');

    // What the renderer needs from a model, asserted on the real harvest rather
    // than a fixture: entities to draw, members to put in the compartments, and
    // ids in the `<uri>#<qualifiedName>` shape both `expandEntity` and the
    // ghost-node fallback split back apart.
    assert.ok(opened.model.entities.length > 0, 'harvested no entities from media.ts');
    assert.ok(
      opened.model.entities.some((entity) => entity.members.length > 0),
      'no entity has members — the member compartments would all be empty',
    );
    for (const entity of opened.model.entities) {
      assert.match(entity.id, /^file:\/\/.+#.+$/, `entity id is not <uri>#<qualifiedName>: ${entity.id}`);
      for (const member of entity.members) {
        assert.ok(
          Number.isFinite(member.location.range.start.line),
          `member ${entity.name}.${member.name} has no line to reveal`,
        );
      }
    }
  });

  /**
   * The assertion above used to be the whole check, and it was not enough: it
   * reads the model *in this process*, where a `vscode.Range`'s getters work.
   * The canvas reads it in another one, after `webview.postMessage` has
   * serialised it — and `vscode.Range.toJSON()` answers `[start, end]`, so
   * `range.start` arrived `undefined` and the canvas threw on its first member
   * row (boards/project-backlog/32, `makeSourceLocation` in src/ir/model.ts).
   *
   * Serialising here is the cheapest faithful stand-in for that hop: if the
   * model does not survive `JSON.stringify`, it does not survive the bridge.
   */
  it('canvasrender: the harvested model survives the trip to the webview', () => {
    const opened = api.lastCanvas;
    assert.ok(opened, 'the previous test should have recorded a model');

    const delivered = JSON.parse(JSON.stringify(opened.model)) as typeof opened.model;
    for (const entity of delivered.entities) {
      assert.ok(
        Number.isFinite(entity.location.range.start.line),
        `${entity.name}'s location did not survive serialisation: ${JSON.stringify(entity.location.range)}`,
      );
      for (const member of entity.members) {
        assert.ok(
          Number.isFinite(member.location.range.start.line),
          `${entity.name}.${member.name}'s location did not survive serialisation: ${JSON.stringify(member.location.range)}`,
        );
      }
    }
  });

  it('canvasrender: expanding an entity merges a wider model into the same panel', async () => {
    // The host end of `expandEntity`. The webview cannot be driven from here,
    // so the use case is exercised through the command surface instead: harvest
    // a file, then ask for one of its entities to be expanded and check the
    // panel is now showing a model that is a superset of the first.
    const before = api.lastCanvas;
    assert.ok(before, 'no canvas open — the previous test should have left one');

    const seed = before.model.entities[0];
    assert.ok(seed, 'no entity to expand');

    await api.expandCanvasEntity(seed.id);
    await waitFor(
      () => (api.lastCanvas?.model.entities.length ?? 0) >= before.model.entities.length,
      'the expanded model to arrive',
    );

    const after = api.lastCanvas;
    assert.ok(after);
    assert.equal(after.title, before.title, 'expansion must not retitle the panel');
    // A merge, never a replacement: every id that was on the canvas is still on
    // it, which is what lets the webview keep those nodes' positions.
    for (const entity of before.model.entities) {
      assert.ok(
        after.model.entities.some((candidate) => candidate.id === entity.id),
        `expansion dropped ${entity.id}`,
      );
    }
    assert.equal(canvasTabs().length, 1, 'expansion must reuse the open panel');
  });
});
