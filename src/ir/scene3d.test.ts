/**
 * The 3D scene builder (boards/project-backlog/30,
 * decisions/16-3d-system-view.md).
 *
 * Two things carry most of the weight here and neither is about geometry
 * looking nice:
 *
 * 1. **Determinism.** The card's requirement is that the same model produces
 *    the same picture on every open. `builds byte-identical coordinates` is the
 *    test that stops a future contributor reaching for `Math.random`.
 * 2. **What a flow edge counts.** `weight` is distinct *call sites*, not
 *    invocations and not messages. The dedupe rules below are the difference
 *    between an honest fan-out indicator and a fabricated traffic meter.
 */

import { describe, expect, it } from 'vitest';

import type { Call, CallGraph, CallParticipant, SourceLocation, UmlEntity, UmlModel } from './index';
import {
  COMPLETENESS_FULL,
  MAX_ENTITIES,
  SCENE3D_VERSION,
  STATIC_CALL_DISCLOSURE,
  buildScene3dModel,
  createCallGraph,
  createModel,
  makeEntityId,
  makeParticipantId,
} from './index';

const AT = '2026-08-30T00:00:00.000Z';
const DOMAIN = 'file:///w/src/domain/media.ts';
const SERVICES = 'file:///w/src/services/lendingService.ts';
const CATALOG = 'file:///w/src/services/catalog.ts';

function loc(uri: string, line = 0): SourceLocation {
  return { uri, range: { start: { line, character: 0 }, end: { line, character: 4 } } };
}

function entity(qualifiedName: string, uri: string, overrides: Partial<UmlEntity> = {}): UmlEntity {
  return {
    id: makeEntityId(uri, qualifiedName),
    name: qualifiedName.split('.').at(-1) ?? qualifiedName,
    qualifiedName,
    kind: 'class',
    members: [],
    location: loc(uri),
    completeness: COMPLETENESS_FULL,
    ...overrides,
  };
}

function method(name: string, uri: string, line: number) {
  return { name, kind: 'method' as const, location: loc(uri, line) };
}

const BOOK = makeEntityId(DOMAIN, 'Book');
const SERVICE = makeEntityId(SERVICES, 'LendingService');
const CATALOG_ID = makeEntityId(CATALOG, 'Catalog');

/** The library-lending shape the rest of the repo's fixtures mirror. */
function lendingModel(): UmlModel {
  return createModel({
    entities: [
      entity('Book', DOMAIN, {
        members: [method('borrow', DOMAIN, 10), method('describe', DOMAIN, 20)],
      }),
      entity('Media', DOMAIN, { kind: 'interface' }),
      entity('LendingService', SERVICES, {
        members: [method('checkout', SERVICES, 5), method('overdueFine', SERVICES, 30)],
        completeness: { members: 'full', inheritance: 'none', associations: 'partial' },
      }),
      entity('Catalog', CATALOG, { members: [method('find', CATALOG, 8)] }),
    ],
    relationships: [
      { from: BOOK, to: makeEntityId(DOMAIN, 'Media'), kind: 'implementation' },
      { from: SERVICE, to: CATALOG_ID, kind: 'association', label: 'catalog' },
      { from: CATALOG_ID, to: BOOK, kind: 'dependency' },
    ],
    meta: { generatedAt: AT, scope: { kind: 'folder', uri: 'file:///w/src' } },
  });
}

/** A depth-1 walk from `LendingService.checkout` into `Catalog.find`. */
function checkoutGraph(callSites: readonly (number | undefined)[]): CallGraph {
  const serviceP = makeParticipantId(SERVICES, 'LendingService');
  const catalogP = makeParticipantId(CATALOG, 'Catalog');
  const participants: CallParticipant[] = [
    { id: serviceP, name: 'LendingService', kind: 'entity', entityId: SERVICE, isExternal: false },
    { id: catalogP, name: 'Catalog', kind: 'entity', entityId: CATALOG_ID, isExternal: false },
  ];
  const calls: Call[] = callSites.map((line, index) => ({
    from: `${serviceP}.checkout`,
    to: `${catalogP}.find`,
    depth: 1,
    order: index,
    ...(line === undefined ? {} : { callSite: loc(SERVICES, line) }),
  }));
  return createCallGraph({
    root: `${serviceP}.checkout`,
    participants,
    nodes: [
      { id: `${serviceP}.checkout`, participantId: serviceP, symbolName: 'checkout', isExternal: false },
      { id: `${catalogP}.find`, participantId: catalogP, symbolName: 'find', isExternal: false },
    ],
    calls,
    meta: { generatedAt: AT, maxDepth: 1 },
  });
}

describe('buildScene3dModel', () => {
  it('turns every entity into a sphere and every relationship into a line', () => {
    const scene = buildScene3dModel(lendingModel());

    expect(scene.spheres).toHaveLength(4);
    expect(scene.spheres.map((sphere) => sphere.name)).toEqual([
      'Book',
      'Media',
      'LendingService',
      'Catalog',
    ]);
    expect(scene.links).toHaveLength(3);
    expect(scene.links.map((link) => link.kind)).toEqual([
      'implementation',
      'association',
      'dependency',
    ]);
    expect(scene.links[1]?.label).toBe('catalog');
    expect(scene.meta.sceneVersion).toBe(SCENE3D_VERSION);
    expect(scene.meta.scope).toEqual({ kind: 'folder', uri: 'file:///w/src' });
  });

  it('carries the static-call disclosure on the model itself', () => {
    // The view is contractually not allowed to draw pulses without it
    // (decisions/16). Putting it on the data is what makes that enforceable —
    // the bridge guard rejects a scene that lost it.
    const scene = buildScene3dModel(lendingModel());
    expect(scene.meta.staticCallDisclosure).toBe(STATIC_CALL_DISCLOSURE);
    expect(scene.meta.staticCallDisclosure).toMatch(/not observed execution/);
    expect(scene.meta.staticCallDisclosure).toMatch(/not runtime traffic/);
  });

  it('sizes spheres by member count, area-proportionally', () => {
    const scene = buildScene3dModel(lendingModel());
    const media = scene.spheres.find((sphere) => sphere.name === 'Media');
    const book = scene.spheres.find((sphere) => sphere.name === 'Book');

    expect(media?.memberCount).toBe(0);
    expect(book?.memberCount).toBe(2);
    expect(book?.radius).toBeGreaterThan(media?.radius ?? 0);
    // sqrt, not linear: a 2-member class is not twice the radius of a 0-member
    // one, or one big class would swallow the picture.
    expect(book?.radius).toBeLessThan((media?.radius ?? 0) * 4);
  });

  it('flags an entity whose harvest was incomplete', () => {
    const scene = buildScene3dModel(lendingModel());
    expect(scene.spheres.find((sphere) => sphere.name === 'LendingService')?.isPartial).toBe(true);
    expect(scene.spheres.find((sphere) => sphere.name === 'Book')?.isPartial).toBe(false);
  });

  it('groups spheres by directory for hue, not for position', () => {
    const scene = buildScene3dModel(lendingModel());
    const groupOf = (name: string) => scene.spheres.find((sphere) => sphere.name === name)?.group;
    expect(groupOf('Book')).toBe(groupOf('Media'));
    expect(groupOf('LendingService')).toBe(groupOf('Catalog'));
    expect(groupOf('Book')).not.toBe(groupOf('Catalog'));
  });
});

describe('dangling endpoints', () => {
  it('draws an unharvested endpoint as a clickable ghost, as the canvas does', () => {
    const outside = makeEntityId('file:///w/node_modules/@types/lib/index.d.ts', 'Record');
    const model = createModel({
      entities: [entity('Book', DOMAIN)],
      relationships: [{ from: BOOK, to: outside, kind: 'inheritance' }],
      meta: { generatedAt: AT },
    });

    const scene = buildScene3dModel(model);
    const ghost = scene.spheres.find((sphere) => sphere.isGhost);
    expect(ghost).toBeDefined();
    expect(ghost?.name).toBe('Record');
    expect(ghost?.location.uri).toBe('file:///w/node_modules/@types/lib/index.d.ts');
    expect(scene.links).toHaveLength(1);
  });

  it('drops an endpoint that is not a well-formed entity id, and counts it', () => {
    const model = createModel({
      entities: [entity('Book', DOMAIN)],
      relationships: [{ from: BOOK, to: 'not-an-id', kind: 'association' }],
      meta: { generatedAt: AT },
    });

    const scene = buildScene3dModel(model);
    expect(scene.links).toHaveLength(0);
    expect(scene.meta.notes.join(' ')).toMatch(/could not be resolved/);
  });

  it('drops a self-relationship rather than drawing a zero-length line', () => {
    const model = createModel({
      entities: [entity('Book', DOMAIN)],
      relationships: [{ from: BOOK, to: BOOK, kind: 'association' }],
      meta: { generatedAt: AT },
    });
    expect(buildScene3dModel(model).links).toHaveLength(0);
  });

  it('deduplicates two identical relationships into one line', () => {
    const model = createModel({
      entities: [entity('Book', DOMAIN), entity('Media', DOMAIN, { kind: 'interface' })],
      relationships: [
        { from: BOOK, to: makeEntityId(DOMAIN, 'Media'), kind: 'implementation' },
        { from: BOOK, to: makeEntityId(DOMAIN, 'Media'), kind: 'implementation', label: 'again' },
      ],
      meta: { generatedAt: AT },
    });
    expect(buildScene3dModel(model).links).toHaveLength(1);
  });
});

describe('call sites → flow edges', () => {
  it('aggregates distinct call sites into one weighted edge', () => {
    const scene = buildScene3dModel(lendingModel(), {
      callGraphs: [checkoutGraph([12, 19, 41])],
    });

    expect(scene.flows).toHaveLength(1);
    expect(scene.flows[0]).toMatchObject({ from: SERVICE, to: CATALOG_ID, weight: 3 });
  });

  it('counts one call site once, however many walks reported it', () => {
    // Two depth-1 walks that overlap must not double the fan-out. This is the
    // opposite of `mergeCallGraphs`'s multiset rule, and the module header says
    // why: a sequence diagram counts messages, a flow edge counts places in the
    // source.
    const scene = buildScene3dModel(lendingModel(), {
      callGraphs: [checkoutGraph([12, 19]), checkoutGraph([19, 41])],
    });
    expect(scene.flows[0]?.weight).toBe(3);
  });

  it('does not invent distinct sites when the server reported no position', () => {
    const scene = buildScene3dModel(lendingModel(), {
      callGraphs: [checkoutGraph([undefined, undefined, undefined])],
    });
    // Under-counting is the honest failure; three unlocated calls are one edge
    // we can only say exists.
    expect(scene.flows[0]?.weight).toBe(1);
  });

  it('drops a call from an entity to itself', () => {
    const serviceP = makeParticipantId(SERVICES, 'LendingService');
    const graph = createCallGraph({
      root: `${serviceP}.checkout`,
      participants: [
        { id: serviceP, name: 'LendingService', kind: 'entity', entityId: SERVICE, isExternal: false },
      ],
      nodes: [
        { id: `${serviceP}.checkout`, participantId: serviceP, symbolName: 'checkout', isExternal: false },
        { id: `${serviceP}.overdueFine`, participantId: serviceP, symbolName: 'overdueFine', isExternal: false },
      ],
      calls: [
        { from: `${serviceP}.checkout`, to: `${serviceP}.overdueFine`, depth: 1, order: 0, callSite: loc(SERVICES, 9) },
      ],
      meta: { generatedAt: AT, maxDepth: 1 },
    });

    expect(buildScene3dModel(lendingModel(), { callGraphs: [graph] }).flows).toHaveLength(0);
  });

  it('ignores a participant that resolved to no entity', () => {
    const serviceP = makeParticipantId(SERVICES, 'LendingService');
    const moduleP = makeParticipantId('file:///w/src/util.ts', 'util.ts');
    const graph = createCallGraph({
      root: `${serviceP}.checkout`,
      participants: [
        { id: serviceP, name: 'LendingService', kind: 'entity', entityId: SERVICE, isExternal: false },
        // A free function's lifeline: no `entityId`, therefore no sphere.
        { id: moduleP, name: 'util.ts', kind: 'module', isExternal: false },
      ],
      nodes: [
        { id: `${serviceP}.checkout`, participantId: serviceP, symbolName: 'checkout', isExternal: false },
        { id: `${moduleP}.slugify`, participantId: moduleP, symbolName: 'slugify', isExternal: false },
      ],
      calls: [
        { from: `${serviceP}.checkout`, to: `${moduleP}.slugify`, depth: 1, order: 0, callSite: loc(SERVICES, 9) },
      ],
      meta: { generatedAt: AT, maxDepth: 1 },
    });

    expect(buildScene3dModel(lendingModel(), { callGraphs: [graph] }).flows).toHaveLength(0);
  });

  it('says so when roots were walked but nothing came back', () => {
    const scene = buildScene3dModel(lendingModel(), {
      callGraphs: [],
      callBudget: { rootsWalked: 5, rootCap: 50, depth: 1, rootsSkipped: 0 },
    });
    expect(scene.meta.notes.join(' ')).toMatch(/No call edges were found/);
  });

  it('says so when the root cap stopped the walk', () => {
    const scene = buildScene3dModel(lendingModel(), {
      callBudget: { rootsWalked: 50, rootCap: 50, depth: 1, rootsSkipped: 17 },
    });
    expect(scene.meta.notes.join(' ')).toMatch(/17 more were not walked/);
    expect(scene.meta.callBudget.rootsSkipped).toBe(17);
  });
});

describe('bounds and notes', () => {
  it('keeps the harvest notes it was handed', () => {
    const model = createModel({
      entities: [entity('Book', DOMAIN)],
      meta: { generatedAt: AT, notes: ['The language server exposes no type hierarchy.'] },
    });
    expect(buildScene3dModel(model).meta.notes).toContain(
      'The language server exposes no type hierarchy.',
    );
  });

  it('truncates at the entity cap and says how many are missing', () => {
    const entities = Array.from({ length: 8 }, (_, index) => entity(`T${index}`, DOMAIN));
    const model = createModel({ entities, meta: { generatedAt: AT } });

    const scene = buildScene3dModel(model, { maxEntities: 5 });
    expect(scene.spheres).toHaveLength(5);
    expect(scene.meta.notes.join(' ')).toMatch(/at most 5 types; 3 more/);
  });

  it('defaults the cap to MAX_ENTITIES', () => {
    const entities = Array.from({ length: MAX_ENTITIES + 3 }, (_, index) =>
      entity(`T${index}`, DOMAIN),
    );
    const scene = buildScene3dModel(createModel({ entities, meta: { generatedAt: AT } }));
    expect(scene.spheres).toHaveLength(MAX_ENTITIES);
  });

  it('survives an empty model', () => {
    const scene = buildScene3dModel(createModel({ meta: { generatedAt: AT } }));
    expect(scene.spheres).toEqual([]);
    expect(scene.links).toEqual([]);
    expect(scene.flows).toEqual([]);
    expect(scene.meta.staticCallDisclosure).toBe(STATIC_CALL_DISCLOSURE);
  });
});

describe('layout', () => {
  it('builds byte-identical coordinates for the same model, twice', () => {
    // The whole reason the layout lives on the host and is seeded from a hash of
    // the entity ids (decisions/16). If this ever fails, someone has reached for
    // Math.random, a clock, or an unordered iteration.
    const first = buildScene3dModel(lendingModel(), { callGraphs: [checkoutGraph([12])] });
    const second = buildScene3dModel(lendingModel(), { callGraphs: [checkoutGraph([12])] });

    expect(first.spheres.map((sphere) => sphere.position)).toEqual(
      second.spheres.map((sphere) => sphere.position),
    );
  });

  it('gives two different models different layouts', () => {
    const a = buildScene3dModel(lendingModel());
    const other = createModel({
      entities: [entity('Alpha', DOMAIN), entity('Beta', DOMAIN), entity('Gamma', DOMAIN)],
      meta: { generatedAt: AT },
    });
    const b = buildScene3dModel(other);
    expect(a.spheres[0]?.position).not.toEqual(b.spheres[0]?.position);
  });

  it('separates every pair of spheres', () => {
    const scene = buildScene3dModel(lendingModel());
    for (let i = 0; i < scene.spheres.length; i += 1) {
      for (let j = i + 1; j < scene.spheres.length; j += 1) {
        const a = scene.spheres[i];
        const b = scene.spheres[j];
        if (a === undefined || b === undefined) {
          continue;
        }
        const distance = Math.hypot(
          a.position.x - b.position.x,
          a.position.y - b.position.y,
          a.position.z - b.position.z,
        );
        expect(distance).toBeGreaterThan(a.radius + b.radius);
      }
    }
  });

  it('rescales every scene into the same bounded ball, whatever its size', () => {
    // What lets the webview frame any scene from one fixed camera distance.
    const extent = (model: UmlModel): number =>
      buildScene3dModel(model).spheres.reduce(
        (most, sphere) =>
          Math.max(most, Math.hypot(sphere.position.x, sphere.position.y, sphere.position.z)),
        0,
      );

    const many = createModel({
      entities: Array.from({ length: 40 }, (_, index) => entity(`T${index}`, DOMAIN)),
      meta: { generatedAt: AT },
    });

    expect(extent(lendingModel())).toBeCloseTo(46, 1);
    expect(extent(many)).toBeCloseTo(46, 1);
  });

  it('puts a lone entity at the origin rather than dividing by zero', () => {
    const scene = buildScene3dModel(
      createModel({ entities: [entity('Only', DOMAIN)], meta: { generatedAt: AT } }),
    );
    expect(scene.spheres[0]?.position).toEqual({ x: 0, y: 0, z: 0 });
  });

  it('produces only finite coordinates', () => {
    const scene = buildScene3dModel(lendingModel(), { callGraphs: [checkoutGraph([12, 19])] });
    for (const sphere of scene.spheres) {
      expect(Number.isFinite(sphere.position.x)).toBe(true);
      expect(Number.isFinite(sphere.position.y)).toBe(true);
      expect(Number.isFinite(sphere.position.z)).toBe(true);
    }
  });
});
