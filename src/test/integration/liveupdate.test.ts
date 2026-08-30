/**
 * Card 08 end to end: a diagram that tracks the code
 * (features/live-update.feature).
 *
 * Real extension host, real tsserver, real saves. Every scenario in the feature
 * file that is not `@canvas` is exercised here as the user would: generate a
 * diagram, edit the file it came from, save, and look at what the preview was
 * handed — read back through `LspUmlTestApi.lastDiagram` and `LspUmlTestApi.activeSession`
 * (src/extension.ts), because the host can see that a webview panel exists but
 * not what is drawn inside it.
 *
 * ## Why a temp copy of the fixture
 *
 * These scenarios need a file that *changes*, and `corpus/` is frozen fixture
 * data (docs/06-test-corpus.md) shared with the harvest, command and matrix
 * suites — mutating it in place would make those suites depend on the order
 * mocha happened to run in. So `corpus/typescript/` is copied to a temp
 * directory, `tsconfig.json` included so tsserver still resolves the project,
 * and every edit lands on the copy. The suite deletes it afterwards.
 *
 * The copy sits outside the opened workspace folder on purpose: it must not
 * appear in `corpus/typescript`'s file tree, where a folder or workspace
 * harvest in another suite would pick it up.
 */

import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import * as vscode from 'vscode';

import type { LspUmlApi, LspUmlTestApi } from '../../extension';

const EXTENSION_ID = 'jonathanturnock.lsp-uml';
const CLASS_DIAGRAM = 'lsp-uml.generateClassDiagram';
const REFRESH = 'lsp-uml.refreshDiagram';
const TOGGLE_PIN = 'lsp-uml.togglePinDiagram';
const VIEW_TYPE = 'lsp-uml.plantumlPreview';
const SETTING = 'lsp-uml.refreshOnSave';

/** The method body inserted before is the anchor every edit is placed against. */
const ANCHOR = '  describe(): string {';

function previewTabs(): vscode.Tab[] {
  return vscode.window.tabGroups.all
    .flatMap((group) => group.tabs)
    .filter(
      (tab) => tab.input instanceof vscode.TabInputWebview && tab.input.viewType.includes(VIEW_TYPE),
    );
}

async function waitFor(
  predicate: () => boolean,
  what: string,
  timeoutMs = 40_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.fail(`timed out waiting for ${what}`);
}

/** Give a *non*-event a fair chance to happen before asserting it did not. */
async function settle(ms = 3_000): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function setRefreshOnSave(value: boolean | undefined): Promise<void> {
  await vscode.workspace.getConfiguration().update(SETTING, value, vscode.ConfigurationTarget.Global);
}

describe('live update: diagrams that track the code', function () {
  this.timeout(300_000);

  let api: LspUmlTestApi;
  let workspaceRoot: string;
  let mediaUri: vscode.Uri;
  let unrelatedUri: vscode.Uri;

  before(async () => {
    const extension = vscode.extensions.getExtension<LspUmlApi>(EXTENSION_ID);
    assert.ok(extension, `extension ${EXTENSION_ID} not found in the host`);
    // Everything a host test can observe lives under `__test` — the extension
    // itself has no public API (src/extension.ts).
    api = (await extension.activate()).__test;
    assert.ok(api, 'activate() returned no API — this suite reads activeSession from it');

    const folder = vscode.workspace.workspaceFolders?.[0];
    assert.ok(folder, 'no workspace folder open — runTests.ts must launch with corpus/typescript');

    workspaceRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'lsp-uml-liveupdate-'));
    fs.cpSync(folder.uri.fsPath, workspaceRoot, { recursive: true });

    mediaUri = vscode.Uri.file(path.join(workspaceRoot, 'src', 'domain', 'media.ts'));
    unrelatedUri = vscode.Uri.file(path.join(workspaceRoot, 'src', 'services', 'catalog.ts'));
    assert.ok(fs.existsSync(mediaUri.fsPath), 'the fixture copy is missing media.ts');

    await setRefreshOnSave(true);
  });

  after(async () => {
    await setRefreshOnSave(undefined);
    await vscode.window.tabGroups.close(previewTabs());
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    fs.rmSync(workspaceRoot, { recursive: true, force: true });
  });

  /**
   * Add a method to `MediaItem` in the copy and save it. The name is asserted on
   * afterwards, so each call has to use a fresh one.
   */
  async function addMethod(uri: vscode.Uri, name: string): Promise<void> {
    const document = await vscode.workspace.openTextDocument(uri);
    const anchor = document.getText().indexOf(ANCHOR);
    assert.ok(anchor > 0, `anchor ${JSON.stringify(ANCHOR)} not found in ${uri.fsPath}`);

    const edit = new vscode.WorkspaceEdit();
    edit.insert(
      uri,
      document.positionAt(anchor),
      `  ${name}(): string {\n    return '${name}';\n  }\n\n`,
    );
    assert.ok(await vscode.workspace.applyEdit(edit), 'the workspace edit was not applied');
    assert.ok(await document.save(), 'the document did not save');
  }

  function session(): NonNullable<LspUmlTestApi['activeSession']> {
    const active = api.activeSession;
    assert.ok(active, 'no diagram session is live');
    return active;
  }

  it('contributes the refresh and pin commands, the setting, and the panel affordance', () => {
    const extension = vscode.extensions.getExtension(EXTENSION_ID);
    assert.ok(extension);
    const contributes = extension.packageJSON.contributes as {
      commands: { command: string; title: string; category?: string; icon?: string }[];
      menus: Record<string, { command: string; group?: string; when?: string }[]>;
      configuration: { properties: Record<string, { type: string; default: unknown }> };
    };

    for (const id of [REFRESH, TOGGLE_PIN]) {
      const command = contributes.commands.find((entry) => entry.command === id);
      assert.ok(command, `${id} is not contributed`);
      assert.equal(command.category, 'LSP UML');
      // Both are also panel-adjacent buttons, so both need an icon.
      assert.ok(command.icon, `${id} has no icon for the editor/title affordance`);

      const item = contributes.menus['editor/title']?.find((entry) => entry.command === id);
      assert.ok(item, `${id} is not on editor/title`);
      assert.ok(
        item.when?.includes(VIEW_TYPE),
        `${id} would show on every editor title bar: when = ${String(item.when)}`,
      );
    }

    const setting = contributes.configuration.properties[SETTING];
    assert.ok(setting, `${SETTING} is not contributed`);
    assert.equal(setting.type, 'boolean');
    assert.equal(setting.default, true, 'live update must be on by default');
  });

  it('opens a live session naming the file the diagram came from', async () => {
    await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(mediaUri));
    await vscode.commands.executeCommand(CLASS_DIAGRAM, mediaUri);

    await waitFor(() => api.lastDiagram?.title === 'media.ts', 'the first diagram');
    await waitFor(() => previewTabs().length === 1, 'the preview tab to open');

    const active = session();
    assert.equal(active.kind, 'class');
    assert.equal(active.title, 'UML — media.ts');
    assert.equal(active.displayTitle, 'UML — media.ts');
    assert.equal(active.stale, false);
    assert.equal(active.pinned, false);
    assert.deepEqual(active.contributingUris, [mediaUri.toString()]);
    assert.ok(api.lastDiagram?.source.includes('class "MediaItem" as MediaItem'));
  });

  // features/live-update.feature: "Edits to unrelated files do not mark the
  // diagram stale".
  it('ignores a save to a file whose symbols are not in the diagram', async () => {
    const before = session().refreshCount;

    const document = await vscode.workspace.openTextDocument(unrelatedUri);
    const edit = new vscode.WorkspaceEdit();
    edit.insert(unrelatedUri, document.positionAt(0), '// touched by the live-update suite\n');
    assert.ok(await vscode.workspace.applyEdit(edit));
    assert.ok(await document.save());

    await settle();

    const active = session();
    assert.equal(active.stale, false, 'an unrelated file marked the diagram stale');
    assert.equal(active.refreshCount, before, 'an unrelated file triggered a re-harvest');
    assert.equal(previewTabs()[0]?.label, 'UML — media.ts');
  });

  // features/live-update.feature: "Diagram refreshes on save".
  it('re-harvests and re-renders when a contributing file is saved', async () => {
    await addMethod(mediaUri, 'cancelOrder');

    await waitFor(
      () => api.lastDiagram?.source.includes('cancelOrder') === true,
      'the diagram to pick up the new method',
    );

    const active = session();
    assert.equal(active.stale, false, 'a completed refresh left the diagram stale');
    assert.equal(active.displayTitle, 'UML — media.ts');
    assert.ok(active.refreshCount >= 1);
    // The refresh went into the panel that was already open, not a new one.
    assert.equal(previewTabs().length, 1);
    assert.equal(previewTabs()[0]?.label, 'UML — media.ts');
    assert.ok(
      api.lastDiagram?.source.includes('class "MediaItem" as MediaItem'),
      'the refresh lost the rest of the diagram',
    );
  });

  // features/live-update.feature: "Stale indicator when auto-refresh is off".
  it('marks the diagram stale and leaves it alone when refreshOnSave is off', async () => {
    await setRefreshOnSave(false);
    const before = session().refreshCount;
    const previous = api.lastDiagram?.source;
    assert.ok(previous);

    await addMethod(mediaUri, 'renewLoan');

    await waitFor(() => session().stale, 'the stale indicator');
    await settle();

    const active = session();
    assert.equal(active.refreshCount, before, 'the diagram refreshed with the setting off');
    assert.equal(active.displayTitle, 'UML — media.ts (stale)');
    assert.equal(api.lastDiagram?.source, previous, 'the diagram content changed while stale');
    await waitFor(
      () => previewTabs()[0]?.label === 'UML — media.ts (stale)',
      'the panel title to carry the stale suffix',
    );
  });

  // features/live-update.feature: "Manual refresh clears staleness".
  it('refreshes on demand and clears the stale indicator', async () => {
    assert.equal(session().stale, true, 'this scenario needs a stale diagram');

    await vscode.commands.executeCommand(REFRESH);

    await waitFor(
      () => api.lastDiagram?.source.includes('renewLoan') === true,
      'the manual refresh to land',
    );
    const active = session();
    assert.equal(active.stale, false);
    assert.equal(active.displayTitle, 'UML — media.ts');
    await waitFor(
      () => previewTabs()[0]?.label === 'UML — media.ts',
      'the stale suffix to disappear',
    );
  });

  // features/live-update.feature: "Pin a diagram to stop updates".
  it('pins, ignores saves while pinned, and catches up once on unpin', async () => {
    await setRefreshOnSave(true);

    await vscode.commands.executeCommand(TOGGLE_PIN);
    assert.equal(session().pinned, true);
    assert.equal(session().displayTitle, 'UML — media.ts (pinned)');

    const before = session().refreshCount;
    const previous = api.lastDiagram?.source;
    assert.ok(previous);

    await addMethod(mediaUri, 'archiveItem');
    await waitFor(() => session().stale, 'the pinned session to notice the change');
    await settle();

    const pinned = session();
    assert.equal(pinned.refreshCount, before, 'a pinned diagram refreshed on save');
    assert.equal(api.lastDiagram?.source, previous, 'a pinned diagram changed on save');
    // The pinned indicator replaces the stale one, per the feature file.
    assert.equal(pinned.displayTitle, 'UML — media.ts (pinned)');
    await waitFor(
      () => previewTabs()[0]?.label === 'UML — media.ts (pinned)',
      'the panel title to carry the pinned suffix',
    );

    await vscode.commands.executeCommand(TOGGLE_PIN);

    await waitFor(
      () => api.lastDiagram?.source.includes('archiveItem') === true,
      'unpinning to catch the diagram up',
    );
    const unpinned = session();
    assert.equal(unpinned.pinned, false);
    assert.equal(unpinned.stale, false);
    assert.equal(unpinned.displayTitle, 'UML — media.ts');
    assert.equal(unpinned.refreshCount, before + 1, 'unpinning refreshed more than once');
  });

  it('ends the session when the preview panel is closed', async () => {
    await vscode.window.tabGroups.close(previewTabs());
    await waitFor(() => api.activeSession === undefined, 'the session to end with its panel');

    // A save with no session must be harmless.
    await addMethod(mediaUri, 'afterClose');
    await settle(1_000);
    assert.equal(api.activeSession, undefined);
  });
});
