/**
 * Export orchestration — the decisions that used to live inside App.svelte and
 * so could not be tested at all.
 *
 * The refusal messages are asserted by their exported constants *and* through
 * the controller, because a refusal is part of the export contract: the host
 * puts it straight into a notification the user reads.
 */

import { describe, expect, it, vi } from 'vitest';

import type { CanvasExportFormat } from '../../../src/canvasBridge/protocol';
import {
  NO_DIAGRAM_MESSAGE,
  SEQUENCE_UNSUPPORTED_MESSAGE,
  createExportController,
  exportSubject,
} from './exportController';
import type { ExportSubject } from './exportController';
import { EMPTY_GRAPH } from './graphModel';
import { initialState, reduce } from './state';
import type { CanvasState } from './state';
import {
  callGraphMessage,
  modelMessage,
} from '../../../src/canvasBridge/protocol';
import {
  COMPLETENESS_FULL,
  createCallGraph,
  createModel,
  makeEntityId,
  makeParticipantId,
} from '../../../src/ir';

const URI = 'file:///work/src/library.ts';
const AT = { uri: URI, range: { start: { line: 0, character: 0 }, end: { line: 0, character: 5 } } };

function modelState(): CanvasState {
  const model = createModel({
    entities: [
      {
        id: makeEntityId(URI, 'Book'),
        name: 'Book',
        qualifiedName: 'Book',
        kind: 'class',
        members: [],
        location: AT,
        completeness: COMPLETENESS_FULL,
      },
    ],
    meta: { generatedAt: '2026-08-31T00:00:00.000Z' },
  });
  return reduce(initialState([]), modelMessage(model, 1));
}

function sequenceState(): CanvasState {
  const participant = makeParticipantId(URI, 'Lending');
  const graph = createCallGraph({
    root: `${participant}#checkout`,
    participants: [
      { id: participant, name: 'Lending', kind: 'entity', isExternal: false, location: AT },
    ],
    nodes: [
      {
        id: `${participant}#checkout`,
        participantId: participant,
        symbolName: 'checkout',
        location: AT,
        isExternal: false,
      },
    ],
    calls: [],
    meta: { generatedAt: '2026-08-31T00:00:00.000Z', maxDepth: 3, includeExternal: false },
  });
  return reduce(initialState([]), callGraphMessage(graph, 1));
}

describe('exportSubject', () => {
  it('offers the graph, repositioned onto where the nodes actually are', () => {
    const state = modelState();
    const id = state.graph.nodes[0]?.id ?? '';
    const subject = exportSubject(state, { [id]: { x: 400, y: 250 } });

    expect(subject.kind).toBe('graph');
    if (subject.kind !== 'graph') {
      return;
    }
    // Not `state.graph`: svelte-flow mutates node positions in place while the
    // user drags, so an export off the stored graph would be the layout elk
    // produced rather than the one on screen.
    expect(subject.graph.nodes[0]?.position).toEqual({ x: 400, y: 250 });
    expect(subject.theme).toBe(state.theme);
  });

  it('refuses before any diagram has arrived', () => {
    expect(exportSubject(initialState([]), {})).toEqual({
      kind: 'refused',
      message: NO_DIAGRAM_MESSAGE,
    });
  });

  it('refuses a sequence diagram, and says which renderer can do it', () => {
    const subject = exportSubject(sequenceState(), {});
    expect(subject).toEqual({ kind: 'refused', message: SEQUENCE_UNSUPPORTED_MESSAGE });
    // The message has to name the way out; a bare "not supported" leaves the
    // user with no next step.
    expect(SEQUENCE_UNSUPPORTED_MESSAGE).toContain('PlantUML');
  });

  it('leaves a node with no live position where the layout put it', () => {
    const state = modelState();
    const subject = exportSubject(state, {});
    expect(subject.kind).toBe('graph');
    if (subject.kind === 'graph') {
      expect(subject.graph.nodes).toHaveLength(state.graph.nodes.length);
    }
  });
});

describe('createExportController', () => {
  function controller(subject: ExportSubject, rasterize?: typeof fakeRasterize) {
    const exportResult = vi.fn();
    const exportFailed = vi.fn();
    return {
      exportResult,
      exportFailed,
      controller: createExportController({
        sink: { exportResult, exportFailed },
        subject: () => subject,
        title: () => 'UML — library.ts',
        readThemeToken: () => undefined,
        rasterize: rasterize ?? fakeRasterize,
      }),
    };
  }

  const fakeRasterize = async (svg: string, scale: number): Promise<string> =>
    `png:${scale}:${svg.length}`;

  const graphSubject: ExportSubject = { kind: 'graph', graph: EMPTY_GRAPH, theme: 'dark' };

  it('answers an svg request with serialised markup', async () => {
    const { controller: exporter, exportResult, exportFailed } = controller(graphSubject);
    await exporter.handle('req-1', 'svg', 1);

    expect(exportFailed).not.toHaveBeenCalled();
    expect(exportResult).toHaveBeenCalledTimes(1);
    const [requestId, format, data] = exportResult.mock.calls[0] as [string, string, string];
    expect(requestId).toBe('req-1');
    expect(format).toBe('svg');
    expect(data).toContain('<svg');
  });

  it('rasterises a png request from that same svg, at the requested scale', async () => {
    const { controller: exporter, exportResult } = controller(graphSubject);
    await exporter.handle('req-2', 'png', 3);

    const [, format, data] = exportResult.mock.calls[0] as [string, string, string];
    expect(format).toBe('png');
    expect(data.startsWith('png:3:')).toBe(true);
  });

  it('posts exactly one message per request, whatever happens', async () => {
    // The protocol's standing contract: one exportResult or one exportFailed,
    // never both and never neither, or the host sits out its 30-second timeout.
    for (const format of ['svg', 'png'] as CanvasExportFormat[]) {
      const { controller: exporter, exportResult, exportFailed } = controller(graphSubject);
      await exporter.handle('req', format, 2);
      expect(exportResult.mock.calls.length + exportFailed.mock.calls.length).toBe(1);
    }
  });

  it('turns a refusal into exactly one exportFailed', async () => {
    const { controller: exporter, exportResult, exportFailed } = controller({
      kind: 'refused',
      message: NO_DIAGRAM_MESSAGE,
    });
    await exporter.handle('req-3', 'svg', 1);

    expect(exportResult).not.toHaveBeenCalled();
    expect(exportFailed).toHaveBeenCalledWith('req-3', NO_DIAGRAM_MESSAGE);
  });

  it('reports a rasteriser that throws rather than leaving the host waiting', async () => {
    const { controller: exporter, exportFailed } = controller(graphSubject, async () => {
      throw new Error('canvas is tainted');
    });
    await exporter.handle('req-4', 'png', 2);

    expect(exportFailed).toHaveBeenCalledWith('req-4', 'canvas is tainted');
  });

  it('stringifies a non-Error rejection', async () => {
    const { controller: exporter, exportFailed } = controller(graphSubject, async () => {
      // Deliberately not an Error: a rejected promise can carry anything, and
      // the host must still get a readable sentence.
      throw 'nope';
    });
    await exporter.handle('req-5', 'png', 2);

    expect(exportFailed).toHaveBeenCalledWith('req-5', 'nope');
  });

  it('re-reads the subject on every request', async () => {
    // The state moves between requests — a diagram can arrive after a refusal.
    let subject: ExportSubject = { kind: 'refused', message: NO_DIAGRAM_MESSAGE };
    const exportResult = vi.fn();
    const exportFailed = vi.fn();
    const exporter = createExportController({
      sink: { exportResult, exportFailed },
      subject: () => subject,
      title: () => 'title',
      readThemeToken: () => undefined,
      rasterize: fakeRasterize,
    });

    await exporter.handle('a', 'svg', 1);
    expect(exportFailed).toHaveBeenCalledTimes(1);

    subject = graphSubject;
    await exporter.handle('b', 'svg', 1);
    expect(exportResult).toHaveBeenCalledTimes(1);
  });
});
