/**
 * Card 28 end to end: a sequence diagram on the interactive canvas.
 *
 * Real extension host, real tsserver, real `corpus/typescript` — the same shape
 * as src/test/integration/sequenceCommand.test.ts, which proves the *PlantUML*
 * half of the same use case. What is new here is the routing and the expansion:
 * that `lsp-uml.defaultRenderer = canvas` sends `lsp-uml.generateSequenceDiagram`
 * to the canvas, that the panel is given a real `CallGraph`, that the diagram
 * gets a session of its own, and that following a truncated call merges rather
 * than replaces.
 *
 * ## The split, and why it is where it is
 *
 * The extension host can see that a webview tab exists. It cannot see inside
 * it: `webview.html` is a constant shell, the graph arrives over `postMessage`,
 * and the DOM lives in another process this test has no handle on. So this file
 * proves the *wiring* and the *data*, and everything about what the picture
 * looks like is asserted where it can be:
 *
 * | What | Where |
 * | --- | --- |
 * | columns, rows, activations, self-calls, truncation, externals, empty | webview/canvas/src/sequenceLayout.test.ts (vitest) |
 * | routing a `callGraph` message, revisions, replacing a class diagram | webview/canvas/src/state.test.ts (vitest) |
 * | `callGraph` / `expandCall` shapes and guards | src/canvasBridge/protocol.test.ts, webview/canvas/src/bridge.test.ts |
 * | the merge | src/ir/callGraph.test.ts |
 * | the rendered arrows, labels, `＋` affordance, and the two clicks | `npm run test:storybook` — 31 sequence stories in a real Chromium |
 *
 * `expandCall` itself is reached through the `LspUmlTestApi` seam rather than
 * through the webview, exactly as `expandCanvasEntity` is for the class canvas
 * (src/test/integration/canvasRender.test.ts): a webview cannot be driven from
 * an extension-host test, so the use case is called directly and the webview
 * half — that the affordance exists and posts the right message — is the
 * Storybook run's job.
 */

import * as assert from 'node:assert/strict';

import * as vscode from 'vscode';

import type { LspUmlApi, LspUmlTestApi } from '../../extension';

const EXTENSION_ID = 'flying-dice.lsp-uml';
const SEQUENCE_DIAGRAM = 'lsp-uml.generateSequenceDiagram';
const REFRESH = 'lsp-uml.refreshDiagram';
const CANVAS_VIEW_TYPE = 'lsp-uml.canvas';
const PREVIEW_VIEW_TYPE = 'lsp-uml.plantumlPreview';
const DEFAULT_RENDERER = 'lsp-uml.defaultRenderer';

function webviewTabs(viewType: string): vscode.Tab[] {
  return vscode.window.tabGroups.all
    .flatMap((group) => group.tabs)
    .filter(
      (tab) => tab.input instanceof vscode.TabInputWebview && tab.input.viewType.includes(viewType),
    );
}

function workspaceUri(...segments: string[]): vscode.Uri {
  const folder = vscode.workspace.workspaceFolders?.[0];
  assert.ok(folder, 'no workspace folder open — runTests.ts must launch with corpus/typescript');
  return vscode.Uri.joinPath(folder.uri, ...segments);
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

async function setSetting(key: string, value: unknown): Promise<void> {
  await vscode.workspace.getConfiguration().update(key, value, vscode.ConfigurationTarget.Global);
}

describe('canvasseq: sequence diagrams on the interactive canvas', function () {
  this.timeout(300_000);

  let api: LspUmlTestApi;

  before(async () => {
    const extension = vscode.extensions.getExtension<LspUmlApi>(EXTENSION_ID);
    assert.ok(extension, `extension ${EXTENSION_ID} not found in the host`);
    // Everything a host test can observe lives under `__test` — the extension
    // itself has no public API (src/extension.ts).
    api = (await extension.activate()).__test;
    assert.ok(api, 'activate() returned no API — this suite reads lastSequenceCanvas from it');
  });

  after(async () => {
    await setSetting(DEFAULT_RENDERER, undefined);
    await setSetting('lsp-uml.sequence.maxDepth', undefined);
    await vscode.window.tabGroups.close([
      ...webviewTabs(CANVAS_VIEW_TYPE),
      ...webviewTabs(PREVIEW_VIEW_TYPE),
    ]);
  });

  /**
   * Put the cursor on the first occurrence of `needle` and run the command.
   *
   * Searching the live document text rather than hard-coding a line keeps the
   * test honest if the corpus is ever reformatted — and `corpus/` is off-limits
   * to this card, so it must not depend on its exact layout. Same helper as
   * sequenceCommand.test.ts's `runAt`.
   */
  async function runSequenceAt(uri: vscode.Uri, needle: string): Promise<void> {
    const document = await vscode.workspace.openTextDocument(uri);
    const offset = document.getText().indexOf(needle);
    assert.ok(offset >= 0, `"${needle}" not found in ${uri.path}`);
    const position = document.positionAt(offset + needle.length);

    const editor = await vscode.window.showTextDocument(document, vscode.ViewColumn.One);
    editor.selection = new vscode.Selection(position, position);

    await vscode.commands.executeCommand(SEQUENCE_DIAGRAM, uri);
  }

  async function openCheckoutOnCanvas(): Promise<void> {
    await setSetting(DEFAULT_RENDERER, 'canvas');
    await runSequenceAt(workspaceUri('src', 'services', 'lendingService.ts'), 'checkout(member');
    await waitFor(
      () => api.lastSequenceCanvas?.title === 'LendingService.checkout',
      'the sequence call graph to reach the canvas',
    );
  }

  it('canvasseq: defaultRenderer=canvas sends the sequence command to the canvas', async () => {
    // features/render-targets.feature, "Default render target is a user
    // setting" — which now covers sequence diagrams too
    // (decisions/14-canvas-sequence-layout.md).
    await vscode.window.tabGroups.close([
      ...webviewTabs(CANVAS_VIEW_TYPE),
      ...webviewTabs(PREVIEW_VIEW_TYPE),
    ]);

    await openCheckoutOnCanvas();

    await waitFor(() => webviewTabs(CANVAS_VIEW_TYPE).length === 1, 'the canvas tab');
    assert.equal(
      webviewTabs(PREVIEW_VIEW_TYPE).length,
      0,
      'with defaultRenderer=canvas a sequence diagram must not open the PlantUML preview',
    );
    assert.ok(
      webviewTabs(CANVAS_VIEW_TYPE).some(
        (tab) => tab.label === 'Sequence — LendingService.checkout',
      ),
      `the canvas tab is not titled for the sequence diagram: ${webviewTabs(CANVAS_VIEW_TYPE)
        .map((tab) => tab.label)
        .join(', ')}`,
    );
  });

  it('canvasseq: hands the canvas a drawable call graph of the corpus chain', async () => {
    await openCheckoutOnCanvas();

    const opened = api.lastSequenceCanvas;
    assert.ok(opened, 'the command did not record a call graph');
    const { graph } = opened;

    // What the sequence renderer needs from a graph, asserted on the real walk
    // rather than a fixture: a root that is in `nodes` (the layout keys its
    // whole traversal off it), lifelines to draw, and messages to place.
    assert.ok(
      graph.nodes.some((node) => node.id === graph.root),
      'the root callable is not among the graph nodes — the layout would draw nothing',
    );
    assert.equal(graph.participants[0]?.name, 'LendingService');
    assert.ok(graph.calls.length > 0, 'the walk found no messages to draw');

    // The same chain sequenceCommand.test.ts asserts through PlantUML, read
    // here from the IR the canvas is actually given.
    const named = (id: string): string =>
      graph.nodes.find((node) => node.id === id)?.symbolName ?? id;
    const messages = graph.calls.map((call) => named(call.to));
    assert.ok(messages.includes('find'), `find missing from: ${messages.join(', ')}`);

    const lifelines = graph.participants.map((participant) => participant.name);
    assert.ok(lifelines.includes('Catalog'), `Catalog lifeline missing from: ${lifelines.join(', ')}`);

    // Every drawable message must name a callable the graph knows, or the
    // layout drops it and reports a caveat instead of an arrow.
    for (const call of graph.calls) {
      assert.ok(
        graph.nodes.some((node) => node.id === call.from),
        `message from an unknown callable: ${call.from}`,
      );
      assert.ok(
        graph.nodes.some((node) => node.id === call.to),
        `message to an unknown callable: ${call.to}`,
      );
    }
  });

  it('canvasseq: adopts a canvas session, so the diagram is live like a class one', async () => {
    await openCheckoutOnCanvas();

    const session = api.activeSession;
    assert.ok(session, 'opening a sequence diagram on the canvas started no session');
    assert.equal(session.id, 'canvas', 'it must key its session by the canvas target');
    assert.equal(session.kind, 'sequence');
    assert.equal(session.title, 'Sequence — LendingService.checkout');
    assert.equal(session.stale, false);
    // The files the walk actually reached — the participants' declarations and
    // the call sites (src/app/diagramSession.ts, contributingUrisOfGraph).
    assert.ok(
      session.contributingUris.length > 0,
      'a sequence session with no contributing files can never go stale',
    );
  });

  it('canvasseq: a manual refresh re-walks and keeps the panel', async () => {
    await openCheckoutOnCanvas();
    const before = api.activeSession;
    assert.ok(before);

    await vscode.commands.executeCommand(REFRESH);
    await waitFor(
      () => (api.activeSession?.refreshCount ?? 0) > before.refreshCount,
      'the manual refresh to complete',
    );

    const after = api.lastSequenceCanvas;
    assert.ok(after);
    assert.equal(after.title, 'LendingService.checkout');
    assert.equal(webviewTabs(CANVAS_VIEW_TYPE).length, 1, 'a refresh must reuse the open panel');
    assert.equal(api.activeSession?.stale, false, 'a successful refresh must clear staleness');
  });

  it('canvasseq: expanding a truncated call merges deeper messages into the same graph', async () => {
    // features/generate-sequence-diagram.feature, "Expanding depth from within
    // the diagram" — the scenario decision 08 left enabled but unimplemented.
    //
    // Depth 1 guarantees a truncated call to expand: the walk stops after
    // `checkout`'s own messages and marks every one of them.
    await setSetting('lsp-uml.sequence.maxDepth', 1);
    await openCheckoutOnCanvas();

    const before = api.lastSequenceCanvas;
    assert.ok(before);
    const truncated = before.graph.calls.find((call) => call.marker === 'truncated');
    assert.ok(truncated, 'depth 1 produced no truncated call — this test would prove nothing');

    const callee = before.graph.nodes.find((node) => node.id === truncated.to);
    assert.ok(callee?.location, 'a truncated callee with no location cannot be expanded');

    // Raise the limit first, so the expansion has somewhere to go.
    await setSetting('lsp-uml.sequence.maxDepth', 2);
    await api.expandCanvasCall(callee.id, callee.location);

    const after = api.lastSequenceCanvas;
    assert.ok(after);
    assert.equal(after.title, before.title, 'an expansion must not retitle the diagram');
    assert.equal(webviewTabs(CANVAS_VIEW_TYPE).length, 1, 'an expansion must reuse the open panel');

    // A merge, never a replacement. Every lifeline and every callable that was
    // on screen is still on it — which is what "the rest of the diagram is
    // preserved" means — and the columns have not been re-sorted.
    for (const participant of before.graph.participants) {
      assert.ok(
        after.graph.participants.some((candidate) => candidate.id === participant.id),
        `the expansion dropped the lifeline ${participant.name}`,
      );
    }
    assert.deepEqual(
      after.graph.participants.slice(0, before.graph.participants.length).map((p) => p.id),
      before.graph.participants.map((p) => p.id),
      'an expansion must append lifelines, never re-order the ones already drawn',
    );
    for (const node of before.graph.nodes) {
      assert.ok(
        after.graph.nodes.some((candidate) => candidate.id === node.id),
        `the expansion dropped the callable ${node.symbolName}`,
      );
    }
    assert.ok(
      after.graph.calls.length >= before.graph.calls.length,
      'the merged graph has fewer messages than it started with',
    );

    // The call that was followed is no longer marked as unfollowed.
    const followed = after.graph.calls.find(
      (call) => call.to === callee.id && call.from === truncated.from,
    );
    assert.ok(followed, 'the expanded call vanished from the merged graph');
    assert.equal(
      followed.marker,
      undefined,
      'the truncation marker must go once the call has actually been followed',
    );

    // `Call.order` is still dense and ascending, which is what the layout turns
    // into row positions.
    assert.deepEqual(
      after.graph.calls.map((call) => call.order),
      after.graph.calls.map((_call, index) => index),
      'the merged message order is not dense — rows would collide',
    );

    await setSetting('lsp-uml.sequence.maxDepth', undefined);
  });

  it('canvasseq: expanding an unknown location is a no-op, not a crash', async () => {
    await openCheckoutOnCanvas();
    const before = api.lastSequenceCanvas;
    assert.ok(before);

    await api.expandCanvasCall('not-a-call-node-id', {
      uri: workspaceUri('src', 'services', 'lendingService.ts').toString(),
      // Line 0 of the corpus file is an import, not a callable.
      range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
    });

    const after = api.lastSequenceCanvas;
    assert.ok(after);
    assert.equal(
      after.graph.calls.length,
      before.graph.calls.length,
      'a walk that found no callable must leave the diagram exactly as it was',
    );
    assert.equal(webviewTabs(CANVAS_VIEW_TYPE).length, 1);
  });

  it('canvasseq: overlapping expansion requests retain both results', async () => {
    await setSetting('lsp-uml.sequence.maxDepth', 1);
    await openCheckoutOnCanvas();
    const before = api.lastSequenceCanvas?.graph;
    assert.ok(before);

    const targets = ['find', 'addLoan'].map((name) => {
      const node = before.nodes.find((candidate) => candidate.symbolName === name);
      assert.ok(node?.location);
      assert.ok(before.calls.some((call) => call.to === node.id && call.marker === 'truncated'));
      return { id: node.id, location: node.location };
    });
    await Promise.all(targets.map(({ id, location }) => api.expandCanvasCall(id, location)));

    const after = api.lastSequenceCanvas?.graph;
    assert.ok(after);
    for (const { id } of targets) {
      assert.ok(
        after.calls.some((call) => call.to === id && call.marker === undefined),
        `the expansion of ${id} was lost`,
      );
    }
    assert.ok(after.nodes.some((node) => node.symbolName === 'get'));
  });

  it('canvasseq: defaultRenderer=plantuml still opens the preview', async () => {
    // The other half of the setting, asserted last so it leaves the host on the
    // default target for whatever runs next.
    await vscode.window.tabGroups.close([
      ...webviewTabs(CANVAS_VIEW_TYPE),
      ...webviewTabs(PREVIEW_VIEW_TYPE),
    ]);
    await setSetting(DEFAULT_RENDERER, 'plantuml');

    await runSequenceAt(workspaceUri('src', 'services', 'lendingService.ts'), 'checkout(member');
    await waitFor(() => webviewTabs(PREVIEW_VIEW_TYPE).length === 1, 'the preview tab');
    assert.equal(
      webviewTabs(CANVAS_VIEW_TYPE).length,
      0,
      'with defaultRenderer=plantuml a sequence diagram must not open the canvas',
    );
    assert.ok(api.lastSequenceDiagram, 'the PlantUML path recorded no diagram');

    await setSetting(DEFAULT_RENDERER, undefined);
  });
});
