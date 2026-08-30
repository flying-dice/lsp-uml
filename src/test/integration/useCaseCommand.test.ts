/**
 * Card 34's end-to-end proof: `lsp-uml.generateUseCaseDiagram`, in a real
 * extension host, against `corpus/typescript` with a live tsserver.
 *
 * Nothing is stubbed. Each test executes the command by name with a real folder
 * URI — the explorer gesture — and reads back the `UseCaseModel` the command
 * handed the preview, through `LspUmlTestApi.lastUseCaseDiagram`
 * (src/testApi.ts), because the host can see that a webview opened but not what
 * is inside it.
 *
 * ## Which direction the corpus actually demonstrates, and why
 *
 * The corpus's dependency arrow points one way: `services` calls `domain`
 * (`LendingService.checkout` calls `Catalog.find`, `Member.addLoan`,
 * `MediaItem.describe`, `MediaItem.loanPeriodDays` and `Notifier.notify`), and
 * nothing calls back. So the two boundaries answer differently, and both answers
 * are asserted here rather than only the flattering one:
 *
 * - **`src/domain`** is the real use-case view — five callables offered to one
 *   actor, `src/services`.
 * - **`src/services`** is honestly empty. Nothing in the corpus calls into it;
 *   `src/index.ts` re-exports its classes, and a re-export is not a call. The
 *   view says so in its legend instead of inventing an actor for it, and that
 *   scenario is as much a part of the claim as the first one.
 */

import * as assert from 'node:assert/strict';

import * as vscode from 'vscode';

import type { LspUmlApi, LspUmlTestApi } from '../../extension';

const EXTENSION_ID = 'jonathanturnock.lsp-uml';
const COMMAND = 'lsp-uml.generateUseCaseDiagram';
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
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (predicate()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.fail(`timed out waiting for ${what}`);
}

describe('generate-use-case-diagram command, end to end', function () {
  this.timeout(300_000);

  let api: LspUmlTestApi;

  before(async () => {
    const extension = vscode.extensions.getExtension<LspUmlApi>(EXTENSION_ID);
    assert.ok(extension, `extension ${EXTENSION_ID} not found in the host`);
    api = (await extension.activate()).__test;
    assert.ok(api, 'activate() returned no API — this suite reads lastUseCaseDiagram from it');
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
    // The word "derived" is in the title on purpose: decision 17 forbids the UI
    // from claiming these are the use cases of the product.
    assert.equal(command.title, 'Use Case Diagram (derived)');
    assert.equal(command.category, 'LSP UML');

    const menuItem = contributes.menus['lsp-uml.menu']?.find((entry) => entry.command === COMMAND);
    assert.ok(menuItem, `${COMMAND} is not in the lsp-uml.menu submenu`);
    assert.equal(menuItem.group, 'lsp-uml', 'the use-case entry must share the lsp-uml group');

    // The explorer is the *primary* gesture: a boundary is a place in the tree.
    for (const menu of ['explorer/context', 'editor/context']) {
      assert.equal(
        contributes.menus[menu]?.some((entry) => entry.submenu === 'lsp-uml.menu'),
        true,
        `${menu} must offer the LSP-UML submenu (which carries the use-case command)`,
      );
    }

    assert.equal(
      contributes.configuration?.properties['lsp-uml.useCase.maxCallerLookups']?.default,
      200,
    );
  });

  describe('src/domain — a real boundary with a real caller', () => {
    before(async () => {
      await vscode.commands.executeCommand(COMMAND, workspaceUri('src', 'domain'));
      await waitFor(
        () => api.lastUseCaseDiagram?.title === 'src/domain',
        'the use-case view for src/domain',
      );
    });

    it('opens the shared preview panel with a use-case title', async () => {
      await waitFor(
        () => previewTabs().some((tab) => tab.label === 'Use Cases — src/domain'),
        'the preview tab to be titled for the use-case view',
      );
    });

    it('names the boundary after the folder, relative to the workspace root', () => {
      const view = api.lastUseCaseDiagram;
      assert.ok(view);
      assert.equal(view.model.boundary.name, 'src/domain');
      assert.equal(view.model.boundary.uri, workspaceUri('src', 'domain').toString());
      assert.match(view.source, /^@startuml\n/u);
      assert.match(view.source, /@enduml\n$/u);
      assert.ok(view.source.includes('rectangle "src/domain" {'));
    });

    it('finds the callables services really calls into domain', () => {
      const view = api.lastUseCaseDiagram;
      assert.ok(view);
      const names = view.model.useCases.map((useCase) => useCase.name);
      // Every one of these is a call written in
      // corpus/typescript/src/services/lendingService.ts:12-25.
      for (const expected of [
        'Member.addLoan',
        'MediaItem.describe',
        'MediaItem.loanPeriodDays',
        'Notifier.notify',
      ]) {
        assert.ok(names.includes(expected), `${expected} missing from use cases: ${names.join(', ')}`);
      }
    });

    it('draws src/services as the actor, and nothing else', () => {
      const view = api.lastUseCaseDiagram;
      assert.ok(view);
      assert.deepEqual(
        view.model.actors.map((actor) => actor.name),
        ['src/services'],
        'the only module that calls into the corpus domain is src/services',
      );
      assert.ok(view.source.includes('actor "src/services" as actor_src_services'));
      assert.ok(
        view.model.actors[0]?.location?.uri.endsWith('/src/services'),
        'the actor should point at the directory it stands for',
      );
    });

    it('links every use case to that actor, with at least one call site each', () => {
      const view = api.lastUseCaseDiagram;
      assert.ok(view);
      assert.equal(view.model.links.length, view.model.useCases.length);
      for (const link of view.model.links) {
        assert.ok(link.callSiteCount >= 1, `a link with ${link.callSiteCount} call sites`);
        assert.ok(
          view.model.useCases.some((useCase) => useCase.id === link.useCaseId),
          'every link must resolve to a use case in the model',
        );
      }
      // Every use case is drawn, and drawn from the actor.
      for (const useCase of view.model.useCases) {
        assert.ok(
          view.source.includes(`usecase "${useCase.name}" as `),
          `${useCase.name} was not drawn in:\n${view.source}`,
        );
      }
      assert.ok(view.source.includes('actor_src_services --> uc_'));
    });

    it('does not promote a callable nothing outside the boundary calls', () => {
      const view = api.lastUseCaseDiagram;
      assert.ok(view);
      const names = view.model.useCases.map((useCase) => useCase.name);
      // Declared in the corpus, called by nobody in it. Confirmed independently
      // against the raw provider in ./references.test.ts, so a failure here is
      // this pass's classification and not the server changing its mind.
      for (const absent of ['Loan.isOverdue', 'Member.activeLoans']) {
        assert.ok(!names.includes(absent), `${absent} should not be a use case: ${names.join(', ')}`);
      }
    });

    it('follows virtual dispatch, because tsserver does — and that is worth seeing', () => {
      const view = api.lastUseCaseDiagram;
      assert.ok(view);
      const names = view.model.useCases.map((useCase) => useCase.name);
      // `checkout` writes `item.describe()` and `item.loanPeriodDays()` against
      // the abstract `MediaItem`. tsserver's incoming-call provider answers for
      // the base declaration *and* for every override, so the view shows the
      // base and both subclasses. That is not double counting: each override is
      // genuinely a callable this folder offers that the call can land on, and a
      // view that hid `Book.loanPeriodDays` would be claiming the polymorphism
      // away (docs/10, "Use-case derivation").
      for (const expected of ['Book.describe', 'Book.loanPeriodDays', 'Dvd.loanPeriodDays']) {
        assert.ok(
          names.includes(expected),
          `${expected} missing — tsserver used to resolve the virtual call to it: ${names.join(', ')}`,
        );
      }
    });

    it('treats a constructor as a callable the boundary offers', () => {
      const view = api.lastUseCaseDiagram;
      assert.ok(view);
      const names = view.model.useCases.map((useCase) => useCase.name);
      // `checkout` writes `new Loan(item, member.id, dueDate)`. Constructing a
      // domain object across a boundary is exactly the kind of thing a use-case
      // view should show, and `CALLABLE_MEMBER_KINDS` includes `constructor` for
      // this reason (src/ir/memberQueries.ts).
      assert.ok(
        names.includes('Loan.constructor'),
        `Loan.constructor missing from use cases: ${names.join(', ')}`,
      );
    });

    it('counts what it is not showing rather than staying silent about it', () => {
      const view = api.lastUseCaseDiagram;
      assert.ok(view);
      const caps = view.model.meta.caps;
      assert.ok(caps.callablesFound > view.model.useCases.length);
      assert.equal(caps.callablesQueried, caps.callablesFound, 'the corpus is well under the cap');
      assert.ok(
        caps.callablesWithoutExternalCallers > 0,
        'the corpus domain has callables nothing outside it calls',
      );
      const notes = (view.model.meta.notes ?? []).join('\n');
      assert.match(notes, /no caller outside the boundary/u);
      assert.match(notes, /not the same as unused/u);
    });

    it('carries the derived-view caveat the spec requires, in the diagram itself', () => {
      const view = api.lastUseCaseDiagram;
      assert.ok(view);
      assert.ok(
        view.source.includes('an actor here is a calling module, never a person'),
        `the derived-view caveat is missing from:\n${view.source}`,
      );
      assert.ok(view.source.includes('Only calls a static call hierarchy can see are counted.'));
      assert.ok(view.source.includes('Partial data — this view is not a complete picture:'));
    });

    it('opens a live session tied to the boundary', () => {
      const session = api.activeSession;
      assert.ok(session, 'no diagram session was adopted');
      assert.equal(session.kind, 'usecase');
      assert.equal(session.title, 'Use Cases — src/domain');
    });
  });

  describe('src/services — a boundary nothing calls into', () => {
    before(async () => {
      await vscode.commands.executeCommand(COMMAND, workspaceUri('src', 'services'));
      await waitFor(
        () => api.lastUseCaseDiagram?.title === 'src/services',
        'the use-case view for src/services',
      );
    });

    it('draws the boundary and says nothing was found calling into it', () => {
      const view = api.lastUseCaseDiagram;
      assert.ok(view);
      // The corpus arrow points services → domain. `src/index.ts` re-exports
      // these classes, and a re-export is not a call — which is exactly why this
      // view is built on incoming calls rather than on references (decision 17).
      assert.deepEqual(view.model.useCases, [], 'nothing in the corpus calls into services');
      assert.deepEqual(view.model.actors, []);
      assert.ok(view.source.includes('rectangle "src/services"'));
      assert.ok(!view.source.includes('rectangle "src/services" {'));
      assert.ok(
        view.source.includes('Nothing outside src/services was found calling into it.'),
        `the empty-boundary explanation is missing from:\n${view.source}`,
      );
    });

    it('is still a valid, opened diagram rather than a dialog', async () => {
      await waitFor(
        () => previewTabs().some((tab) => tab.label === 'Use Cases — src/services'),
        'the preview tab for the empty boundary',
      );
    });
  });

  it('widens a file target to the folder it is in, since a boundary is a folder', async () => {
    await vscode.commands.executeCommand(
      COMMAND,
      workspaceUri('src', 'domain', 'member.ts'),
    );
    await waitFor(
      () => api.lastUseCaseDiagram?.title === 'src/domain',
      'a file target to be answered as its folder',
    );
    const view = api.lastUseCaseDiagram;
    assert.ok(view);
    assert.equal(view.model.boundary.uri, workspaceUri('src', 'domain').toString());
  });

  it('honours lsp-uml.useCase.maxCallerLookups by capping and saying so', async () => {
    const config = vscode.workspace.getConfiguration('lsp-uml.useCase');
    await config.update('maxCallerLookups', 10, vscode.ConfigurationTarget.Workspace);
    try {
      await vscode.commands.executeCommand(COMMAND, workspaceUri('src'));
      await waitFor(
        () => api.lastUseCaseDiagram?.model.meta.caps.maxCallerLookups === 10,
        'the capped use-case view',
      );
      const view = api.lastUseCaseDiagram;
      assert.ok(view);
      const caps = view.model.meta.caps;
      assert.equal(caps.callablesQueried, 10, 'the scan should stop at the budget');
      assert.ok(caps.callablesFound > 10, 'corpus/typescript/src has more than ten callables');
      const notes = (view.model.meta.notes ?? []).join('\n');
      assert.match(notes, /Scanned 10 of \d+ callables/u);
      assert.ok(
        view.source.includes('Scanned 10 of'),
        `the cap disclosure is missing from the diagram:\n${view.source}`,
      );
    } finally {
      await config.update('maxCallerLookups', undefined, vscode.ConfigurationTarget.Workspace);
    }
  });
});
