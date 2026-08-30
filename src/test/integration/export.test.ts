/**
 * Card 11 end to end: taking a diagram out of the editor
 * (features/export.feature).
 *
 * ## What can honestly be asserted from here, and what cannot
 *
 * The extension host can see that a webview tab exists; it cannot see inside
 * one, and it cannot answer a modal dialog. Both of those bite this feature
 * squarely, so the suite is shaped around them rather than pretending:
 *
 * | What | Where |
 * | --- | --- |
 * | the whole `.puml` path — real harvest, real bytes, real file | here |
 * | the naming rules (`order-service.ts` → `order-service.puml`) | src/app/exportNaming.test.ts (vitest) |
 * | the request/response guards on both bridges | src/preview/html.test.ts, src/canvasBridge/protocol.test.ts |
 * | correlation, timeout, panel-closed-mid-request | src/webviewRpc/pendingRequests.test.ts |
 * | the canvas SVG itself — boxes, members, arrowheads, caveats | webview/canvas/src/exportSvg.test.ts |
 * | the SVG/PNG round trip through a live webview | the headless harness (journalled on card 11) |
 *
 * **The save seam.** `showSaveDialog` is a modal with no test API, so the
 * file-choosing step is injectable (`LspUmlTestApi.useResolveSavePath`). What is
 * swapped is *only* the dialog: the bytes handed to the seam, the proposed
 * name, the proposed directory and the write itself are all the same code the
 * user's gesture runs. The stub records the artifact and answers with a temp
 * path, and the assertions are made on the file that really lands on disk.
 *
 * **The image formats are deliberately not exercised here.** An SVG export
 * needs the preview webview to have loaded ~5 MB of `@plantuml/core`, booted
 * Graphviz-in-WebAssembly and finished a render — inside a headless Electron,
 * on CI, within a mocha timeout. A test that flakes on the engine's warm-up is
 * worse than no test: it would be disabled within a week and would still not
 * be checking the export. The pieces are each covered above; the *round trip*
 * is checked by the headless harness, which can drive a real webview.
 */

import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import * as vscode from 'vscode';

import type { ExportArtifact, SaveRequest } from '../../app';
import type { LspUmlApi, LspUmlTestApi } from '../../extension';

const EXTENSION_ID = 'jonathanturnock.lsp-uml';
const CLASS_DIAGRAM = 'lsp-uml.generateClassDiagram';
const OPEN_IN_CANVAS = 'lsp-uml.openInCanvas';
const EXPORT = 'lsp-uml.exportDiagram';
const SAVE_PUML = 'lsp-uml.savePlantumlSource';
const PREVIEW_VIEW_TYPE = 'lsp-uml.plantumlPreview';
const CANVAS_VIEW_TYPE = 'lsp-uml.canvas';

function diagramTabs(): vscode.Tab[] {
  return vscode.window.tabGroups.all
    .flatMap((group) => group.tabs)
    .filter(
      (tab) =>
        tab.input instanceof vscode.TabInputWebview &&
        (tab.input.viewType.includes(PREVIEW_VIEW_TYPE) ||
          tab.input.viewType.includes(CANVAS_VIEW_TYPE)),
    );
}

async function waitFor(predicate: () => boolean, what: string, timeoutMs = 40_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.fail(`timed out waiting for ${what}`);
}

describe('export: taking a diagram out of the editor', function () {
  this.timeout(180_000);

  let api: LspUmlTestApi;
  let outDir: string;
  /** Every save request the command made, in order, bytes included. */
  let requests: SaveRequest[];
  let restore: (() => void) | undefined;

  /**
   * Install the stub: record the request, and answer with a real path inside a
   * temp directory so the command's own `workspace.fs.writeFile` runs for real.
   */
  function captureSaves(): void {
    restore = api.useResolveSavePath((request) => {
      requests.push(request);
      return Promise.resolve(vscode.Uri.file(path.join(outDir, path.basename(request.defaultUri.path))));
    });
  }

  function lastArtifact(): ExportArtifact {
    const request = requests.at(-1);
    assert.ok(request, 'the export command never reached the save step');
    return request.artifact;
  }

  before(async () => {
    const extension = vscode.extensions.getExtension<LspUmlApi>(EXTENSION_ID);
    assert.ok(extension, `extension ${EXTENSION_ID} not found in the host`);
    // Everything a host test can observe lives under `__test` — the extension
    // itself has no public API (src/extension.ts).
    api = (await extension.activate()).__test;
    assert.ok(api, 'activate() returned no API — this suite drives the export seam through it');
    outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lsp-uml-export-'));
  });

  beforeEach(() => {
    requests = [];
    captureSaves();
  });

  afterEach(() => {
    restore?.();
    restore = undefined;
  });

  after(async () => {
    await vscode.window.tabGroups.close(diagramTabs());
    fs.rmSync(outDir, { recursive: true, force: true });
  });

  async function openClassDiagram(): Promise<vscode.Uri> {
    const folder = vscode.workspace.workspaceFolders?.[0];
    assert.ok(folder, 'no workspace folder open — runTests.ts must launch with corpus/typescript');
    const target = vscode.Uri.joinPath(folder.uri, 'src', 'domain', 'media.ts');
    const document = await vscode.workspace.openTextDocument(target);
    await vscode.window.showTextDocument(document, vscode.ViewColumn.One);
    await vscode.commands.executeCommand(CLASS_DIAGRAM);
    await waitFor(() => api.lastDiagram !== undefined, 'the class diagram to be generated');
    return target;
  }

  it('export: saves the PlantUML source of the diagram on screen', async () => {
    await openClassDiagram();

    await vscode.commands.executeCommand(SAVE_PUML);

    const artifact = lastArtifact();
    assert.equal(artifact.format, 'puml');
    assert.equal(artifact.renderer, 'plantuml');

    // The bytes the seam received are the diagram's own source — the exact text
    // the preview was handed, not a re-render (features/export.feature: "the
    // saved file contains the diagram's PlantUML source").
    const text = new TextDecoder().decode(artifact.bytes);
    assert.equal(text, api.lastDiagram?.source);
    assert.match(text, /^@startuml/m);
    assert.match(text, /@enduml/);
    // A known class from the real harvest of corpus/typescript/src/domain/media.ts.
    assert.match(text, /\bBook\b/);

    // And the file really landed: the seam is the dialog, not the write.
    const written = fs.readFileSync(path.join(outDir, 'media.puml'), 'utf8');
    assert.equal(written, text);
  });

  it('export: proposes the .puml next to the file the diagram came from', async () => {
    // features/export.feature: "a file `order-service.puml` is proposed next to
    // `src/orders/order-service.ts`". Here the fixture is media.ts.
    const source = await openClassDiagram();

    await vscode.commands.executeCommand(SAVE_PUML);

    const request = requests.at(-1);
    assert.ok(request);
    assert.equal(request.artifact.fileName, 'media.puml');
    assert.equal(
      request.defaultUri.toString(),
      vscode.Uri.joinPath(source, '..', 'media.puml').toString(),
      'the dialog must open next to the source file',
    );
    // Overwrite confirmation is showSaveDialog's own, deliberately: see the
    // header of src/app/exportCommand.ts. Nothing here re-implements it, so
    // there is nothing here to assert about it beyond that we still use the
    // dialog by default — which `useResolveSavePath` restores after this suite.
    assert.deepEqual(Object.keys(request.filters), ['PlantUML']);
  });

  it('export: accepts the format as a command argument, skipping the quick pick', async () => {
    await openClassDiagram();

    // The palette shows a quick pick, which a test cannot answer either. The
    // command therefore takes an optional format — the same code path, minus
    // one dialog.
    await vscode.commands.executeCommand(EXPORT, 'puml');

    assert.equal(lastArtifact().format, 'puml');
  });

  it('export: writes nothing when the user cancels the save dialog', async () => {
    await openClassDiagram();
    restore?.();
    let asked = false;
    restore = api.useResolveSavePath(() => {
      asked = true;
      return Promise.resolve(undefined);
    });

    const before = fs.readdirSync(outDir);
    await vscode.commands.executeCommand(EXPORT, 'puml');

    assert.ok(asked, 'the command never reached the save step');
    assert.deepEqual(fs.readdirSync(outDir), before, 'a cancelled export must write nothing');
  });

  it('export: ignores an unknown format argument rather than writing a wrong file', async () => {
    await openClassDiagram();
    restore?.();
    let asked = false;
    restore = api.useResolveSavePath(() => {
      asked = true;
      return Promise.resolve(undefined);
    });

    // An unrecognised argument falls through to the quick pick — which is the
    // right behaviour and also why this one is deliberately *not* awaited: the
    // quick pick never resolves with nobody to answer it. What matters is that
    // nothing reached the save step in the meantime.
    void vscode.commands.executeCommand(EXPORT, 'pdf');
    await new Promise((resolve) => setTimeout(resolve, 2_000));
    assert.equal(asked, false, 'an unknown format must never reach the save step');
    await vscode.commands.executeCommand('workbench.action.closeQuickOpen');
  });

  it('export: emits PlantUML from the canvas model when the canvas is the active view', async () => {
    // features/export.feature's "the export reflects exactly the entities and
    // edges currently rendered" has to hold across renderers. The canvas holds
    // a model rather than text, so its `.puml` is emitted from that model.
    const folder = vscode.workspace.workspaceFolders?.[0];
    assert.ok(folder);
    const target = vscode.Uri.joinPath(folder.uri, 'src', 'domain', 'media.ts');
    const document = await vscode.workspace.openTextDocument(target);
    await vscode.window.showTextDocument(document, vscode.ViewColumn.One);

    await vscode.commands.executeCommand(OPEN_IN_CANVAS);
    await waitFor(() => api.lastCanvas !== undefined, 'the canvas model');

    // Both panels open beside the editor with `preserveFocus: true`, so neither
    // ever becomes the *active* tab from a command — the editor keeps focus by
    // design. That exercises the second half of `activeRenderer`: with no
    // diagram tab active it falls back to whichever view is open, preferring
    // the preview. Closing the preview leaves the canvas as the only diagram.
    await vscode.window.tabGroups.close(
      vscode.window.tabGroups.all
        .flatMap((group) => group.tabs)
        .filter(
          (tab) =>
            tab.input instanceof vscode.TabInputWebview &&
            tab.input.viewType.includes(PREVIEW_VIEW_TYPE),
        ),
    );

    await vscode.commands.executeCommand(EXPORT, 'puml');

    const artifact = lastArtifact();
    assert.equal(artifact.renderer, 'canvas', 'the active tab decides which view is exported');
    const text = new TextDecoder().decode(artifact.bytes);
    assert.match(text, /^@startuml/m);
    // Every entity on the canvas is in the emitted source — the export is of
    // the model being shown, not of a fresh harvest.
    for (const entity of api.lastCanvas?.model.entities ?? []) {
      assert.ok(
        text.includes(entity.name),
        `the canvas export is missing ${entity.name}, which is on the canvas`,
      );
    }
  });

  it('export: carries whatever caveats the harvest reported into the saved source', async () => {
    // features/export.feature: "the degradation notice is included so the
    // export is not mistaken for a complete picture". The emitter writes
    // `model.meta.notes` into the diagram itself (src/render/plantuml/emit.ts),
    // so an export of that source carries them for free — the assertion is that
    // the file agrees with the model, in both directions, whichever way this
    // particular fixture harvest happened to come out.
    await openClassDiagram();
    const notes = api.lastDiagram?.model.meta.notes ?? [];

    await vscode.commands.executeCommand(SAVE_PUML);

    const text = new TextDecoder().decode(lastArtifact().bytes);
    for (const note of notes) {
      assert.ok(text.includes(note), `the exported source is missing the caveat: ${note}`);
    }
    // The emitter's `PARTIAL_DATA` block is driven by the per-entity
    // completeness axes as well as by `meta.notes`
    // (src/render/plantuml/emit.ts:428-458), so the export must carry it
    // whenever *either* has something to disclose — and must not invent one
    // when neither does.
    const anyEntityPartial = (api.lastDiagram?.model.entities ?? []).some((entity) =>
      (['members', 'inheritance', 'associations'] as const).some(
        (axis) => entity.completeness[axis] !== 'full',
      ),
    );
    assert.equal(
      /PARTIAL_DATA/.test(text),
      notes.length > 0 || anyEntityPartial,
      'the export’s degradation notice does not match what the harvest reported',
    );
  });
});
