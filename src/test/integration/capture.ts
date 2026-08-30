/**
 * The screenshot capture harness: real harvests, dumped as JSON.
 *
 * `npm run capture` launches the same `@vscode/test-electron` host the
 * integration suite uses, but opens **this repository** as the workspace and
 * points the harvest at lsp-uml's own `src/` tree. What comes out is whatever a
 * live tsserver actually answered — the same `UmlModel` and `CallGraph` the
 * commands build — written to `LSP_UML_CAPTURE_DIR` as JSON.
 *
 * `scripts/shoot.mjs` then renders those dumps through the real emitters and the
 * real webview bundles. The split matters: the model has to come from a running
 * language server (only the extension host has one), and the picture has to come
 * from a browser (the host cannot screenshot a webview). Neither half is allowed
 * to invent data for the other.
 *
 * Why it exists at all: every screenshot in `images/` is a claim about what this
 * extension produces. Hand-built fixtures make claims the product does not
 * honour — visibility glyphs no provider reports, `<<external>>` stubs the
 * hierarchy pass cannot emit, association edges phase 3 has not built. A capture
 * path that starts at a real server is the only way the listing page can be
 * checked rather than trusted (boards/project-backlog/32).
 *
 * It asserts almost nothing on purpose. It is a *dump*, in the spirit of
 * `matrix.test.ts`'s `LSP_UML_MATRIX_DUMP` — the assertions about harvest
 * behaviour live in `harvest.test.ts`, against the frozen corpus.
 */

import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';

import * as vscode from 'vscode';

import type { CallGraph, UmlModel } from '../../ir';
import { buildScene3dModel } from '../../ir';
import { VscodeCallGraphSource, VscodeSymbolSource, VscodeUseCaseSource } from '../../harvest';
import { sampleCallFlows } from '../../app/callFlowPass';

const OUT_DIR = process.env.LSP_UML_CAPTURE_DIR ?? '';

/** `corpus` aims at the frozen fixture domain; anything else at this repository. */
const CORPUS = process.env.LSP_UML_CAPTURE === 'corpus';

function workspaceUri(...segments: string[]): vscode.Uri {
  const folder = vscode.workspace.workspaceFolders?.[0];
  assert.ok(folder, 'no workspace folder open — runTests.ts must launch with the repo root');
  return segments.length === 0 ? folder.uri : vscode.Uri.joinPath(folder.uri, ...segments);
}

function write(name: string, payload: unknown): void {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(path.join(OUT_DIR, name), `${JSON.stringify(payload, undefined, 1)}\n`, 'utf8');
  console.log(`[capture] wrote ${name}`);
}

function describeModel(label: string, model: UmlModel): void {
  const kinds = model.relationships.map((r) => r.kind);
  console.log(
    `[capture] ${label}: ${model.entities.length} entities, ${model.relationships.length} relationships` +
      ` [${[...new Set(kinds)].join(', ')}]`,
  );
}

/**
 * Position the cursor inside a named declaration, the way a user would.
 *
 * The needle is matched against the document text rather than against document
 * symbols so the capture cannot be biased by the very provider it is measuring.
 */
async function cursorAt(uri: vscode.Uri, needle: string): Promise<vscode.Position> {
  const document = await vscode.workspace.openTextDocument(uri);
  const at = document.getText().indexOf(needle);
  assert.ok(at >= 0, `${needle} not found in ${uri.path}`);
  return document.positionAt(at + needle.length);
}

describe('capture: harvesting lsp-uml with lsp-uml', function () {
  this.timeout(900_000);

  before(function () {
    if (OUT_DIR === '') {
      this.skip();
    }
  });

  it('dumps folder harvests of the extension’s own source', async function () {
    if (CORPUS) {
      this.skip();
    }
    const source = new VscodeSymbolSource();
    // Whole-tree first, then progressively narrower scopes. The narrow ones are
    // here because a picture has to be *readable*: `src` is 184 types and a
    // listing page renders it as grey confetti, so the gallery needs real
    // harvests at the size a person actually works at (boards/project-backlog/32).
    for (const folder of [
      'src',
      'src/harvest',
      'src/harvest/passes',
      'src/ir',
      'src/app',
      'src/render',
      'src/render/plantuml',
      'src/canvas',
      'src/canvasBridge',
      'src/preview',
      'src/three',
      'src/webviewRpc',
    ]) {
      const model = await source.harvestScope({
        kind: 'folder',
        uri: workspaceUri(...folder.split('/')).toString(),
      });
      describeModel(folder, model);
      write(`model-${folder.replace(/\//gu, '-')}.json`, model);
    }
  });

  it('dumps folder harvests of the frozen corpus domain', async function () {
    if (!CORPUS) {
      this.skip();
    }
    const source = new VscodeSymbolSource();
    for (const folder of ['src', 'src/domain', 'src/services']) {
      const model = await source.harvestScope({
        kind: 'folder',
        uri: workspaceUri(...folder.split('/')).toString(),
      });
      describeModel(`corpus/${folder}`, model);
      write(`corpus-${folder.replace(/\//gu, '-')}.json`, model);
    }
    // File scopes as well as folder ones, because PlantUML lays a class diagram
    // out in rows and cannot be told to wrap: the seven-type domain folder
    // renders 2425px wide and a README shows that at about a third scale. A
    // single file is the smallest real scope a user can pick from the context
    // menu, and `domain/media.ts` is the one that still carries hierarchy edges
    // (boards/project-backlog/32).
    for (const file of ['src/domain/media.ts', 'src/domain/loan.ts']) {
      const model = await source.harvestScope({
        kind: 'file',
        uri: workspaceUri(...file.split('/')).toString(),
      });
      describeModel(`corpus/${file}`, model);
      write(`corpus-${file.replace(/[/.]/gu, '-')}.json`, model);
    }
  });

  it('dumps a 3D scene built by the same two passes the command runs', async () => {
    const source = new VscodeSymbolSource();
    const calls = new VscodeCallGraphSource();
    const folder = CORPUS ? 'src' : 'src/app';
    const model = await source.harvestScope({
      kind: 'folder',
      uri: workspaceUri(...folder.split('/')).toString(),
    });
    const token = new vscode.CancellationTokenSource().token;
    const log = vscode.window.createOutputChannel('LSP UML capture');
    const flows = await sampleCallFlows({ calls, log }, model, token, () => undefined);
    log.dispose();
    const scene = buildScene3dModel(model, { callGraphs: flows.graphs, callBudget: flows.budget });
    console.log(
      `[capture] scene ${folder}: ${scene.spheres.length} spheres, ${scene.links.length} links,` +
        ` ${scene.flows.length} flows, notes ${JSON.stringify(scene.meta.notes ?? [])}`,
    );
    write(`${CORPUS ? 'corpus-' : ''}scene.json`, scene);
  });

  /**
   * The derived use-case view (boards/project-backlog/34).
   *
   * `src/domain` and not `src`: the boundary has to have an *outside* for the
   * picture to say anything, and in this corpus the arrow points
   * `services → domain`. Aimed at `src` the whole tree is inside the boundary
   * and the honest answer is an empty rectangle — a true diagram, and a useless
   * gallery figure.
   */
  it('dumps a use-case view of a corpus folder that has callers', async function () {
    if (!CORPUS) {
      this.skip();
    }
    const useCases = new VscodeUseCaseSource();
    for (const folder of ['src/domain', 'src/services']) {
      const outcome = await useCases.harvestUseCases({
        kind: 'folder',
        uri: workspaceUri(...folder.split('/')).toString(),
      });
      const model = outcome.model;
      console.log(
        `[capture] use cases ${folder}: ${outcome.status} — ${model.useCases.length} use cases,` +
          ` ${model.actors.length} actors, ${model.links.length} links,` +
          ` scanned ${model.meta.caps.callablesQueried}/${model.meta.caps.callablesFound}`,
      );
      write(`corpus-usecases-${folder.replace(/\//gu, '-')}.json`, model);
    }
  });

  it('dumps a call graph walked with the shipped defaults', async () => {
    const calls = new VscodeCallGraphSource();
    interface CaptureTarget {
      readonly name: string;
      readonly file: readonly string[];
      /** Text to put the cursor after, when the bare name first appears in prose. */
      readonly needle?: string;
    }
    const targets: readonly CaptureTarget[] = CORPUS
      ? [{ name: 'checkout', file: ['src', 'services', 'lendingService.ts'] }]
      : [
          { name: 'emitClassDiagram', file: ['src', 'render', 'plantuml', 'emit.ts'] },
          { name: 'harvestScope', file: ['src', 'harvest', 'vscodeSymbolSource.ts'] },
          { name: 'emitSequenceDiagram', file: ['src', 'render', 'plantuml', 'emitSequence.ts'] },
          {
            name: 'buildScene3dModel',
            file: ['src', 'ir', 'scene3d.ts'],
            // The name's first appearance in the file is inside a doc comment,
            // where there is no enclosing callable to resolve.
            needle: 'export function buildScene3dModel',
          },
          { name: 'sampleCallFlows', file: ['src', 'app', 'callFlowPass.ts'] },
          { name: 'applySignatures', file: ['src', 'harvest', 'signaturePlan.ts'] },
          {
            name: 'harvestCallGraph',
            file: ['src', 'harvest', 'vscodeCallGraphSource.ts'],
            needle: 'async harvestCallGraph',
          },
        ];

    for (const target of targets) {
      const uri = workspaceUri(...target.file);
      const position = await cursorAt(uri, target.needle ?? target.name);
      // No options: exactly the defaults the settings table documents —
      // maxDepth 3, includeExternal false.
      const outcome = await calls.harvestCallGraph(uri.toString(), {
        line: position.line,
        character: position.character,
      });
      if (outcome.status !== 'ok') {
        console.log(`[capture] ${target.name}: ${outcome.status}`);
        continue;
      }
      const graph: CallGraph = outcome.graph;
      console.log(
        `[capture] ${target.name}: ${graph.participants.length} participants, ${graph.calls.length} calls,` +
          ` notes ${JSON.stringify(graph.meta.notes ?? [])}`,
      );
      write(`${CORPUS ? 'corpus-calls' : 'calls'}-${target.name}.json`, {
        callable: outcome.callable,
        graph,
      });
    }
  });
});
