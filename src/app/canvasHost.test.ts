/**
 * The canvas host's ownership contract, under bare vitest.
 *
 * These cases exist because card 31 found a *behavioural* bug, not a tidiness
 * problem: two use cases each believing they owned the one canvas panel, with
 * the loser of the last `adopt` still claiming its diagram was on screen. The
 * first three tests below fail against the old arrangement.
 */

import { describe, expect, it } from 'vitest';

import type { CanvasPanel } from '../canvas';
import { COMPLETENESS_FULL, createCallGraph, createModel, makeEntityId } from '../ir';
import type { CallGraph, UmlModel } from '../ir';
import { createCanvasHost } from './canvasHost';
import type { CanvasSessionRequest } from './canvasHost';
import { createDiagramSessionRegistry } from './diagramSessionRegistry';

const FILE = 'file:///work/src/media.ts';

function model(name = 'Book'): UmlModel {
  return createModel({
    entities: [
      {
        id: makeEntityId(FILE, name),
        name,
        qualifiedName: name,
        kind: 'class',
        members: [],
        location: {
          uri: FILE,
          range: { start: { line: 0, character: 0 }, end: { line: 3, character: 1 } },
        },
        completeness: COMPLETENESS_FULL,
      },
    ],
  });
}

function graph(): CallGraph {
  return createCallGraph({
    root: 'root',
    participants: [{ id: `${FILE}#Catalog`, name: 'Catalog', kind: 'entity', isExternal: false }],
    nodes: [
      { id: 'root', participantId: `${FILE}#Catalog`, symbolName: 'find', isExternal: false },
    ],
    calls: [],
  });
}

/** A panel that records the verbs it was given, and can be "closed". */
function fakePanel(): CanvasPanel & {
  readonly shown: string[];
  readonly models: UmlModel[];
  readonly graphs: CallGraph[];
} {
  const shown: string[] = [];
  const models: UmlModel[] = [];
  const graphs: CallGraph[] = [];
  return {
    shown,
    models,
    graphs,
    setHandlers: () => undefined,
    show: (_model, title) => {
      shown.push(`model:${title}`);
    },
    update: (next) => {
      models.push(next);
    },
    showCallGraph: (_graph, title) => {
      shown.push(`callgraph:${title}`);
    },
    updateCallGraph: (next) => {
      graphs.push(next);
    },
    setTitle: () => undefined,
    onDidDispose: () => ({ dispose: () => undefined }),
    isOpen: true,
    exportImage: () => Promise.resolve(undefined),
    dispose: () => undefined,
  };
}

function sessionRequest(overrides: Partial<CanvasSessionRequest> = {}): CanvasSessionRequest {
  return {
    kind: 'class',
    title: 'Canvas — media.ts',
    contributingUris: [FILE],
    refreshOnSave: () => false,
    regenerate: () => Promise.resolve({ status: 'cancelled' as const }),
    ...overrides,
  };
}

function harness() {
  const panel = fakePanel();
  const sessions = createDiagramSessionRegistry();
  return { panel, sessions, host: createCanvasHost({ canvas: panel, sessions }) };
}

describe('the canvas host owns what is on screen', () => {
  it('answers with exactly one diagram, whichever was presented last', () => {
    const { host } = harness();

    host.present({ kind: 'class', title: 'media.ts', model: model(), sourceUri: FILE }, sessionRequest());
    expect(host.model?.title).toBe('media.ts');
    expect(host.callGraph).toBeUndefined();

    host.present(
      { kind: 'sequence', title: 'Catalog.find', graph: graph(), sourceUri: FILE },
      sessionRequest({ kind: 'sequence', title: 'Sequence — Catalog.find' }),
    );

    // The bug this file exists for: before card 31 the class-diagram command
    // still held a `lastCanvas` here, and everything downstream believed it.
    expect(host.model).toBeUndefined();
    expect(host.callGraph?.title).toBe('Catalog.find');
    expect(host.onScreen?.kind).toBe('sequence');
  });

  it('draws with the verb the content calls for, titled by the session', () => {
    const { host, panel } = harness();

    host.present({ kind: 'class', title: 'media.ts', model: model(), sourceUri: FILE }, sessionRequest());
    host.present(
      { kind: 'sequence', title: 'Catalog.find', graph: graph(), sourceUri: FILE },
      sessionRequest({ kind: 'sequence', title: 'Sequence — Catalog.find' }),
    );

    expect(panel.shown).toEqual(['model:Canvas — media.ts', 'callgraph:Sequence — Catalog.find']);
  });

  it('keeps one session on the canvas target, replacing the previous one', () => {
    const { host, sessions } = harness();

    host.present({ kind: 'class', title: 'media.ts', model: model(), sourceUri: FILE }, sessionRequest());
    const first = sessions.active;
    expect(first?.id).toBe('canvas');

    host.present(
      { kind: 'sequence', title: 'Catalog.find', graph: graph(), sourceUri: FILE },
      sessionRequest({ kind: 'sequence', title: 'Sequence — Catalog.find' }),
    );

    expect(sessions.all).toHaveLength(1);
    expect(first?.disposed).toBe(true);
    expect(sessions.active?.kind).toBe('sequence');
  });
});

describe('the canvas host owns the expansion memory', () => {
  it('scopes it to the diagram on screen, and drops it on a new one', () => {
    const { host } = harness();
    host.present({ kind: 'class', title: 'media.ts', model: model(), sourceUri: FILE }, sessionRequest());

    host.memory.rememberUri('file:///work/src/notifier.ts');
    expect(host.memory.expandedUris).toEqual(['file:///work/src/notifier.ts']);
    // A sequence expansion means nothing to a class diagram, and is refused.
    host.memory.rememberCall({
      callNodeId: 'x',
      location: {
        uri: FILE,
        range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } },
      },
    });
    expect(host.memory.expansions).toEqual([]);

    host.present(
      { kind: 'sequence', title: 'Catalog.find', graph: graph(), sourceUri: FILE },
      sessionRequest({ kind: 'sequence', title: 'Sequence — Catalog.find' }),
    );

    // The previous diagram's exploration cannot be replayed into its successor:
    // it has nowhere left to live.
    expect(host.memory.expandedUris).toEqual([]);
  });

  it('replays nothing after a fresh run of the same kind', () => {
    const { host } = harness();
    host.present({ kind: 'class', title: 'media.ts', model: model(), sourceUri: FILE }, sessionRequest());
    host.memory.rememberUri('file:///work/src/notifier.ts');

    host.present({ kind: 'class', title: 'media.ts', model: model(), sourceUri: FILE }, sessionRequest());
    expect(host.memory.expandedUris).toEqual([]);
  });
});

describe('update versus record', () => {
  it('update pushes to the panel and re-records; record only re-records', () => {
    const { host, panel } = harness();
    host.present({ kind: 'class', title: 'media.ts', model: model(), sourceUri: FILE }, sessionRequest());

    const expanded = model('Magazine');
    host.update({ kind: 'class', title: 'media.ts', model: expanded, sourceUri: FILE });
    expect(panel.models).toEqual([expanded]);
    expect(host.model?.model).toBe(expanded);

    const refreshed = model('Journal');
    host.record({ kind: 'class', title: 'media.ts', model: refreshed, sourceUri: FILE });
    // Still one push: a session pushes its own payload through the target, and
    // a second push here would send the webview two revisions of one diagram.
    expect(panel.models).toEqual([expanded]);
    expect(host.model?.model).toBe(refreshed);
  });

  it('never opens a panel for an update nobody presented', () => {
    const { host, panel } = harness();
    host.update({ kind: 'class', title: 'media.ts', model: model(), sourceUri: FILE });
    expect(panel.shown).toEqual([]);
    expect(panel.models).toEqual([]);
    expect(host.onScreen).toBeUndefined();
  });
});
