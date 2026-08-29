import * as assert from 'node:assert/strict';

import * as vscode from 'vscode';

import { createPlantumlPreview } from '../../preview';
import { emitClassDiagram } from '../../render';
import { COMPLETENESS_FULL, createModel, makeEntityId } from '../../ir';

const EXTENSION_ID = 'jonathanturnock.lsp-uml';
const VIEW_TYPE = 'lsp-uml.plantumlPreview';

/**
 * Real panel, real extension host. What cannot be asserted from here is what
 * happens *inside* the webview (the host has no handle on its DOM), so this
 * covers the two things that are genuinely host-side: the panel lifecycle, and
 * whether the engine assets the CSP points at actually exist after a build.
 */
describe('PlantUML preview panel', () => {
  const disposables: vscode.Disposable[] = [];
  let extensionUri: vscode.Uri;

  before(() => {
    const extension = vscode.extensions.getExtension(EXTENSION_ID);
    assert.ok(extension, `extension ${EXTENSION_ID} not found in the host`);
    extensionUri = extension.extensionUri;
  });

  afterEach(() => {
    for (const disposable of disposables.splice(0)) {
      disposable.dispose();
    }
  });

  function fakeContext(): vscode.ExtensionContext {
    // Only the two members the factory touches; a real ExtensionContext is not
    // obtainable from a test, and stubbing the rest would prove nothing.
    return { extensionUri, subscriptions: disposables } as unknown as vscode.ExtensionContext;
  }

  function sampleSource(): string {
    const uri = 'file:///work/src/library.ts';
    const model = createModel({
      entities: [
        {
          id: makeEntityId(uri, 'Book'),
          name: 'Book',
          qualifiedName: 'Book',
          kind: 'class',
          members: [],
          location: { uri, range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } } },
          completeness: COMPLETENESS_FULL,
        },
      ],
      meta: { generatedAt: '2026-08-30T00:00:00.000Z' },
    });
    return emitClassDiagram(model);
  }

  function previewTabs(): vscode.Tab[] {
    return vscode.window.tabGroups.all
      .flatMap((group) => group.tabs)
      .filter(
        (tab) =>
          tab.input instanceof vscode.TabInputWebview && tab.input.viewType.includes(VIEW_TYPE),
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

  it('ships the engine assets the webview CSP points at', async () => {
    for (const asset of ['plantuml.js', 'viz-global.js']) {
      const uri = vscode.Uri.joinPath(extensionUri, 'out', 'media', 'plantuml', asset);
      const stat = await vscode.workspace.fs.stat(uri);
      assert.equal(stat.type, vscode.FileType.File, `${asset} is not a file`);
      // The real engine is megabytes; a stub or an empty file would not be.
      assert.ok(stat.size > 1_000_000, `${asset} is only ${stat.size} bytes`);
    }
  });

  it('opens one panel beside the editor, reuses it, and closes it on dispose', async () => {
    const preview = createPlantumlPreview(fakeContext());

    preview.show(sampleSource(), 'UML — first');
    await waitFor(() => previewTabs().length === 1, 'the preview tab to open');
    assert.equal(previewTabs()[0]?.label, 'UML — first');

    // A second show retitles and reveals the same panel rather than stacking.
    preview.show(sampleSource(), 'UML — second');
    await waitFor(() => previewTabs()[0]?.label === 'UML — second', 'the tab to be retitled');
    assert.equal(previewTabs().length, 1);

    // update() on a live panel must not throw and must not open anything new.
    preview.update(`${sampleSource()}\n' updated`);
    assert.equal(previewTabs().length, 1);

    preview.dispose();
    await waitFor(() => previewTabs().length === 0, 'the preview tab to close');
  });

  it('ignores update() when no panel is open', () => {
    const preview = createPlantumlPreview(fakeContext());
    preview.update(sampleSource());
    assert.equal(previewTabs().length, 0);
  });
});
