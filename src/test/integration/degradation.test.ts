/**
 * Graceful degradation, proved offline.
 *
 * `features/graceful-degradation.feature` promises that a language server which
 * is missing, silent, or short on capabilities produces a *sparser* answer with
 * an honest notice — never a crash, never a stack trace, never a fabricated
 * diagram. The cheapest place to prove that is the default integration host:
 * it has VS Code's built-in language features and nothing else, so every
 * corpus fixture except `corpus/typescript/` is a file with **no language
 * server behind it at all**.
 *
 * That makes this suite the offline half of card 12. The other half —
 * "what does a real jdtls/Pylance/rust-analyzer actually yield" — needs
 * third-party extensions and lives in `matrix.test.ts` behind
 * `npm run test:matrix`.
 *
 * Two things are asserted for every serverless language:
 *
 *  1. the harvest resolves to an **empty but well-formed** `UmlModel` — right
 *     IR version, right scope, JSON-round-trippable, no entities invented;
 *  2. `meta.notes` explains itself in language-server terms and carries no
 *     stack trace (feature scenario "Notices name the responsible party").
 *
 * Then the two command-level paths the feature calls out: no active editor, and
 * a resource whose scheme is not `file`.
 */

import * as assert from 'node:assert/strict';

import * as vscode from 'vscode';

import type { LspUmlApi, LspUmlTestApi } from '../../extension';
import { VscodeSymbolSource } from '../../harvest';
import type { UmlModel } from '../../ir';

const EXTENSION_ID = 'jonathanturnock.lsp-uml';
const COMMAND = 'lsp-uml.generateClassDiagram';
const VIEW_TYPE = 'lsp-uml.plantumlPreview';

/**
 * A deliberately impatient retry ladder. The production one spends ~7s proving
 * a silent server is really silent (src/harvest/vscodeSymbolSource.ts:64-69);
 * here there is provably no provider registered, so the wait buys nothing and
 * would put half a minute on `npm run test:integration`.
 */
const IMPATIENT = {
  warmupRetry: { attempts: 2, initialDelayMs: 150, maxDelayMs: 300, timeoutMs: 8_000 },
  steadyRetry: { attempts: 1, initialDelayMs: 100, timeoutMs: 8_000 },
};

interface ServerlessFixture {
  readonly label: string;
  /** Path under `corpus/`, as segments. */
  readonly file: readonly string[];
  readonly folder: readonly string[];
}

/**
 * One fixture per corpus language with no built-in VS Code language server.
 * VS Code ships grammars for all five, which is exactly the trap: syntax
 * highlighting works, so the file *looks* supported, and only the provider
 * commands reveal that nothing is answering.
 */
const SERVERLESS: readonly ServerlessFixture[] = [
  {
    label: 'Java',
    file: ['java', 'src', 'main', 'java', 'com', 'lspuml', 'corpus', 'domain', 'MediaItem.java'],
    folder: ['java', 'src', 'main', 'java', 'com', 'lspuml', 'corpus', 'domain'],
  },
  { label: 'Python', file: ['python', 'lending', 'domain', 'media.py'], folder: ['python', 'lending', 'domain'] },
  { label: 'Go', file: ['go', 'domain', 'media.go'], folder: ['go', 'domain'] },
  { label: 'Rust', file: ['rust', 'src', 'domain', 'media.rs'], folder: ['rust', 'src', 'domain'] },
  { label: 'C#', file: ['csharp', 'Domain', 'MediaItem.cs'], folder: ['csharp', 'Domain'] },
];

/** `corpus/<…>` — the workspace is `corpus/typescript`, so these are its siblings. */
function corpusUri(...segments: string[]): vscode.Uri {
  const folder = vscode.workspace.workspaceFolders?.[0];
  assert.ok(folder, 'no workspace folder open — runTests.ts must launch with corpus/typescript');
  return vscode.Uri.joinPath(folder.uri, '..', ...segments);
}

function previewTabs(): vscode.Tab[] {
  return vscode.window.tabGroups.all
    .flatMap((group) => group.tabs)
    .filter(
      (tab) => tab.input instanceof vscode.TabInputWebview && tab.input.viewType.includes(VIEW_TYPE),
    );
}

/**
 * A model is "well formed" when a renderer or the webview bridge can consume it
 * without special-casing emptiness: the IR version is stamped, the scope it was
 * asked about is echoed back, and the whole thing survives `postMessage`
 * (structured clone is approximated here by a JSON round trip, which is
 * strictly harsher).
 */
function assertWellFormed(model: UmlModel, scopeUri: string, kind: 'file' | 'folder'): void {
  assert.equal(model.meta.irVersion, '1');
  assert.equal(model.meta.scope?.kind, kind);
  assert.equal(model.meta.scope?.uri, scopeUri);
  assert.equal(typeof model.meta.generatedAt, 'string');
  assert.ok(Array.isArray(model.entities) && Array.isArray(model.relationships));
  assert.deepEqual(JSON.parse(JSON.stringify(model)), model, 'the model does not survive the bridge');
}

/**
 * Feature line 44: a notice "attributes the limitation to the active language
 * server, not to lsp-uml", and no scenario tolerates a stack trace reaching the
 * user.
 */
function assertHonestNotes(notes: readonly string[], what: string): void {
  assert.ok(notes.length > 0, `${what}: an empty harvest must explain itself`);
  for (const note of notes) {
    assert.ok(!/\n\s+at\s/.test(note), `${what}: a stack trace leaked into a note: ${note}`);
    assert.ok(!/\b\w*Error\b/.test(note), `${what}: a raw error name leaked into a note: ${note}`);
    assert.ok(note.trim().length > 20, `${what}: note too terse to act on: ${note}`);
  }
}

/** Replace `showWarningMessage` for the duration of one command run. */
async function captureWarnings(run: () => Promise<void>): Promise<string[]> {
  const seen: string[] = [];
  const original = vscode.window.showWarningMessage;
  // The extension host hands the test script the *same* api object it hands the
  // extension under development, so this observes the real user-facing text
  // rather than re-deriving it. Restored in `finally`, always.
  (vscode.window as { showWarningMessage: unknown }).showWarningMessage = (
    message: string,
    ..._actions: unknown[]
  ): Thenable<string | undefined> => {
    seen.push(message);
    return Promise.resolve(undefined);
  };
  try {
    await run();
  } finally {
    (vscode.window as { showWarningMessage: unknown }).showWarningMessage = original;
  }
  return seen;
}

describe('graceful degradation: a corpus language with no language server installed', function () {
  this.timeout(180_000);

  for (const fixture of SERVERLESS) {
    it(`yields an empty, well-formed model with an honest note for ${fixture.label}`, async () => {
      const uri = corpusUri(...fixture.file);
      // A fresh source per language: `warm` is per-instance, and a source that
      // has already seen tsserver answer would skip the readiness ladder and
      // never record the note this test is about.
      const source = new VscodeSymbolSource(IMPATIENT);
      const model = await source.harvestDocument(uri.toString());

      console.log(`[degradation] ${fixture.label}: notes ${JSON.stringify(model.meta.notes ?? [])}`);

      assert.deepEqual(model.entities, [], `${fixture.label}: entities were invented`);
      assert.deepEqual(model.relationships, [], `${fixture.label}: edges were invented`);
      assertWellFormed(model, uri.toString(), 'file');

      const notes = model.meta.notes ?? [];
      assertHonestNotes(notes, fixture.label);
      assert.ok(
        notes.some((note) => note.includes('language server')),
        `${fixture.label}: no note blames the language server — got ${JSON.stringify(notes)}`,
      );
    });
  }

  it('degrades a folder scope the same way, without a rejection', async () => {
    const fixture = SERVERLESS.find((candidate) => candidate.label === 'Go');
    assert.ok(fixture);
    const uri = corpusUri(...fixture.folder);
    const source = new VscodeSymbolSource(IMPATIENT);
    const model = await source.harvestScope({ kind: 'folder', uri: uri.toString() });

    console.log(`[degradation] folder scope: notes ${JSON.stringify(model.meta.notes ?? [])}`);

    assert.deepEqual(model.entities, []);
    assert.deepEqual(model.relationships, []);
    assertWellFormed(model, uri.toString(), 'folder');

    const notes = model.meta.notes ?? [];
    assertHonestNotes(notes, 'folder scope');
    // Either the enumeration found nothing (a folder outside the workspace) or
    // it found files no server would speak for. Both are honest; silence is not.
    assert.ok(
      notes.some(
        (note) => note.includes('No files matched') || note.includes('never became ready'),
      ),
      `expected an enumeration or readiness note, got ${JSON.stringify(notes)}`,
    );
  });

  it('degrades a readable file that simply has no symbol provider', async () => {
    // `pom.xml` opens perfectly as text and has a grammar, so nothing about it
    // looks broken — there is just no provider registered for XML. This is the
    // failure mode users hit most and notice least.
    const uri = corpusUri('java', 'pom.xml');
    const source = new VscodeSymbolSource(IMPATIENT);
    const model = await source.harvestDocument(uri.toString());

    assert.deepEqual(model.entities, []);
    assertWellFormed(model, uri.toString(), 'file');
    assertHonestNotes(model.meta.notes ?? [], 'pom.xml');
  });
});

describe('graceful degradation: the command entry points', function () {
  this.timeout(180_000);

  let api: LspUmlTestApi;

  before(async () => {
    const extension = vscode.extensions.getExtension<LspUmlApi>(EXTENSION_ID);
    assert.ok(extension, `extension ${EXTENSION_ID} not found in the host`);
    // Everything a host test can observe lives under `__test` — the extension
    // itself has no public API (src/extension.ts).
    api = (await extension.activate()).__test;
  });

  beforeEach(async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  });

  it('warns instead of diagramming when there is no active editor', async () => {
    assert.equal(vscode.window.activeTextEditor, undefined, 'an editor survived closeAllEditors');
    const before = api.lastDiagram;

    const warnings = await captureWarnings(async () => {
      await vscode.commands.executeCommand(COMMAND);
    });

    console.log(`[degradation] no-active-editor warnings: ${JSON.stringify(warnings)}`);
    assert.equal(warnings.length, 1, 'exactly one warning is the right amount of noise');
    const [warning = ''] = warnings;
    assert.ok(warning.startsWith('LSP UML:'), `the warning must name the extension: ${warning}`);
    // Feature line 39-40: the message has to tell the user what to do next.
    assert.match(warning, /open a file|right-click/i);

    assert.equal(previewTabs().length, 0, 'a diagram was rendered with nothing to diagram');
    assert.equal(api.lastDiagram, before, 'lastDiagram changed on a no-op run');
  });

  it('warns instead of diagramming for a resource whose scheme is not file', async () => {
    const before = api.lastDiagram;
    // No provider is registered for this scheme, so `openTextDocument` fails —
    // the same shape as an untitled or virtual document that no server backs.
    const phantom = vscode.Uri.parse('lsp-uml-phantom://nowhere/MediaItem.ts');

    const warnings = await captureWarnings(async () => {
      await vscode.commands.executeCommand(COMMAND, phantom);
    });

    console.log(`[degradation] non-file-scheme warnings: ${JSON.stringify(warnings)}`);
    assert.equal(warnings.length, 1);
    const [warning = ''] = warnings;
    assert.ok(warning.startsWith('LSP UML:'), `the warning must name the extension: ${warning}`);
    assert.match(warning, /no types found/i);
    assert.ok(warning.includes('MediaItem.ts'), 'the warning must name what failed');

    assert.equal(previewTabs().length, 0, 'a diagram was rendered for an unreadable resource');
    assert.equal(api.lastDiagram, before, 'an unreadable resource was recorded as a diagram');
  });

  it('keeps both context menus off non-file resources in the first place', () => {
    const extension = vscode.extensions.getExtension(EXTENSION_ID);
    assert.ok(extension);
    const menus = (
      extension.packageJSON.contributes as {
        menus: Record<string, { command?: string; submenu?: string; when?: string }[]>;
      }
    ).menus;

    // Card 26 grouped editor/context and explorer/context under one shared
    // LSP-UML submenu; both parents point at the same submenu section, so the
    // command's own `when` clause lives there rather than on either parent.
    for (const menu of ['editor/context', 'explorer/context']) {
      const submenuItem = menus[menu]?.find((entry) => entry.submenu === 'lsp-uml.menu');
      assert.ok(submenuItem, `the LSP-UML submenu is not on ${menu}`);
    }

    const item = menus['lsp-uml.menu']?.find((entry) => entry.command === COMMAND);
    assert.ok(item, `${COMMAND} is not in the lsp-uml.menu submenu`);
    assert.equal(
      item.when,
      'resourceScheme == file',
      'the lsp-uml.menu submenu offers the command for schemes the harvest cannot read',
    );
  });

  /*
   * features/graceful-degradation.feature:40 — "the error suggests installing or
   * enabling a language extension".
   *
   * v0.1.0 does not do this. The harvest cannot distinguish "no server" from
   * "empty file" (docs/04 spike correction 3), so the note it writes says both
   * are possible and the command's warning says "no types found". Neither names
   * the remedy. Card 12 found the gap; closing it means new text in
   * src/harvest/ or src/app/, which card 12 does not own — so it is recorded as
   * a pending test rather than quietly dropped.
   */
  it('suggests installing or enabling a language extension when no server is active');
});
