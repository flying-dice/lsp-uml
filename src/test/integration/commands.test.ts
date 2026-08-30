/**
 * Card 07's end-to-end proof: the *command*, not its parts.
 *
 * Everything here goes through `vscode.commands.executeCommand`, in a real
 * extension host, against `corpus/typescript` with a live tsserver. Nothing is
 * stubbed: the PlantUML asserted on is the string the command handed to the
 * preview panel, read back through the extension's activation API
 * (`LspUmlTestApi.lastDiagram`, src/extension.ts:17-19), because the host can see
 * that a webview opened but not what is inside it.
 *
 * The three entry points shipped in package.json map onto the three arguments a
 * command can arrive with:
 *
 * - command palette → no argument, so the active editor is the target;
 * - editor/explorer context menu on a file → a file URI argument;
 * - explorer context menu on a folder → a folder URI argument (the
 *   `withProgress` + cancellation path).
 */

import * as assert from 'node:assert/strict';

import * as vscode from 'vscode';

import type { LspUmlApi, LspUmlTestApi } from '../../extension';

const EXTENSION_ID = 'jonathanturnock.lsp-uml';
const COMMAND = 'lsp-uml.generateClassDiagram';
const VIEW_TYPE = 'lsp-uml.plantumlPreview';

function workspaceUri(...segments: string[]): vscode.Uri {
  const folder = vscode.workspace.workspaceFolders?.[0];
  assert.ok(folder, 'no workspace folder open — runTests.ts must launch with corpus/typescript');
  return segments.length === 0 ? folder.uri : vscode.Uri.joinPath(folder.uri, ...segments);
}

function previewTabs(): vscode.Tab[] {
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

describe('generate-class-diagram command, end to end', function () {
  this.timeout(180_000);

  let api: LspUmlTestApi;

  before(async () => {
    const extension = vscode.extensions.getExtension<LspUmlApi>(EXTENSION_ID);
    assert.ok(extension, `extension ${EXTENSION_ID} not found in the host`);
    // Everything a host test can observe lives under `__test` — the extension
    // itself has no public API (src/extension.ts).
    api = (await extension.activate()).__test;
    assert.ok(api, 'activate() returned no API — the e2e suite reads lastDiagram from it');
  });

  after(async () => {
    await vscode.window.tabGroups.close(previewTabs());
  });

  it('is contributed to the palette and to both context menus, via the LSP-UML submenu', () => {
    // The manifest is the contract for the three entry points; assert it rather
    // than trusting a comment. (The host offers no API to enumerate menus.)
    const extension = vscode.extensions.getExtension(EXTENSION_ID);
    assert.ok(extension);
    const contributes = extension.packageJSON.contributes as {
      commands: { command: string; title: string; category?: string }[];
      submenus?: { id: string; label: string }[];
      menus: Record<string, { command?: string; submenu?: string; group?: string; when?: string }[]>;
    };

    const command = contributes.commands.find((entry) => entry.command === COMMAND);
    assert.ok(command, 'the command is not contributed');
    assert.equal(command.category, 'LSP UML');

    const submenu = contributes.submenus?.find((entry) => entry.id === 'lsp-uml.menu');
    assert.ok(submenu, 'the lsp-uml.menu submenu is not declared in contributes.submenus');
    assert.equal(submenu.label, 'LSP-UML');

    for (const menu of ['editor/context', 'explorer/context']) {
      const item = contributes.menus[menu]?.find((entry) => entry.submenu === 'lsp-uml.menu');
      assert.ok(item, `the LSP-UML submenu is not on ${menu}`);
      assert.equal(item.group, 'lsp-uml');
    }

    const item = contributes.menus['lsp-uml.menu']?.find((entry) => entry.command === COMMAND);
    assert.ok(item, `${COMMAND} is not in the lsp-uml.menu submenu`);
    assert.equal(item.group, 'lsp-uml');
    assert.equal(item.when, 'resourceScheme == file');
  });

  it('diagrams the active editor when invoked with no argument (command palette)', async () => {
    const uri = workspaceUri('src', 'domain', 'media.ts');
    await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(uri));

    await vscode.commands.executeCommand(COMMAND);

    await waitFor(() => previewTabs().length === 1, 'the preview tab to open');
    assert.equal(previewTabs()[0]?.label, 'UML — media.ts');

    const diagram = api.lastDiagram;
    assert.ok(diagram, 'the command recorded no diagram');
    assert.equal(diagram.title, 'media.ts');
    assert.match(diagram.source, /^@startuml\n/);
    assert.match(diagram.source, /@enduml\n$/);
    assert.ok(diagram.source.includes('title media.ts'));
    assert.ok(
      diagram.source.includes('class "MediaItem" as MediaItem'),
      `MediaItem missing from:\n${diagram.source}`,
    );
    assert.ok(diagram.source.includes('class "Book" as Book'));
    // The whole hierarchy lives in media.ts, so a single-file harvest sees it.
    assert.ok(
      diagram.source.includes('Book --|> MediaItem'),
      `inheritance arrow missing from:\n${diagram.source}`,
    );
    assert.ok(diagram.source.includes('Dvd --|> MediaItem'));
    // A file harvest is one directory: no package boxes.
    assert.ok(!diagram.source.includes('package "'));
  });

  it('diagrams a file passed as a URI argument (editor/explorer context menu)', async () => {
    const uri = workspaceUri('src', 'services', 'emailNotifier.ts');

    await vscode.commands.executeCommand(COMMAND, uri);

    // The same panel is reused, retitled — never a second one.
    await waitFor(() => previewTabs()[0]?.label === 'UML — emailNotifier.ts', 'the tab to retitle');
    assert.equal(previewTabs().length, 1);

    const diagram = api.lastDiagram;
    assert.ok(diagram);
    assert.equal(diagram.title, 'emailNotifier.ts');
    assert.ok(diagram.source.includes('class "EmailNotifier" as EmailNotifier'));
    // Notifier lives in another file, so this harvest legitimately finds no
    // edge — and the caveat has to reach the user inside the diagram.
    assert.ok(
      diagram.source.includes('note as PARTIAL_DATA'),
      `harvest caveats were not surfaced:\n${diagram.source}`,
    );
    assert.ok(diagram.source.includes('outside the harvested scope'));
  });

  it('diagrams a folder passed as a URI argument (explorer context menu on src)', async () => {
    const uri = workspaceUri('src');

    await vscode.commands.executeCommand(COMMAND, uri);

    await waitFor(() => previewTabs()[0]?.label === 'UML — src', 'the tab to retitle to the folder');
    assert.equal(previewTabs().length, 1, 'a folder run opened a second panel');

    const diagram = api.lastDiagram;
    assert.ok(diagram);
    assert.equal(diagram.title, 'src');
    assert.equal(diagram.model.meta.scope?.kind, 'folder');

    // Every corpus type, from every file under the folder.
    for (const name of [
      'MediaItem',
      'Book',
      'Dvd',
      'Notifier',
      'EmailNotifier',
      'Catalog',
      'LendingService',
      'Loan',
      'LoanStatus',
      'Member',
      'Repository',
    ]) {
      assert.ok(diagram.source.includes(`"${name}"`), `${name} missing from the folder diagram`);
    }

    // Edges a per-file harvest cannot see, because the supertype is elsewhere.
    assert.ok(
      diagram.source.includes('Book --|> MediaItem'),
      `inheritance arrow missing from:\n${diagram.source}`,
    );
    assert.ok(diagram.source.includes('EmailNotifier ..|> Notifier'));

    // A folder diagram groups by directory.
    assert.ok(diagram.source.includes('package "domain" {'));
    assert.ok(diagram.source.includes('package "services" {'));
  });

  it('leaves the last good diagram alone when a target yields no types', async () => {
    const before = api.lastDiagram;
    assert.ok(before);

    // A pure re-export barrel: real file, real server, zero types.
    await vscode.commands.executeCommand(COMMAND, workspaceUri('src', 'index.ts'));

    assert.equal(previewTabs().length, 1, 'an empty harvest opened or closed a panel');
    assert.equal(previewTabs()[0]?.label, 'UML — src', 'the preview was overwritten with nothing');
    assert.equal(api.lastDiagram, before, 'an empty model was recorded as a diagram');
  });
});
