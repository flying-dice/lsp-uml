/**
 * Card 35's end-to-end proof: `lsp-uml.generateActivityDiagram`, in a real
 * extension host, against `corpus/typescript` with a live tsserver.
 *
 * Nothing is stubbed. The command reads the *cursor*, so each test puts a real
 * cursor in a real editor and then executes the command by name; the PlantUML
 * asserted on is the string the command handed to the preview panel, read back
 * through `LspUmlTestApi.lastActivityDiagram` (src/testApi.ts) because the host
 * can see that a webview opened but not what is inside it.
 *
 * What this suite is *for*, over and above the golden tests in
 * `src/render/plantuml/emitActivity.test.ts`: those prove the emitter writes what
 * it meant to write, from graphs a human typed. These prove the same output comes
 * out of a real walk of real code — that the actions really are the calls
 * `LendingService.checkout` makes, in the order the file writes them, that the
 * nesting box appears where tsserver actually reported a nested call, and that
 * the two disclosures decision 18 requires are on the picture a user gets.
 *
 * Engine acceptance is not this suite's job — `npm run test:render` renders these
 * shapes through the real PlantUML (decisions/12-render-validity-gate.md).
 */

import * as assert from 'node:assert/strict';

import * as vscode from 'vscode';

import type { LspUmlApi, LspUmlTestApi } from '../../extension';

const EXTENSION_ID = 'jonathanturnock.lsp-uml';
const COMMAND = 'lsp-uml.generateActivityDiagram';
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
async function placeCursor(uri: vscode.Uri, needle: string): Promise<void> {
  const document = await vscode.workspace.openTextDocument(uri);
  const offset = document.getText().indexOf(needle);
  assert.ok(offset >= 0, `"${needle}" not found in ${uri.path}`);
  const position = document.positionAt(offset + needle.length);

  const editor = await vscode.window.showTextDocument(document);
  editor.selection = new vscode.Selection(position, position);
}

async function runAt(uri: vscode.Uri, needle: string): Promise<void> {
  await placeCursor(uri, needle);
  await vscode.commands.executeCommand(COMMAND, uri);
}

/** The `:Owner.symbol();` lines, in order, with the partition indentation kept. */
function actionsOf(source: string): string[] {
  return source.split('\n').filter((line) => line.trim().startsWith(':'));
}

describe('generate-activity-diagram command, end to end', function () {
  this.timeout(180_000);

  let api: LspUmlTestApi;

  before(async () => {
    const extension = vscode.extensions.getExtension<LspUmlApi>(EXTENSION_ID);
    assert.ok(extension, `extension ${EXTENSION_ID} not found in the host`);
    api = (await extension.activate()).__test;
    assert.ok(api, 'activate() returned no API — this suite reads lastActivityDiagram from it');
  });

  after(async () => {
    await vscode.window.tabGroups.close(previewTabs());
  });

  it('is contributed to the palette and the LSP-UML submenu', () => {
    const extension = vscode.extensions.getExtension(EXTENSION_ID);
    assert.ok(extension);
    const contributes = extension.packageJSON.contributes as {
      commands: { command: string; title: string; category?: string }[];
      menus: Record<string, { command?: string; submenu?: string; group?: string }[]>;
      configuration?: { properties: Record<string, { default?: unknown }> };
    };

    const command = contributes.commands.find((entry) => entry.command === COMMAND);
    assert.ok(command, 'the command is not contributed');
    assert.equal(command.title, 'Activity Diagram');
    assert.equal(command.category, 'LSP UML');

    const menuItem = contributes.menus['lsp-uml.menu']?.find((entry) => entry.command === COMMAND);
    assert.ok(menuItem, `${COMMAND} is not in the lsp-uml.menu submenu`);
    assert.equal(menuItem.group, 'lsp-uml', 'the activity entry must share the lsp-uml group');

    assert.equal(
      contributes.menus['editor/context']?.some((entry) => entry.submenu === 'lsp-uml.menu'),
      true,
      'editor/context must offer the LSP-UML submenu (which carries the activity command)',
    );

    // Decision 18: no `lsp-uml.activity.*`. The walk is the sequence walk, and
    // one behaviour gets one setting.
    const properties = contributes.configuration?.properties ?? {};
    assert.equal(
      Object.keys(properties).some((key) => key.startsWith('lsp-uml.activity.')),
      false,
      `an activity-only setting appeared: ${Object.keys(properties).join(', ')}`,
    );
    assert.equal(properties['lsp-uml.sequence.maxDepth']?.default, 3);
  });

  describe('LendingService.checkout — a real call flow', () => {
    before(async () => {
      await runAt(workspaceUri('src', 'services', 'lendingService.ts'), 'checkout(member');
      await waitFor(
        () => api.lastActivityDiagram?.title === 'LendingService.checkout',
        'the activity diagram for checkout',
      );
    });

    it('opens the shared preview panel with an activity title', async () => {
      await waitFor(
        () => previewTabs().some((tab) => tab.label === 'Activity — LendingService.checkout'),
        'the preview tab to be titled for the activity diagram',
      );
    });

    it('is an activity-beta document bracketed by start and stop', () => {
      const diagram = api.lastActivityDiagram;
      assert.ok(diagram);
      assert.match(diagram.source, /^@startuml\n/);
      assert.match(diagram.source, /@enduml\n$/);
      assert.ok(diagram.source.includes('\nstart\n'), `no start in:\n${diagram.source}`);
      assert.ok(diagram.source.includes('\nstop\n'), `no stop in:\n${diagram.source}`);
      // A sequence diagram it is not: no lifelines, no arrows, no autonumber.
      assert.ok(!diagram.source.includes('participant '));
      assert.ok(!diagram.source.includes(' -> '));
      assert.ok(!diagram.source.includes('autonumber'));
    });

    it('draws the calls checkout really makes, in the order the source writes them', () => {
      const diagram = api.lastActivityDiagram;
      assert.ok(diagram);
      const actions = actionsOf(diagram.source);
      // checkout: this.catalog.find(...) → ... → item.loanPeriodDays() →
      // new Loan(...) → member.addLoan(...) → this.notifier.notify(...) →
      // item.describe(). The Date calls are external and filtered by default.
      const expected = [
        ':Catalog.find();',
        ':MediaItem.loanPeriodDays();',
        ':Member.addLoan();',
        ':Notifier.notify();',
        ':MediaItem.describe();',
      ];
      const flat = actions.map((line) => line.trim());
      for (const action of expected) {
        assert.ok(flat.includes(action), `${action} missing from:\n${actions.join('\n')}`);
      }
      // Order, not just membership: `Call.order` is source order and the flow
      // must not re-sort it.
      const positions = expected.map((action) => flat.indexOf(action));
      assert.deepEqual(
        [...positions].sort((a, b) => a - b),
        positions,
        `actions are out of source order:\n${actions.join('\n')}`,
      );
    });

    it('partitions a nested call by the entity whose code is running', () => {
      const diagram = api.lastActivityDiagram;
      assert.ok(diagram);
      // `Catalog.find` goes on to `Repository.get`, so `get` is drawn inside a
      // box named for Catalog — the owner of the body that is executing.
      assert.ok(
        diagram.source.includes(':Catalog.find();\npartition "Catalog" {\n  :Repository.get();'),
        `the Catalog partition around Repository.get is missing from:\n${diagram.source}`,
      );
    });

    it('draws no decision, fork or loop, whatever the code does', () => {
      const diagram = api.lastActivityDiagram;
      assert.ok(diagram);
      // `checkout` really does contain an `if` and an early return. None of it
      // is visible to the language server, so none of it is drawn.
      //
      // Line-anchored: every one of these is a statement in activity-beta, and
      // "repeated" occurs inside the standing caveat as an English word.
      const statements = diagram.source.split('\n').map((line) => line.trim());
      for (const forbidden of [/^if /, /^else/, /^endif/, /^fork/, /^repeat/, /^while /, /^-->/]) {
        assert.ok(
          !statements.some((line) => forbidden.test(line)),
          `invented control flow (${forbidden.source}) in:\n${diagram.source}`,
        );
      }
    });

    it('carries the no-branches caveat and the static-call disclosure', () => {
      const diagram = api.lastActivityDiagram;
      assert.ok(diagram);
      assert.ok(
        diagram.source.includes(
          'Conditional logic is not visible to the language server:\nthis shows calls in source order, not branches.',
        ),
        `the no-branches caveat is missing from:\n${diagram.source}`,
      );
      assert.ok(
        diagram.source.includes('Static call sites, not observed execution:'),
        `the static-data note is missing from:\n${diagram.source}`,
      );
    });

    it('discloses the externals the default settings filtered out', () => {
      const diagram = api.lastActivityDiagram;
      assert.ok(diagram);
      assert.equal(diagram.graph.meta.includeExternal, false);
      assert.ok(
        diagram.source.includes('outside the workspace were omitted'),
        `the filtered-externals note is missing from:\n${diagram.source}`,
      );
    });

    it('shares one walk with the sequence view — same graph, different picture', () => {
      const diagram = api.lastActivityDiagram;
      assert.ok(diagram);
      assert.equal(diagram.graph.meta.maxDepth, 3);
      assert.ok(diagram.graph.calls.length > 0);
      // The graph is the sequence view's graph; only the emitter differs.
      assert.equal(diagram.graph.participants[0]?.name, 'LendingService');
    });
  });

  describe('LendingService.overdueFine — genuine recursion', () => {
    before(async () => {
      await runAt(workspaceUri('src', 'services', 'lendingService.ts'), 'overdueFine(daysOverdue');
      await waitFor(
        () => api.lastActivityDiagram?.title === 'LendingService.overdueFine',
        'the activity diagram for overdueFine',
      );
    });

    it('annotates the self-call instead of drawing a loop back to it', () => {
      const diagram = api.lastActivityDiagram;
      assert.ok(diagram);
      assert.ok(
        diagram.source.includes(':LendingService.overdueFine();'),
        `the recursive action is missing from:\n${diagram.source}`,
      );
      assert.ok(
        diagram.source.includes('recursive call — overdueFine() is not expanded again'),
        `the recursion note is missing from:\n${diagram.source}`,
      );
      // A loop is control flow, and the walk saw none — it declined to expand.
      const statements = diagram.source.split('\n').map((line) => line.trim());
      assert.ok(!statements.some((line) => /^repeat/.test(line)));
      assert.ok(!statements.some((line) => line.includes('-->')));
    });

    it('emits the action exactly once', () => {
      const diagram = api.lastActivityDiagram;
      assert.ok(diagram);
      const drawn = diagram.source
        .split('\n')
        .filter((line) => line.trim() === ':LendingService.overdueFine();');
      assert.equal(drawn.length, 1, `expected one action, got ${drawn.length}`);
    });
  });

  it('says so, rather than drawing nothing, when the cursor is not in a callable', async () => {
    const source = workspaceUri('src', 'services', 'lendingService.ts');
    await runAt(source, 'checkout(member');
    await waitFor(() => api.lastActivityDiagram !== undefined, 'a diagram to record');
    const before = api.lastActivityDiagram;
    assert.ok(before);

    // An import line: real file, real server, no enclosing function.
    await runAt(source, 'import { Loan }');

    assert.equal(
      api.lastActivityDiagram,
      before,
      'a run with no callable under the cursor recorded a diagram anyway',
    );
  });

  it('honours lsp-uml.sequence.maxDepth by noting where the walk stopped', async () => {
    const config = vscode.workspace.getConfiguration('lsp-uml.sequence');
    await config.update('maxDepth', 1, vscode.ConfigurationTarget.Workspace);
    try {
      await runAt(workspaceUri('src', 'services', 'lendingService.ts'), 'checkout(member');
      await waitFor(
        () => api.lastActivityDiagram?.graph.meta.maxDepth === 1,
        'the depth-1 activity diagram',
      );

      const diagram = api.lastActivityDiagram;
      assert.ok(diagram);
      assert.equal(diagram.graph.meta.truncated, true, 'depth 1 should truncate the corpus chain');
      assert.ok(
        diagram.source.includes('note right: depth limit 1 reached — calls made by find() are not shown'),
        `the truncation note is missing from:\n${diagram.source}`,
      );
      // The action itself survives — an action that simply had nothing under it
      // would read as "find() calls nothing", which is a different claim.
      assert.ok(diagram.source.includes(':Catalog.find();'));
      // …and nothing below it was expanded.
      assert.ok(!diagram.source.includes(':Repository.get();'));
      assert.ok(!diagram.source.includes('partition'));
      assert.ok(!diagram.source.includes('...'));
    } finally {
      await config.update('maxDepth', undefined, vscode.ConfigurationTarget.Workspace);
    }
  });

  it('replaces a sequence diagram in the shared preview rather than sitting beside it', async () => {
    // One preview panel, one session (src/app/previewHost.ts). The two views of
    // one walk must not both claim to be on screen.
    // The cursor is placed here rather than inherited: mocha runs a suite's own
    // tests before its nested describes, so ordering between them is not a
    // contract to lean on.
    const source = workspaceUri('src', 'services', 'lendingService.ts');
    await placeCursor(source, 'checkout(member');
    await vscode.commands.executeCommand('lsp-uml.generateSequenceDiagram', source);
    await waitFor(
      () => api.lastSequenceDiagram?.title === 'LendingService.checkout',
      'the sequence diagram to take the preview first',
    );
    await runAt(source, 'checkout(member');
    await waitFor(
      () => api.lastActivityDiagram?.title === 'LendingService.checkout',
      'the activity diagram to take the preview',
    );
    assert.equal(
      api.lastSequenceDiagram,
      undefined,
      'the sequence diagram still claims the preview after an activity diagram was drawn',
    );
    assert.equal(api.activeSession?.kind, 'activity');
    assert.equal(api.activeSession?.title, 'Activity — LendingService.checkout');
  });
});
