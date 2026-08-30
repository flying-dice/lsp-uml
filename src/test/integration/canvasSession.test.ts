/**
 * Card 23 end to end: the canvas as a live render target, and the setting that
 * makes it the default one (features/render-targets.feature,
 * features/live-update.feature's `@canvas` scenario).
 *
 * Real extension host, real tsserver, real saves — the same shape as
 * src/test/integration/liveupdate.test.ts, and for the same reason: a session's
 * staleness, pin state and refresh count are host-side facts with no UI the
 * host can read back, so they are read through `LspUmlTestApi.activeSession`.
 *
 * ## The split, again
 *
 * What the extension host *can* see about a canvas is the wiring: that a
 * session exists with the canvas's own id, that a save re-harvests, that the
 * enlarged model reaches the panel. What it cannot see is whether a node kept
 * its position — that is inside a webview, decided by
 * `webview/canvas/src/state.ts`, and is covered by state.test.ts plus the
 * headless harness (journalled on card 23). The assertion made here is the one
 * that makes layout preservation *possible*: a refresh must keep the same
 * entity ids, because ids are what positions are keyed by.
 *
 * ## Why a temp copy of the fixture
 *
 * These scenarios need a file that changes, and `corpus/` is frozen fixture
 * data shared with four other suites (docs/06-test-corpus.md). Same approach as
 * the live-update suite: copy `corpus/typescript/` to a temp directory outside
 * the opened workspace folder, edit the copy, delete it afterwards.
 */

import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import * as vscode from 'vscode';

import type { LspUmlApi, LspUmlTestApi } from '../../extension';

const EXTENSION_ID = 'jonathanturnock.lsp-uml';
const CLASS_DIAGRAM = 'lsp-uml.generateClassDiagram';
const OPEN_IN_CANVAS = 'lsp-uml.openInCanvas';
const SEQUENCE_DIAGRAM = 'lsp-uml.generateSequenceDiagram';
const REFRESH = 'lsp-uml.refreshDiagram';
const CANVAS_VIEW_TYPE = 'lsp-uml.canvas';
const PREVIEW_VIEW_TYPE = 'lsp-uml.plantumlPreview';
const DEFAULT_RENDERER = 'lsp-uml.defaultRenderer';

/** The method body every edit is inserted before. */
const ANCHOR = '  describe(): string {';

function webviewTabs(viewType: string): vscode.Tab[] {
  return vscode.window.tabGroups.all
    .flatMap((group) => group.tabs)
    .filter(
      (tab) => tab.input instanceof vscode.TabInputWebview && tab.input.viewType.includes(viewType),
    );
}

async function waitFor(predicate: () => boolean, what: string, timeoutMs = 60_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.fail(`timed out waiting for ${what}`);
}

async function setDefaultRenderer(value: string | undefined): Promise<void> {
  await vscode.workspace
    .getConfiguration()
    .update(DEFAULT_RENDERER, value, vscode.ConfigurationTarget.Global);
}

describe('canvassession: the canvas as a live render target', function () {
  this.timeout(300_000);

  let api: LspUmlTestApi;
  let workDir: string;
  let mediaFile: vscode.Uri;

  before(async () => {
    const extension = vscode.extensions.getExtension<LspUmlApi>(EXTENSION_ID);
    assert.ok(extension, `extension ${EXTENSION_ID} not found in the host`);
    // Everything a host test can observe lives under `__test` — the extension
    // itself has no public API (src/extension.ts).
    api = (await extension.activate()).__test;
    assert.ok(api, 'activate() returned no API');

    const folder = vscode.workspace.workspaceFolders?.[0];
    assert.ok(folder, 'no workspace folder open — runTests.ts must launch with corpus/typescript');

    workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lsp-uml-canvas-session-'));
    fs.cpSync(folder.uri.fsPath, workDir, { recursive: true });
    mediaFile = vscode.Uri.file(path.join(workDir, 'src', 'domain', 'media.ts'));
  });

  after(async () => {
    await setDefaultRenderer(undefined);
    await vscode.window.tabGroups.close([
      ...webviewTabs(CANVAS_VIEW_TYPE),
      ...webviewTabs(PREVIEW_VIEW_TYPE),
    ]);
    fs.rmSync(workDir, { recursive: true, force: true });
  });

  async function openOnCanvas(): Promise<void> {
    const document = await vscode.workspace.openTextDocument(mediaFile);
    await vscode.window.showTextDocument(document, vscode.ViewColumn.One);
    await vscode.commands.executeCommand(OPEN_IN_CANVAS);
    await waitFor(() => api.lastCanvas !== undefined, 'the canvas model');
  }

  /** Insert a method into the temp copy and save it, as a user would. */
  async function addMethod(name: string): Promise<void> {
    const document = await vscode.workspace.openTextDocument(mediaFile);
    const editor = await vscode.window.showTextDocument(document, vscode.ViewColumn.One);
    const index = document.getText().indexOf(ANCHOR);
    assert.ok(index >= 0, `anchor not found in ${mediaFile.fsPath}`);
    const at = document.positionAt(index);
    await editor.edit((builder) => {
      builder.insert(at, `  ${name}(): void {}\n\n`);
    });
    assert.ok(await document.save(), 'the document did not save');
  }

  it('canvassession: adopts a session of its own, alongside any preview session', async () => {
    await openOnCanvas();

    const session = api.activeSession;
    assert.ok(session, 'opening the canvas started no diagram session');
    assert.equal(session.id, 'canvas', 'the canvas must key its session by its own target');
    assert.equal(session.title, 'Canvas — media.ts');
    assert.equal(session.stale, false);
    assert.equal(session.pinned, false);
  });

  it('canvassession: re-harvests and pushes a new model when a contributing file is saved', async () => {
    await openOnCanvas();
    const before = api.activeSession;
    assert.ok(before);
    assert.ok(
      !api.lastCanvas?.model.entities.some((entity) =>
        entity.members.some((member) => member.name === 'cancelHold'),
      ),
      'the fixture already has cancelHold — this test would prove nothing',
    );

    await addMethod('cancelHold');

    await waitFor(
      () =>
        api.lastCanvas?.model.entities.some((entity) =>
          entity.members.some((member) => member.name === 'cancelHold'),
        ) === true,
      'the canvas model to pick up the new method',
    );

    const after = api.activeSession;
    assert.ok(after);
    assert.ok(after.refreshCount > before.refreshCount, 'the session never refreshed');
    assert.equal(after.stale, false, 'a successful refresh must clear staleness');
    assert.equal(webviewTabs(CANVAS_VIEW_TYPE).length, 1, 'a refresh must reuse the open panel');
  });

  it('canvassession: a refresh keeps the entity ids positions are keyed by', async () => {
    // features/live-update.feature's `@canvas` scenario asks that nodes which
    // still exist keep the user's positions. Positions live in the webview, so
    // what the host can prove is the precondition: every id on the canvas
    // before the refresh is still on it afterwards, so the webview has
    // something to pin. Where the nodes actually land is asserted in
    // webview/canvas/src/state.test.ts and in the headless harness.
    await openOnCanvas();
    const before = api.lastCanvas;
    assert.ok(before);
    const idsBefore = before.model.entities.map((entity) => entity.id);
    assert.ok(idsBefore.length > 0, 'nothing was harvested — nothing to keep');

    const refreshCountBefore = api.activeSession?.refreshCount ?? 0;
    await vscode.commands.executeCommand(REFRESH);
    await waitFor(
      () => (api.activeSession?.refreshCount ?? 0) > refreshCountBefore,
      'the manual refresh to complete',
    );

    const after = api.lastCanvas;
    assert.ok(after);
    for (const id of idsBefore) {
      assert.ok(
        after.model.entities.some((entity) => entity.id === id),
        `refresh dropped ${id} — the canvas would have to re-place that node`,
      );
    }
  });

  it('canvassession: pinning stops refreshes and shows the pinned indicator', async () => {
    await openOnCanvas();

    await vscode.commands.executeCommand('lsp-uml.togglePinDiagram');
    const pinned = api.activeSession;
    assert.ok(pinned);
    assert.equal(pinned.pinned, true);
    assert.equal(pinned.displayTitle, 'Canvas — media.ts (pinned)');

    const refreshCount = pinned.refreshCount;
    await addMethod('pinnedProbe');
    // Long enough for the 500 ms debounce plus a harvest, had one been allowed.
    await new Promise((resolve) => setTimeout(resolve, 6_000));
    assert.equal(
      api.activeSession?.refreshCount,
      refreshCount,
      'a pinned canvas must take no refresh from a save',
    );
    assert.equal(api.activeSession?.stale, true, 'it should still know it has drifted');

    // Unpinning catches up in exactly one refresh.
    await vscode.commands.executeCommand('lsp-uml.togglePinDiagram');
    await waitFor(
      () => (api.activeSession?.refreshCount ?? 0) > refreshCount,
      'the catch-up refresh after unpinning',
    );
    assert.equal(api.activeSession?.pinned, false);
  });

  it('canvassession: lsp-uml.defaultRenderer steers the class-diagram command', async () => {
    // features/render-targets.feature, "Default render target is a user setting".
    await vscode.window.tabGroups.close([
      ...webviewTabs(CANVAS_VIEW_TYPE),
      ...webviewTabs(PREVIEW_VIEW_TYPE),
    ]);

    const document = await vscode.workspace.openTextDocument(mediaFile);
    await vscode.window.showTextDocument(document, vscode.ViewColumn.One);

    await setDefaultRenderer('canvas');
    await vscode.commands.executeCommand(CLASS_DIAGRAM);
    await waitFor(() => webviewTabs(CANVAS_VIEW_TYPE).length === 1, 'the canvas tab');
    assert.equal(
      webviewTabs(PREVIEW_VIEW_TYPE).length,
      0,
      'with defaultRenderer=canvas the class diagram must not open the preview',
    );

    await setDefaultRenderer('plantuml');
    await vscode.commands.executeCommand(CLASS_DIAGRAM);
    await waitFor(() => webviewTabs(PREVIEW_VIEW_TYPE).length === 1, 'the preview tab');
  });

  it('canvassession: the setting steers sequence diagrams too, since card 28', async () => {
    // It used to not: the canvas drew entity boxes from a `UmlModel` and a
    // `CallGraph` is not one (decisions/08-sequence-call-model.md), so
    // honouring the setting here would have opened an empty canvas. The canvas
    // now has a sequence view of its own
    // (decisions/14-canvas-sequence-layout.md), and this asserts the limit is
    // gone rather than that it is still there.
    //
    // What the sequence canvas *does* once it is open — the graph it is given,
    // its session, and expanding a truncated call — is
    // src/test/integration/canvasSequence.test.ts's job.
    await vscode.window.tabGroups.close([
      ...webviewTabs(CANVAS_VIEW_TYPE),
      ...webviewTabs(PREVIEW_VIEW_TYPE),
    ]);
    await setDefaultRenderer('canvas');

    const document = await vscode.workspace.openTextDocument(mediaFile);
    const editor = await vscode.window.showTextDocument(document, vscode.ViewColumn.One);
    const index = document.getText().indexOf(ANCHOR);
    assert.ok(index >= 0);
    // Put the cursor inside `describe()`, which is a real callable.
    editor.selection = new vscode.Selection(
      document.positionAt(index + ANCHOR.length - 2),
      document.positionAt(index + ANCHOR.length - 2),
    );

    await vscode.commands.executeCommand(SEQUENCE_DIAGRAM);
    await waitFor(
      () => api.lastSequenceCanvas !== undefined || webviewTabs(CANVAS_VIEW_TYPE).length === 1,
      'the sequence diagram to be produced on the canvas',
    );
    assert.equal(
      webviewTabs(PREVIEW_VIEW_TYPE).length,
      0,
      'with defaultRenderer=canvas a sequence diagram must not open the PlantUML preview',
    );

    await setDefaultRenderer(undefined);
  });
});
