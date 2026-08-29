import * as assert from 'node:assert/strict';

import * as vscode from 'vscode';

const EXTENSION_ID = 'jonathanturnock.lsp-uml';

/** The one smoke test: the extension activates and contributes its command. */
describe('lsp-uml activation', () => {
  it('activates and registers the class-diagram command', async () => {
    const extension = vscode.extensions.getExtension(EXTENSION_ID);
    assert.ok(extension, `extension ${EXTENSION_ID} not found in the host`);

    await extension.activate();
    assert.equal(extension.isActive, true);

    const commands = await vscode.commands.getCommands(true);
    assert.ok(
      commands.includes('lsp-uml.generateClassDiagram'),
      'lsp-uml.generateClassDiagram was not registered',
    );
  });
});
