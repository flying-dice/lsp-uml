/**
 * Session bookkeeping, under bare vitest.
 *
 * Everything the live-update feature promises that does *not* need an editor is
 * decided here: which files count as contributors, when a diagram goes stale,
 * what a save does under each combination of setting and pin, that a burst of
 * saves collapses into one harvest, and that two harvests of one session can
 * never overlap. The extension-host suite
 * (src/test/integration/liveupdate.test.ts) proves the same rules against a real
 * language server; this file is where they are pinned down exhaustively.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';

import { COMPLETENESS_FULL, createCallGraph, createModel, makeEntityId } from '../ir';
import type { CallGraph, UmlEntity, UmlModel } from '../ir';
import type {
  DiagramPayload,
  DiagramSession,
  DiagramSessionSpec,
  DiagramTarget,
  RefreshOutcome,
  Scheduler,
  TimerHandle,
} from './diagramSession';
import {
  CANVAS_SESSION_ID,
  PREVIEW_SESSION_ID,
  contributingUrisOfGraph,
  contributingUrisOfModel,
  createDiagramSession,
  createDiagramSessionRegistry,
  scopeContains,
} from './diagramSession';
import { createCanvasTarget } from './canvasTarget';
import { createPreviewTarget } from './previewTarget';

// ---------------------------------------------------------------------------
// Doubles
// ---------------------------------------------------------------------------

/** A target that records what it was told, and can be "closed" like a panel. */
function fakeTarget(): DiagramTarget & {
  readonly payloads: DiagramPayload[];
  readonly titles: string[];
  close(): void;
} {
  const payloads: DiagramPayload[] = [];
  const titles: string[] = [];
  const listeners = new Set<() => void>();
  let open = true;

  return {
    payloads,
    titles,
    update(payload) {
      payloads.push(payload);
    },
    setTitle(title) {
      titles.push(title);
    },
    onDispose(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    get isOpen() {
      return open;
    },
    close() {
      open = false;
      for (const listener of [...listeners]) {
        listener();
      }
    },
  };
}

/** A hand-cranked scheduler: nothing fires until the test says so. */
function fakeScheduler(): Scheduler & { fire(): void; readonly pending: number } {
  const timers = new Map<number, () => void>();
  let next = 1;
  return {
    setTimeout(handler) {
      const handle = next;
      next += 1;
      timers.set(handle, handler);
      return handle;
    },
    clearTimeout(handle: TimerHandle) {
      timers.delete(handle as number);
    },
    get pending() {
      return timers.size;
    },
    fire() {
      for (const [handle, handler] of [...timers]) {
        timers.delete(handle);
        handler();
      }
    },
  };
}

/** Let every pending microtask (and macrotask turn) settle. Real timers only. */
function flush(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

/** Let the oldest still-running fake harvest finish. */
function release(gates: (() => void)[]): void {
  const gate = gates.shift();
  gate?.();
}

const FILE_A = 'file:///work/src/media.ts';
const FILE_B = 'file:///work/src/notifier.ts';
const UNRELATED = 'file:///work/src/unrelated.ts';

function entity(uri: string, name: string): UmlEntity {
  return {
    id: makeEntityId(uri, name),
    name,
    qualifiedName: name,
    kind: 'class',
    members: [
      {
        name: 'title',
        kind: 'field',
        location: { uri, range: { start: { line: 1, character: 2 }, end: { line: 1, character: 7 } } },
      },
    ],
    location: { uri, range: { start: { line: 0, character: 0 }, end: { line: 3, character: 1 } } },
    completeness: COMPLETENESS_FULL,
  };
}

function okOutcome(source = 'plantuml', uris: readonly string[] = [FILE_A]): RefreshOutcome {
  return { status: 'ok', payload: { kind: 'plantuml', source }, contributingUris: uris };
}

interface Harness {
  readonly session: DiagramSession;
  readonly target: ReturnType<typeof fakeTarget>;
  readonly scheduler: ReturnType<typeof fakeScheduler>;
  readonly calls: string[];
  outcome: RefreshOutcome;
  refreshOnSave: boolean;
}

function harness(overrides: Partial<DiagramSessionSpec> = {}): Harness {
  const target = fakeTarget();
  const scheduler = fakeScheduler();
  const calls: string[] = [];
  const state = {
    outcome: okOutcome(),
    refreshOnSave: true,
  };

  const session = createDiagramSession({
    id: PREVIEW_SESSION_ID,
    kind: 'class',
    title: 'UML — media.ts',
    target,
    contributingUris: [FILE_A, FILE_B],
    regenerate: async () => {
      calls.push('regenerate');
      return state.outcome;
    },
    refreshOnSave: () => state.refreshOnSave,
    scheduler,
    ...overrides,
  });

  return {
    session,
    target,
    scheduler,
    calls,
    get outcome() {
      return state.outcome;
    },
    set outcome(value: RefreshOutcome) {
      state.outcome = value;
    },
    get refreshOnSave() {
      return state.refreshOnSave;
    },
    set refreshOnSave(value: boolean) {
      state.refreshOnSave = value;
    },
  };
}

afterEach(() => {
  vi.useRealTimers();
});

// ---------------------------------------------------------------------------

describe('contributing URIs', () => {
  it('collects entity, member and relationship-endpoint files from a model', () => {
    const model: UmlModel = createModel({
      entities: [entity(FILE_A, 'Book')],
      // The supertype lives in a file the harvest never visited — editing it
      // still changes the diagram, so it counts as a contributor.
      relationships: [
        { from: makeEntityId(FILE_A, 'Book'), to: makeEntityId(FILE_B, 'MediaItem'), kind: 'inheritance' },
      ],
    });

    expect([...contributingUrisOfModel(model)].sort()).toEqual([FILE_A, FILE_B].sort());
  });

  it('ignores malformed entity ids rather than inventing a file', () => {
    const model = createModel({
      relationships: [{ from: 'not-an-id', to: makeEntityId(FILE_A, 'Book'), kind: 'association' }],
    });
    expect(contributingUrisOfModel(model)).toEqual([FILE_A]);
  });

  it('collects participants, callables and call sites from a call graph', () => {
    const graph: CallGraph = createCallGraph({
      root: 'root',
      participants: [
        {
          id: `${FILE_A}#Catalog`,
          name: 'Catalog',
          kind: 'entity',
          isExternal: false,
          location: { uri: FILE_A, range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } } },
        },
        // No location, and outside the workspace: contributes nothing.
        { id: 'external:Date', name: 'Date', kind: 'external', isExternal: true },
      ],
      nodes: [
        {
          id: 'root',
          participantId: `${FILE_A}#Catalog`,
          symbolName: 'find',
          isExternal: false,
          location: { uri: FILE_A, range: { start: { line: 2, character: 2 }, end: { line: 2, character: 6 } } },
        },
      ],
      calls: [
        {
          from: 'root',
          to: 'root',
          depth: 1,
          order: 0,
          callSite: { uri: FILE_B, range: { start: { line: 9, character: 4 }, end: { line: 9, character: 8 } } },
        },
      ],
    });

    expect([...contributingUrisOfGraph(graph)].sort()).toEqual([FILE_A, FILE_B].sort());
  });

  it('decides scope membership by prefix, not by substring', () => {
    const folder = { kind: 'folder', uri: 'file:///work/src' } as const;
    expect(scopeContains(folder, 'file:///work/src/a.ts')).toBe(true);
    expect(scopeContains(folder, 'file:///work/srcOther/a.ts')).toBe(false);
    expect(scopeContains({ kind: 'file', uri: FILE_A }, FILE_A)).toBe(true);
    expect(scopeContains({ kind: 'file', uri: FILE_A }, FILE_B)).toBe(false);
    expect(scopeContains({ kind: 'workspace' }, FILE_B)).toBe(true);
    expect(scopeContains(undefined, FILE_B)).toBe(false);
  });
});

describe('what counts as a contributing file', () => {
  it('claims the harvested files, and rejects everything else', () => {
    const { session } = harness();
    expect(session.contributes(FILE_A)).toBe(true);
    expect(session.contributes(FILE_B)).toBe(true);
    expect(session.contributes(UNRELATED)).toBe(false);
  });

  it('claims a new file of the same kind inside a folder scope, but not a README', () => {
    const { session } = harness({
      scope: { kind: 'folder', uri: 'file:///work/src' },
      contributingUris: [FILE_A],
    });
    expect(session.contributes('file:///work/src/brandNew.ts')).toBe(true);
    expect(session.contributes('file:///work/src/README.md')).toBe(false);
    expect(session.contributes('file:///elsewhere/other.ts')).toBe(false);
  });
});

describe('staleness', () => {
  it('marks stale when a contributing document becomes dirty, and retitles', () => {
    const { session, target } = harness();
    expect(session.displayTitle).toBe('UML — media.ts');

    session.markDirty(FILE_A);

    expect(session.stale).toBe(true);
    expect(session.status).toBe('stale');
    expect(session.displayTitle).toBe('UML — media.ts (stale)');
    expect(target.titles.at(-1)).toBe('UML — media.ts (stale)');
  });

  it('ignores edits to files that did not contribute', () => {
    const { session, target } = harness();
    session.markDirty(UNRELATED);
    session.notifySaved(UNRELATED);
    expect(session.stale).toBe(false);
    expect(target.titles).toEqual([]);
  });

  it('marks stale instead of refreshing when refreshOnSave is off', () => {
    const h = harness();
    h.refreshOnSave = false;

    h.session.notifySaved(FILE_A);

    expect(h.scheduler.pending).toBe(0);
    expect(h.calls).toEqual([]);
    expect(h.session.stale).toBe(true);
  });

  it('clears staleness and the title suffix on a successful refresh', async () => {
    const h = harness();
    h.session.markDirty(FILE_A);

    await h.session.refresh('manual');

    expect(h.calls).toEqual(['regenerate']);
    expect(h.session.stale).toBe(false);
    expect(h.session.displayTitle).toBe('UML — media.ts');
    expect(h.target.payloads).toEqual([{ kind: 'plantuml', source: 'plantuml' }]);
  });

  it('replaces the contributing set from each successful refresh', async () => {
    const h = harness();
    h.outcome = okOutcome('next', [FILE_B]);

    await h.session.refresh('manual');

    expect(h.session.contributingUris).toEqual([FILE_B]);
    // The file that used to contribute no longer does — a rename changes an
    // entity id, so refreshes rebuild the set wholesale (docs/07-ir-reference.md).
    expect(h.session.contributes(FILE_A)).toBe(false);
  });
});

describe('refresh on save', () => {
  it('debounces a burst of saves into a single harvest', async () => {
    vi.useFakeTimers();
    const h = harness({ scheduler: undefined, debounceMs: 500 });

    h.session.notifySaved(FILE_A);
    h.session.notifySaved(FILE_A);
    h.session.notifySaved(FILE_B);

    await vi.advanceTimersByTimeAsync(499);
    expect(h.calls).toEqual([]);

    await vi.advanceTimersByTimeAsync(1);
    expect(h.calls).toEqual(['regenerate']);
  });

  it('never runs two harvests of one session at a time, and coalesces what arrives mid-flight', async () => {
    let inFlight = 0;
    let peak = 0;
    let started = 0;
    /** One resolver per started harvest — the test decides when each finishes. */
    const gates: (() => void)[] = [];

    const target = fakeTarget();
    const scheduler = fakeScheduler();
    const session = createDiagramSession({
      id: PREVIEW_SESSION_ID,
      kind: 'class',
      title: 'UML — media.ts',
      target,
      contributingUris: [FILE_A],
      refreshOnSave: () => true,
      scheduler,
      regenerate: async () => {
        started += 1;
        inFlight += 1;
        peak = Math.max(peak, inFlight);
        await new Promise<void>((resolve) => {
          gates.push(resolve);
        });
        inFlight -= 1;
        return okOutcome();
      },
    });

    const first = session.refresh('manual');
    await flush();
    expect(started).toBe(1);

    // Three more requests arrive while the first harvest is still running.
    void session.refresh('manual');
    session.notifySaved(FILE_A);
    scheduler.fire();
    await flush();
    expect(started).toBe(1);

    release(gates);
    await flush();
    // Exactly one follow-up, not one per request.
    expect(started).toBe(2);

    release(gates);
    await first;

    expect(peak).toBe(1);
    expect(inFlight).toBe(0);
  });
});

describe('pinning', () => {
  it('stops saves from refreshing, and shows a pinned indicator instead of a stale one', async () => {
    const h = harness();
    await h.session.setPinned(true);

    h.session.notifySaved(FILE_A);
    h.scheduler.fire();

    expect(h.calls).toEqual([]);
    expect(h.session.stale).toBe(true);
    // features/live-update.feature: "the stale indicator is replaced by a
    // pinned indicator".
    expect(h.session.displayTitle).toBe('UML — media.ts (pinned)');
  });

  it('drops a pending debounced refresh when pinned mid-flight', async () => {
    const h = harness();
    h.session.notifySaved(FILE_A);
    expect(h.scheduler.pending).toBe(1);

    await h.session.setPinned(true);

    expect(h.scheduler.pending).toBe(0);
    h.scheduler.fire();
    expect(h.calls).toEqual([]);
  });

  it('refreshes exactly once when unpinned while stale', async () => {
    const h = harness();
    await h.session.setPinned(true);
    h.session.notifySaved(FILE_A);
    h.session.notifySaved(FILE_B);

    await h.session.togglePin();

    expect(h.calls).toEqual(['regenerate']);
    expect(h.session.pinned).toBe(false);
    expect(h.session.stale).toBe(false);
    expect(h.session.displayTitle).toBe('UML — media.ts');
  });

  it('does not refresh when unpinned while clean', async () => {
    const h = harness();
    await h.session.setPinned(true);
    await h.session.setPinned(false);
    expect(h.calls).toEqual([]);
  });

  it('a manual refresh still works on a pinned diagram', async () => {
    const h = harness();
    await h.session.setPinned(true);
    h.session.notifySaved(FILE_A);

    await h.session.refresh('manual');

    expect(h.calls).toEqual(['regenerate']);
    expect(h.session.stale).toBe(false);
    expect(h.session.pinned).toBe(true);
  });
});

describe('empty and failed refreshes', () => {
  it('keeps the last good diagram when a refresh harvests nothing, and warns', async () => {
    const h = harness();
    await h.session.refresh('manual');
    expect(h.target.payloads.length).toBe(1);

    h.outcome = { status: 'empty', detail: 'no types found in media.ts' };
    await h.session.refresh('manual');

    // Nothing new was pushed: the previous diagram is still on screen.
    expect(h.target.payloads.length).toBe(1);
    expect(h.session.warning).toBe('no types found in media.ts');
    // The picture no longer matches the code and we could not fix it.
    expect(h.session.stale).toBe(true);
    expect(h.session.displayTitle).toBe('UML — media.ts (stale)');
  });

  it('reports a failed refresh the same way, and clears the warning on the next good one', async () => {
    const h = harness();
    h.outcome = { status: 'failed', detail: 'could not re-harvest media.ts' };
    await h.session.refresh('manual');
    expect(h.session.warning).toBe('could not re-harvest media.ts');

    h.outcome = okOutcome('recovered');
    await h.session.refresh('manual');

    expect(h.session.warning).toBeUndefined();
    expect(h.session.stale).toBe(false);
    expect(h.target.payloads.at(-1)).toEqual({ kind: 'plantuml', source: 'recovered' });
  });

  it('leaves state untouched when a refresh is cancelled', async () => {
    const h = harness();
    h.session.markDirty(FILE_A);
    h.outcome = { status: 'cancelled' };

    await h.session.refresh('manual');

    expect(h.session.stale).toBe(true);
    expect(h.session.warning).toBeUndefined();
    expect(h.target.payloads).toEqual([]);
  });
});

describe('lifecycle', () => {
  it('ends itself when the panel closes, and stops reacting', () => {
    const h = harness();
    h.target.close();

    expect(h.session.disposed).toBe(true);

    h.session.notifySaved(FILE_A);
    h.scheduler.fire();
    expect(h.calls).toEqual([]);
  });

  it('cancels an in-flight harvest on dispose and never touches a dead panel', async () => {
    const target = fakeTarget();
    let seen: { isCancellationRequested: boolean } | undefined;
    let release: (() => void) | undefined;

    const session = createDiagramSession({
      id: PREVIEW_SESSION_ID,
      kind: 'class',
      title: 'UML — media.ts',
      target,
      contributingUris: [FILE_A],
      refreshOnSave: () => true,
      regenerate: async (request) => {
        seen = request.cancellation;
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        return okOutcome();
      },
    });

    const running = session.refresh('manual');
    await flush();
    expect(seen?.isCancellationRequested).toBe(false);

    target.close();
    expect(seen?.isCancellationRequested).toBe(true);

    release?.();
    await running;

    // The result of a harvest that finished after the panel closed is dropped.
    expect(target.payloads).toEqual([]);
  });

  it('refuses to start a refresh once the target is closed', async () => {
    const h = harness();
    h.target.close();
    await h.session.refresh('manual');
    expect(h.calls).toEqual([]);
  });
});

describe('the registry', () => {
  it('replaces a session on the same target and fans saves out to the live one', () => {
    const registry = createDiagramSessionRegistry();
    const first = harness();
    const second = harness();

    registry.adopt(first.session);
    registry.adopt(second.session);

    expect(first.session.disposed).toBe(true);
    expect(registry.active).toBe(second.session);
    // Disposing the old session must not close the panel it was showing on.
    expect(first.target.isOpen).toBe(true);

    registry.markDirty(FILE_A);
    expect(second.session.stale).toBe(true);
    expect(first.session.stale).toBe(false);
  });

  it('forgets a session whose panel was closed', () => {
    const registry = createDiagramSessionRegistry();
    const h = harness();
    const seen: (string | undefined)[] = [];
    registry.onDidChange((session) => seen.push(session?.id));

    registry.adopt(h.session);
    h.target.close();

    expect(registry.active).toBeUndefined();
    expect(seen.at(-1)).toBeUndefined();
  });

  it('snapshots the state the extension API exposes', async () => {
    const h = harness();
    h.session.markDirty(FILE_A);
    await h.session.refresh('manual');

    expect(h.session.snapshot()).toEqual({
      id: PREVIEW_SESSION_ID,
      kind: 'class',
      title: 'UML — media.ts',
      displayTitle: 'UML — media.ts',
      status: 'fresh',
      pinned: false,
      stale: false,
      warning: undefined,
      contributingUris: [FILE_A],
      refreshCount: 1,
    });
  });
});

describe('the preview target adapter', () => {
  it('forwards plantuml payloads and titles, and ignores model payloads', () => {
    const updates: string[] = [];
    const titles: string[] = [];
    let closed: (() => void) | undefined;
    let open = true;

    const target = createPreviewTarget({
      show: () => undefined,
      update: (source: string) => updates.push(source),
      setTitle: (title: string) => titles.push(title),
      onDidDispose: (listener: () => void) => {
        closed = listener;
        return { dispose: () => (closed = undefined) };
      },
      get isOpen() {
        return open;
      },
      source: '',
      exportImage: () => Promise.resolve(undefined),
      dispose: () => undefined,
    });

    target.update({ kind: 'plantuml', source: '@startuml\n@enduml\n' });
    // A canvas payload means nothing to the PlantUML preview; it must not throw.
    target.update({ kind: 'model', model: createModel() });
    target.setTitle('UML — media.ts (stale)');

    expect(updates).toEqual(['@startuml\n@enduml\n']);
    expect(titles).toEqual(['UML — media.ts (stale)']);
    expect(target.isOpen).toBe(true);

    let notified = false;
    const off = target.onDispose(() => {
      notified = true;
    });
    closed?.();
    expect(notified).toBe(true);

    off();
    open = false;
    expect(target.isOpen).toBe(false);
  });
});

/**
 * The canvas target adapter (boards/project-backlog/23) — the mirror image of
 * the preview's, and the reason a session never had to learn what a canvas is.
 */
describe('the canvas target adapter', () => {
  it('forwards model and callgraph payloads and titles, and ignores plantuml payloads', () => {
    const updates: UmlModel[] = [];
    const graphs: CallGraph[] = [];
    const titles: string[] = [];
    let closed: (() => void) | undefined;
    let open = true;

    const target = createCanvasTarget({
      show: () => undefined,
      update: (model: UmlModel) => updates.push(model),
      showCallGraph: () => undefined,
      updateCallGraph: (graph: CallGraph) => graphs.push(graph),
      setTitle: (title: string) => titles.push(title),
      onDidDispose: (listener: () => void) => {
        closed = listener;
        return { dispose: () => (closed = undefined) };
      },
      get isOpen() {
        return open;
      },
      exportImage: () => Promise.resolve(undefined),
      dispose: () => undefined,
    });

    const model = createModel({ entities: [entity(FILE_A, 'Book')] });
    const graph = createCallGraph({ root: 'r', meta: { generatedAt: '2026-08-30T00:00:00.000Z' } });
    target.update({ kind: 'model', model });
    // A sequence diagram on the same panel (card 28) — a second payload kind
    // the canvas understands, and the preview does not.
    target.update({ kind: 'callgraph', graph });
    // PlantUML text means nothing to the canvas; it must not throw.
    target.update({ kind: 'plantuml', source: '@startuml\n@enduml\n' });
    target.setTitle('Canvas — media.ts (stale)');

    expect(updates).toEqual([model]);
    expect(graphs).toEqual([graph]);
    expect(titles).toEqual(['Canvas — media.ts (stale)']);
    expect(target.isOpen).toBe(true);

    let notified = false;
    const off = target.onDispose(() => {
      notified = true;
    });
    closed?.();
    expect(notified).toBe(true);

    off();
    open = false;
    expect(target.isOpen).toBe(false);
  });

  it('drives a session that pushes whole models — the canvas keeps its own layout', async () => {
    const target = fakeTarget();
    const model = createModel({ entities: [entity(FILE_A, 'Book')] });
    const session = createDiagramSession({
      id: CANVAS_SESSION_ID,
      kind: 'class',
      title: 'Canvas — media.ts',
      target,
      contributingUris: [FILE_A],
      regenerate: () =>
        Promise.resolve({ status: 'ok', payload: { kind: 'model', model }, contributingUris: [FILE_A] }),
      refreshOnSave: () => true,
    });

    await session.refresh('manual');

    // A whole model at a new revision, never a delta: the host does not know
    // where the nodes are, so it cannot diff a layout it has never seen.
    expect(target.payloads).toEqual([{ kind: 'model', model }]);
    expect(session.id).toBe(CANVAS_SESSION_ID);
  });

  it('lives alongside a preview session rather than replacing it', () => {
    const registry = createDiagramSessionRegistry();
    const previewSession = harness().session;
    const canvasSession = harness({ id: CANVAS_SESSION_ID, title: 'Canvas — media.ts' }).session;

    registry.adopt(previewSession);
    registry.adopt(canvasSession);

    // Two panels, two ids, two live sessions — and one save event reaching both.
    expect(registry.all.map((session) => session.id).sort()).toEqual(
      [CANVAS_SESSION_ID, PREVIEW_SESSION_ID].sort(),
    );
    expect(previewSession.disposed).toBe(false);
    expect(canvasSession.disposed).toBe(false);
  });
});
