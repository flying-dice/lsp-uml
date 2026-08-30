/**
 * Card 17's end-to-end proof: `lsp-uml.generateSequenceDiagram`, in a real
 * extension host, against `corpus/typescript` with a live tsserver.
 *
 * Nothing is stubbed. The command reads the *cursor*, so each test puts a real
 * cursor in a real editor and then executes the command by name; the PlantUML
 * asserted on is the string the command handed to the preview panel, read back
 * through `LspUmlTestApi.lastSequenceDiagram` (src/extension.ts) because the host
 * can see that a webview opened but not what is inside it.
 *
 * The two corpus cases are the two the spec cares about:
 *
 * - `LendingService.checkout` — a real chain, `checkout → Catalog.find →
 *   Repository.get`, which proves participants are resolved to their *classes*
 *   through `documentSymbol` on each callee's file and not guessed from a name;
 * - `LendingService.overdueFine` — genuinely self-recursive, which proves the
 *   walk marks recursion instead of looping.
 */

import * as assert from 'node:assert/strict';

import * as vscode from 'vscode';

import type { LspUmlApi, LspUmlTestApi } from '../../extension';

const EXTENSION_ID = 'jonathanturnock.lsp-uml';
const COMMAND = 'lsp-uml.generateSequenceDiagram';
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

/**
 * Put the cursor on the first occurrence of `needle` in `uri` and run the
 * command. Searching the live document text rather than hard-coding a
 * line/column keeps the test honest if the corpus is ever reformatted — and the
 * corpus is off-limits to this card, so it must not depend on its exact layout.
 */
async function runAt(uri: vscode.Uri, needle: string): Promise<void> {
  const document = await vscode.workspace.openTextDocument(uri);
  const offset = document.getText().indexOf(needle);
  assert.ok(offset >= 0, `"${needle}" not found in ${uri.path}`);
  const position = document.positionAt(offset + needle.length);

  const editor = await vscode.window.showTextDocument(document);
  editor.selection = new vscode.Selection(position, position);

  await vscode.commands.executeCommand(COMMAND, uri);
}

describe('generate-sequence-diagram command, end to end', function () {
  this.timeout(180_000);

  let api: LspUmlTestApi;

  before(async () => {
    const extension = vscode.extensions.getExtension<LspUmlApi>(EXTENSION_ID);
    assert.ok(extension, `extension ${EXTENSION_ID} not found in the host`);
    // Everything a host test can observe lives under `__test` — the extension
    // itself has no public API (src/extension.ts).
    api = (await extension.activate()).__test;
    assert.ok(api, 'activate() returned no API — the e2e suite reads lastSequenceDiagram from it');
  });

  after(async () => {
    await vscode.window.tabGroups.close(previewTabs());
  });

  it('is contributed to the palette, the LSP-UML submenu, and settings', () => {
    const extension = vscode.extensions.getExtension(EXTENSION_ID);
    assert.ok(extension);
    const contributes = extension.packageJSON.contributes as {
      commands: { command: string; title: string; category?: string }[];
      menus: Record<string, { command?: string; submenu?: string; group?: string }[]>;
      configuration?: { properties: Record<string, { default?: unknown }> };
    };

    const command = contributes.commands.find((entry) => entry.command === COMMAND);
    assert.ok(command, 'the command is not contributed');
    assert.equal(command.title, 'Sequence Diagram');
    assert.equal(command.category, 'LSP UML');

    // Card 26 grouped editor/context and explorer/context under one shared
    // LSP-UML submenu, so the command now lives in the submenu's own section
    // rather than directly on either context menu.
    const menuItem = contributes.menus['lsp-uml.menu']?.find((entry) => entry.command === COMMAND);
    assert.ok(menuItem, `${COMMAND} is not in the lsp-uml.menu submenu`);
    assert.equal(menuItem.group, 'lsp-uml', 'the sequence entry must share the lsp-uml group');

    for (const menu of ['editor/context', 'explorer/context']) {
      assert.equal(
        contributes.menus[menu]?.some((entry) => entry.submenu === 'lsp-uml.menu'),
        true,
        `${menu} must offer the LSP-UML submenu (which carries the sequence command)`,
      );
    }

    const properties = contributes.configuration?.properties ?? {};
    assert.equal(properties['lsp-uml.sequence.maxDepth']?.default, 3);
    assert.equal(properties['lsp-uml.sequence.includeExternal']?.default, false);
  });

  describe('LendingService.checkout — a real call chain', () => {
    before(async () => {
      await runAt(workspaceUri('src', 'services', 'lendingService.ts'), 'checkout(member');
      await waitFor(
        () => api.lastSequenceDiagram?.title === 'LendingService.checkout',
        'the sequence diagram for checkout',
      );
    });

    it('opens the shared preview panel with a sequence title', async () => {
      await waitFor(
        () => previewTabs().some((tab) => tab.label === 'Sequence — LendingService.checkout'),
        'the preview tab to be titled for the sequence diagram',
      );
    });

    it('resolves the originating participant to its class', () => {
      const diagram = api.lastSequenceDiagram;
      assert.ok(diagram);
      assert.match(diagram.source, /^@startuml\n/);
      assert.match(diagram.source, /@enduml\n$/);
      assert.ok(
        diagram.source.includes('participant "LendingService" as LendingService'),
        `LendingService lifeline missing from:\n${diagram.source}`,
      );
      assert.equal(diagram.graph.participants[0]?.name, 'LendingService');
      assert.equal(diagram.graph.participants[0]?.kind, 'entity');
    });

    it('follows checkout → Catalog.find → Repository.get through the corpus', () => {
      const diagram = api.lastSequenceDiagram;
      assert.ok(diagram);
      // These names come from documentSymbol on each callee's own file. Nothing
      // in the call-hierarchy reply carries them (tsserver's `detail` is "").
      assert.ok(
        diagram.source.includes('LendingService -> Catalog : find()'),
        `checkout → Catalog.find missing from:\n${diagram.source}`,
      );
      assert.ok(
        diagram.source.includes('Catalog -> Repository : get()'),
        `find → Repository.get missing from:\n${diagram.source}`,
      );
      assert.ok(
        diagram.source.includes('participant "Catalog" as Catalog'),
        'the Catalog lifeline was not declared',
      );
      assert.ok(
        diagram.source.includes('participant "Repository" as Repository'),
        'the Repository lifeline was not declared',
      );
    });

    it('reaches the other collaborators checkout calls', () => {
      const diagram = api.lastSequenceDiagram;
      assert.ok(diagram);
      const messages = diagram.graph.calls.map((call) => {
        const node = diagram.graph.nodes.find((candidate) => candidate.id === call.to);
        return node?.symbolName ?? call.to;
      });
      for (const callee of ['find', 'addLoan', 'notify']) {
        assert.ok(
          messages.includes(callee),
          `${callee} missing from messages: ${messages.join(', ')}`,
        );
      }
    });

    it('declares participants in first-use order, root first', () => {
      const diagram = api.lastSequenceDiagram;
      assert.ok(diagram);
      const declared = diagram.source
        .split('\n')
        .filter((line) => line.startsWith('participant '))
        .map((line) => /participant "([^"]+)"/.exec(line)?.[1]);
      assert.equal(declared[0], 'LendingService');
      const catalogAt = declared.indexOf('Catalog');
      const repositoryAt = declared.indexOf('Repository');
      assert.ok(catalogAt > 0, 'Catalog was not declared');
      assert.ok(
        repositoryAt > catalogAt,
        `Repository (${repositoryAt}) must be declared after Catalog (${catalogAt})`,
      );
    });

    it('excludes standard-library participants by default', () => {
      const diagram = api.lastSequenceDiagram;
      assert.ok(diagram);
      // checkout calls Date.setDate / Date.getDate; with includeExternal off
      // they are filtered out, and the filtering is disclosed rather than silent.
      assert.equal(diagram.graph.meta.includeExternal, false);
      assert.ok(
        diagram.graph.participants.every((participant) => !participant.isExternal),
        'an external participant survived the default filter',
      );
      assert.ok(!diagram.source.includes('<<external>>'));
    });

    it('carries the static-call-data caveat the spec requires', () => {
      const diagram = api.lastSequenceDiagram;
      assert.ok(diagram);
      assert.ok(
        diagram.source.includes('Static call sites, not observed execution:'),
        `the static-data note is missing from:\n${diagram.source}`,
      );
    });
  });

  describe('LendingService.overdueFine — genuine recursion', () => {
    before(async () => {
      await runAt(workspaceUri('src', 'services', 'lendingService.ts'), 'overdueFine(daysOverdue');
      await waitFor(
        () => api.lastSequenceDiagram?.title === 'LendingService.overdueFine',
        'the sequence diagram for overdueFine',
      );
    });

    it('draws the self-call as a self-message annotated as recursive', () => {
      const diagram = api.lastSequenceDiagram;
      assert.ok(diagram);
      assert.ok(
        diagram.source.includes('LendingService -> LendingService : overdueFine()'),
        `the recursive self-message is missing from:\n${diagram.source}`,
      );
      assert.ok(
        diagram.source.includes('recursive call — overdueFine() is not expanded again'),
        `the recursion note is missing from:\n${diagram.source}`,
      );
    });

    it('marks the recursion in the IR and does not expand it', () => {
      const diagram = api.lastSequenceDiagram;
      assert.ok(diagram);
      const recursive = diagram.graph.calls.filter((call) => call.marker === 'recursion');
      assert.equal(recursive.length, 1, 'expected exactly one recursion-marked call');
      assert.equal(
        recursive[0]?.from,
        recursive[0]?.to,
        'a self-recursive call must have identical endpoints',
      );
      // Bounded: the walk stopped at the marker rather than following it.
      assert.ok(
        diagram.graph.calls.length <= 4,
        `recursion was expanded: ${diagram.graph.calls.length} messages`,
      );
    });
  });

  it('says so, rather than drawing nothing, when the cursor is not in a callable', async () => {
    // Seed a known-good diagram here rather than relying on a sibling suite:
    // mocha runs a suite's own tests before its nested describes, so ordering
    // between them is not a contract to lean on.
    const source = workspaceUri('src', 'services', 'lendingService.ts');
    await runAt(source, 'checkout(member');
    await waitFor(() => api.lastSequenceDiagram !== undefined, 'a diagram to record');
    const before = api.lastSequenceDiagram;
    assert.ok(before);

    // An import line: real file, real server, no enclosing function.
    await runAt(source, 'import { Loan }');

    assert.equal(
      api.lastSequenceDiagram,
      before,
      'a run with no callable under the cursor recorded a diagram anyway',
    );
  });

  it('honours lsp-uml.sequence.maxDepth by truncating instead of stopping silently', async () => {
    const config = vscode.workspace.getConfiguration('lsp-uml.sequence');
    await config.update('maxDepth', 1, vscode.ConfigurationTarget.Workspace);
    try {
      await runAt(workspaceUri('src', 'services', 'lendingService.ts'), 'checkout(member');
      await waitFor(
        () => api.lastSequenceDiagram?.graph.meta.maxDepth === 1,
        'the depth-1 sequence diagram',
      );

      const diagram = api.lastSequenceDiagram;
      assert.ok(diagram);
      assert.equal(diagram.graph.meta.truncated, true, 'depth 1 should truncate the corpus chain');
      assert.ok(
        diagram.graph.calls.some((call) => call.marker === 'truncated'),
        'no call was marked truncated',
      );
      assert.ok(
        diagram.source.includes('depth limit 1 reached'),
        `the truncation marker is missing from:\n${diagram.source}`,
      );
      // It is a note, not PlantUML's `...` delay marker: the marker may not sit
      // next to an activate/deactivate, which is exactly where a truncated call
      // lands (boards/project-backlog/25).
      assert.ok(
        !diagram.source.includes('...'),
        `the '...' delay marker is back, and it does not render:\n${diagram.source}`,
      );
      // The collapsed message itself survives — the spec asks for a *marked*
      // message, not a missing one.
      assert.ok(diagram.source.includes('LendingService -> Catalog : find()'));
      // …and nothing below it was expanded.
      assert.ok(!diagram.source.includes('Catalog -> Repository : get()'));
    } finally {
      await config.update('maxDepth', undefined, vscode.ConfigurationTarget.Workspace);
    }
  });

  it('shows flagged external participants when lsp-uml.sequence.includeExternal is on', async () => {
    const config = vscode.workspace.getConfiguration('lsp-uml.sequence');
    await config.update('includeExternal', true, vscode.ConfigurationTarget.Workspace);
    try {
      await runAt(workspaceUri('src', 'services', 'lendingService.ts'), 'checkout(member');
      await waitFor(
        () => api.lastSequenceDiagram?.graph.meta.includeExternal === true,
        'the include-external sequence diagram',
      );

      const diagram = api.lastSequenceDiagram;
      assert.ok(diagram);
      const externals = diagram.graph.participants.filter((participant) => participant.isExternal);
      assert.ok(
        externals.length > 0,
        `checkout calls Date methods; no external participant appeared. Participants: ${diagram.graph.participants
          .map((participant) => participant.name)
          .join(', ')}`,
      );
      assert.ok(
        diagram.source.includes('<<external>>'),
        `external participants must be badged:\n${diagram.source}`,
      );
    } finally {
      await config.update('includeExternal', undefined, vscode.ConfigurationTarget.Workspace);
    }
  });
});
