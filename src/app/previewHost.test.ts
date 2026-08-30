/**
 * The preview host's ownership contract, under bare vitest.
 *
 * The point of these is the first one: identity is *recorded*, never inferred
 * from the rendered text. The composition root used to pick between the class-
 * and sequence-diagram commands' records by comparing their PlantUML against
 * `preview.source`, which made two diagrams that render identically
 * indistinguishable and fell back to "whichever ran at some point" when neither
 * matched.
 */

import { describe, expect, it } from 'vitest';

import type { PlantumlPreview } from '../preview';
import { createCallGraph, createModel } from '../ir';
import { createDiagramSessionRegistry } from './diagramSessionRegistry';
import { createPreviewHost } from './previewHost';
import type { PreviewSessionRequest } from './previewHost';

const FILE = 'file:///work/src/media.ts';
const SAME_TEXT = '@startuml\n@enduml';

function fakePreview(): PlantumlPreview & { readonly shown: string[] } {
  const shown: string[] = [];
  let source = '';
  return {
    shown,
    show: (next, title) => {
      source = next;
      shown.push(title);
    },
    update: (next) => {
      source = next;
    },
    setTitle: () => undefined,
    onDidDispose: () => ({ dispose: () => undefined }),
    isOpen: true,
    get source() {
      return source;
    },
    exportImage: () => Promise.resolve(undefined),
    dispose: () => undefined,
  };
}

function sessionRequest(overrides: Partial<PreviewSessionRequest> = {}): PreviewSessionRequest {
  return {
    kind: 'class',
    title: 'UML — media.ts',
    contributingUris: [FILE],
    refreshOnSave: () => false,
    regenerate: () => Promise.resolve({ status: 'cancelled' as const }),
    ...overrides,
  };
}

function harness() {
  const preview = fakePreview();
  const sessions = createDiagramSessionRegistry();
  return { preview, sessions, host: createPreviewHost({ preview, sessions }) };
}

describe('the preview host owns what is on screen', () => {
  it('tells the two diagrams apart when their PlantUML is identical', () => {
    const { host } = harness();

    host.present(
      { kind: 'class', title: 'media.ts', source: SAME_TEXT, model: createModel({}), sourceUri: FILE },
      sessionRequest(),
    );
    expect(host.classDiagram?.title).toBe('media.ts');

    host.present(
      {
        kind: 'sequence',
        title: 'Catalog.find',
        source: SAME_TEXT,
        graph: createCallGraph({ root: 'root', participants: [], nodes: [], calls: [] }),
        sourceUri: FILE,
      },
      sessionRequest({ kind: 'sequence', title: 'Sequence — Catalog.find' }),
    );

    // Identical text, and yet unambiguous: the host was *told* what the panel
    // was handed. String comparison had no way to answer this.
    expect(host.onScreen?.kind).toBe('sequence');
    expect(host.sequenceDiagram?.title).toBe('Catalog.find');
    expect(host.classDiagram).toBeUndefined();
  });

  it('tells a sequence diagram from an activity diagram of the same walk', () => {
    // Two pictures of one `CallGraph` (boards/project-backlog/35). The panel
    // holds one at a time, so "which view am I looking at?" must have exactly
    // one answer — and the source text is no help, since both are PlantUML.
    const { host } = harness();
    const graph = createCallGraph({ root: 'root', participants: [], nodes: [], calls: [] });

    host.present(
      { kind: 'sequence', title: 'Catalog.find', source: SAME_TEXT, graph, sourceUri: FILE },
      sessionRequest({ kind: 'sequence', title: 'Sequence — Catalog.find' }),
    );
    expect(host.sequenceDiagram?.title).toBe('Catalog.find');
    expect(host.activityDiagram).toBeUndefined();

    host.present(
      { kind: 'activity', title: 'Catalog.find', source: SAME_TEXT, graph, sourceUri: FILE },
      sessionRequest({ kind: 'activity', title: 'Activity — Catalog.find' }),
    );
    expect(host.onScreen?.kind).toBe('activity');
    expect(host.activityDiagram?.title).toBe('Catalog.find');
    expect(host.sequenceDiagram).toBeUndefined();
    expect(host.classDiagram).toBeUndefined();
  });

  it('keeps one session on the preview target, replacing the previous one', () => {
    const { host, sessions } = harness();

    host.present(
      { kind: 'class', title: 'media.ts', source: SAME_TEXT, model: createModel({}), sourceUri: FILE },
      sessionRequest(),
    );
    const first = sessions.active;
    expect(first?.id).toBe('preview');

    host.present(
      {
        kind: 'sequence',
        title: 'Catalog.find',
        source: SAME_TEXT,
        graph: createCallGraph({ root: 'root', participants: [], nodes: [], calls: [] }),
        sourceUri: FILE,
      },
      sessionRequest({ kind: 'sequence', title: 'Sequence — Catalog.find' }),
    );

    expect(sessions.all).toHaveLength(1);
    expect(first?.disposed).toBe(true);
  });

  it('renders and titles through the panel on present, and not on record', () => {
    const { host, preview } = harness();

    host.present(
      { kind: 'class', title: 'media.ts', source: '@startuml\nA\n@enduml', model: createModel({}), sourceUri: FILE },
      sessionRequest(),
    );
    expect(preview.shown).toEqual(['UML — media.ts']);
    expect(preview.source).toBe('@startuml\nA\n@enduml');

    host.record({
      kind: 'class',
      title: 'media.ts',
      source: '@startuml\nB\n@enduml',
      model: createModel({}),
      sourceUri: FILE,
    });
    // The session pushes a refresh through its own target; recording must not
    // render a second time.
    expect(preview.shown).toEqual(['UML — media.ts']);
    expect(preview.source).toBe('@startuml\nA\n@enduml');
    expect(host.classDiagram?.source).toBe('@startuml\nB\n@enduml');
  });
});
