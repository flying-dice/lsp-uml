/**
 * The 3D system view's scene model — a `UmlModel` plus a bounded set of
 * `CallGraph`s, projected into spheres, lines and flow edges with finished
 * coordinates (decisions/16-3d-system-view.md, boards/project-backlog/30).
 *
 * Like the rest of `src/ir/`, this module is pure TypeScript: no `vscode`, no
 * DOM, no I/O, no async, no clock beyond an injected timestamp. It therefore
 * runs under bare vitest and crosses the `src/threeBridge/` bridge unchanged —
 * which is the whole reason the layout lives *here* rather than in the webview.
 *
 * ## Why the layout is computed on this side
 *
 * Three reasons, in order of weight:
 *
 * 1. **Determinism is testable here.** The card's hard requirement is that the
 *    same model looks the same across opens. `Math.random()` is never called:
 *    initial positions come from a seeded PRNG whose seed is a hash of the
 *    entity ids, so `buildScene3dModel(m)` twice gives byte-identical
 *    coordinates and `scene3d.test.ts` asserts exactly that. A layout that ran
 *    in the webview could only be checked through a browser.
 * 2. **The webview then only has to draw.** No solver, no worker, no
 *    "laying out…" phase — the contrast with the canvas's elk path
 *    (decisions/06, decisions/09) is deliberate.
 * 3. **It is small.** A spring-electrical solver over ≤150 nodes for 300
 *    iterations is single-digit milliseconds. See {@link MAX_ENTITIES}.
 *
 * ## What the pulses mean, encoded in the data
 *
 * {@link SceneFlow.weight} is a count of **distinct static call sites** — lines
 * of source where a method of one entity calls a method of another — and never
 * a count of invocations. {@link Scene3dMeta.staticCallDisclosure} carries the
 * sentence the view must show, on the data rather than in the webview, so a
 * renderer cannot ship without it.
 *
 * TODO: clean-code (boards/project-backlog/31, COUPLING 0.5) — this module does
 * not belong in `src/ir/`. The IR is the language-neutral contract *every*
 * renderer consumes; a scene is *one* renderer's projection of it, in that
 * renderer's vocabulary (spheres, radii, world coordinates, hue families) and
 * with a version number of its own. The intended destination is a render-side
 * module — `src/render/three/scene3d.ts`, beside `src/render/plantuml/` — with
 * `src/threeBridge/` importing it from there instead of from the barrel.
 *
 * The solver half has already moved out, to `./scene3dLayout.ts`. The projection
 * half is deferred because the move lands on `src/ir/index.ts`,
 * `src/threeBridge/protocol.ts`, `src/app/threeViewCommand.ts` and
 * `webview/three/`'s imports at once, and `webview/three/` currently reaches the
 * extension source tree only through `../../../src/ir` — so relocating it means
 * changing the "webviews import `src/ir` and nothing else" rule in CLAUDE.md.
 * That is a decision record, not a refactor batch.
 */

import type { CallGraph } from './callGraph';
import type {
  EntityId,
  RelationshipKind,
  SourceLocation,
  UmlEntity,
  UmlModel,
} from './model';
import { makeRelationshipKey, parseEntityId } from './model';
import { ORIGIN, layoutSpheres, round } from './scene3dLayout';

/**
 * The sentence every 3D view must carry, in the same voice the sequence view
 * uses (features/generate-sequence-diagram.feature). It lives on the model so
 * that a webview physically cannot render a scene without having been handed
 * the disclosure that goes with it.
 */
export const STATIC_CALL_DISCLOSURE =
  'Static call sites, not observed execution. Pulses show how many places in the ' +
  'source call across an edge, and in which direction — they are not runtime traffic.';

/**
 * Legibility cap, not only a performance one: 150 spheres is already a dense
 * starfield, and the O(n²) solver below is chosen on the assumption that this
 * bound holds. Excess entities are dropped in model order and said so in
 * {@link Scene3dMeta.notes}.
 */
export const MAX_ENTITIES = 150;

// ---------------------------------------------------------------------------
// Shapes
// ---------------------------------------------------------------------------

export interface Vec3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/**
 * One entity, as a sphere.
 *
 * `radius` is derived from the entity's member count and is already resolved to
 * world units — the webview scales nothing, and does not see the count itself.
 *
 * There was a `group` here too: a directory family index, which decisions/16
 * promised would become the sphere **hue family**. It never was, and it is
 * dropped rather than wired — see the dated amendment on decisions/16. There
 * were also `qualifiedName` and `memberCount`; the webview labels a sphere with
 * `name` (truncated to 26 characters, `webview/three/src/visual.ts:120`) and
 * sizes it with `radius`, so both crossed the bridge for nobody.
 */
export interface SceneSphere {
  readonly id: EntityId;
  /** Display name, e.g. `Book`. */
  readonly name: string;
  readonly kind: UmlEntity['kind'];
  readonly position: Vec3;
  readonly radius: number;
  /**
   * An endpoint referenced by an edge but never harvested — the same convention
   * the canvas's ghost nodes use (docs/11-canvas-architecture.md, "External
   * stubs"). Drawn small, dim and wireframe, and still clickable through to its
   * file.
   */
  readonly isGhost: boolean;
  /** Any `completeness` axis below `'full'`. Drawn wireframe. */
  readonly isPartial: boolean;
  /** Where to open on a click. Ghosts point at their file's first line. */
  readonly location: SourceLocation;
}

/**
 * One `UmlRelationship`, as a line. Styling is the webview's, per `kind`.
 *
 * No `label`: the 3D view draws lines, not labelled edges — a caption per link
 * in a scene that orbits would need a billboard sprite per link, which
 * decisions/16 rejected on legibility grounds. The relationship's label stays on
 * the `UmlModel`, for the renderers that can show it.
 */
export interface SceneLink {
  /** {@link makeRelationshipKey} — stable, and unique per drawn line. */
  readonly id: string;
  readonly from: EntityId;
  readonly to: EntityId;
  readonly kind: RelationshipKind;
}

/**
 * Aggregated static call sites from one entity into another, as a curve
 * carrying animated pulses.
 *
 * `weight` is the number of **distinct call sites** — positions in the source
 * where a method of `from` calls a method of `to`. It is a property of the
 * *text*, not of any execution. Pulse density and speed are a saturating
 * function of it in the webview, so a weight of 40 does not render forty times
 * faster than a weight of 1 and cannot be misread as throughput.
 */
export interface SceneFlow {
  readonly id: string;
  readonly from: EntityId;
  readonly to: EntityId;
  readonly weight: number;
}

/**
 * What the call-graph pass was allowed to do, so the notes can say it.
 *
 * No `rootCap`: the cap that *did* bite is already expressed by
 * `rootsSkipped > 0`, which is the only question the note asks; the cap that did
 * not bite is a fact about `src/app/threeViewCommand.ts`'s constants rather than
 * about this scene.
 */
export interface CallBudget {
  /** Method/constructor members actually walked. */
  readonly rootsWalked: number;
  /** Levels of outgoing calls per root. 1 = "the calls this method makes". */
  readonly depth: number;
  /** Roots that existed but were not walked because the cap bit. */
  readonly rootsSkipped: number;
}

/**
 * There were `sceneVersion`, `irVersion` and `scope` fields here. Nothing read
 * any of them: version negotiation on this bridge is `THREE_PROTOCOL_VERSION`
 * (`src/threeBridge/protocol.ts:47`), which `isThreeInbound`/`isThreeOutbound`
 * really do check, and the scope is already in the panel title. Two unchecked
 * version strings beside one checked one is worse than none.
 */
export interface Scene3dMeta {
  /** ISO 8601. A snapshot, never a persisted document. */
  readonly generatedAt: string;
  readonly callBudget: CallBudget;
  /** Everything the picture cannot show, in sentences. Includes `model.meta.notes`. */
  readonly notes: readonly string[];
  /** {@link STATIC_CALL_DISCLOSURE}. Carried on the data on purpose. */
  readonly staticCallDisclosure: string;
}

export interface Scene3dModel {
  readonly spheres: readonly SceneSphere[];
  readonly links: readonly SceneLink[];
  readonly flows: readonly SceneFlow[];
  readonly meta: Scene3dMeta;
}

export interface BuildScene3dOptions {
  /**
   * Depth-1 walks from the in-scope methods, already bounded by the caller
   * (src/app/threeViewCommand.ts). Order does not matter: call sites are
   * deduplicated by position, so two graphs that overlap contribute one flow.
   */
  readonly callGraphs?: readonly CallGraph[];
  readonly callBudget?: CallBudget;
  /** Injected rather than read from a clock, so the builder stays pure. */
  readonly generatedAt?: string;
  readonly maxEntities?: number;
}

const EMPTY_BUDGET: CallBudget = { rootsWalked: 0, depth: 0, rootsSkipped: 0 };

// ---------------------------------------------------------------------------
// The builder
// ---------------------------------------------------------------------------

/**
 * Project a harvested model (and whatever call graphs were affordable) into a
 * finished 3D scene.
 *
 * Pure and total: an empty model yields an empty scene with its notes intact,
 * never a throw. Called twice with the same arguments it returns identical
 * coordinates — see the module header.
 */
export function buildScene3dModel(
  model: UmlModel,
  options: BuildScene3dOptions = {},
): Scene3dModel {
  const maxEntities = options.maxEntities ?? MAX_ENTITIES;
  const notes: string[] = [...(model.meta.notes ?? [])];

  const kept = model.entities.slice(0, Math.max(0, maxEntities));
  if (kept.length < model.entities.length) {
    notes.push(
      `The 3D view draws at most ${maxEntities} types; ${model.entities.length - kept.length} more ` +
        'were harvested but are not on screen. Narrow the scope to see them.',
    );
  }

  const maxMembers = kept.reduce((most, entity) => Math.max(most, entity.members.length), 0);

  const spheres = new Map<EntityId, SceneSphere>();
  for (const entity of kept) {
    spheres.set(entity.id, {
      id: entity.id,
      name: entity.name,
      kind: entity.kind,
      // Overwritten wholesale once the solver has run; see `layoutSpheres`.
      position: ORIGIN,
      radius: radiusFor(entity.members.length, maxMembers),
      isGhost: false,
      isPartial:
        entity.completeness.members !== 'full' ||
        entity.completeness.inheritance !== 'full' ||
        entity.completeness.associations !== 'full',
      location: entity.location,
    });
  }

  /**
   * An edge endpoint that was never harvested becomes a ghost, exactly as it
   * does on the canvas. An id that cannot be parsed at all has no file to open
   * and no honest name to show, so it is dropped and counted instead.
   */
  let unparseable = 0;
  const ghost = (id: EntityId): boolean => {
    if (spheres.has(id)) {
      return true;
    }
    const parsed = parseEntityId(id);
    if (parsed === undefined) {
      unparseable += 1;
      return false;
    }
    spheres.set(id, {
      id,
      name: parsed.qualifiedName.split('.').at(-1) ?? parsed.qualifiedName,
      kind: 'unknown',
      position: ORIGIN,
      radius: GHOST_RADIUS,
      isGhost: true,
      isPartial: true,
      location: { uri: parsed.uri, range: { start: ZERO, end: ZERO } },
    });
    return true;
  };

  const links: SceneLink[] = [];
  const seenLinks = new Set<string>();
  for (const relationship of model.relationships) {
    const id = makeRelationshipKey(relationship);
    if (seenLinks.has(id)) {
      continue;
    }
    // A self-relationship is a legal `UmlRelationship` but a zero-length line.
    if (relationship.from === relationship.to) {
      continue;
    }
    if (!ghost(relationship.from) || !ghost(relationship.to)) {
      continue;
    }
    seenLinks.add(id);
    links.push({ id, from: relationship.from, to: relationship.to, kind: relationship.kind });
  }

  const flows = aggregateFlows(options.callGraphs ?? [], ghost);

  if (unparseable > 0) {
    notes.push(
      `${unparseable} relationship endpoint${unparseable === 1 ? '' : 's'} could not be resolved to a ` +
        'type and are not drawn.',
    );
  }

  const budget = options.callBudget ?? EMPTY_BUDGET;
  if (budget.rootsSkipped > 0) {
    notes.push(
      `Call flow was sampled from the first ${budget.rootsWalked} method${budget.rootsWalked === 1 ? '' : 's'} ` +
        `in scope; ${budget.rootsSkipped} more were not walked. Some call edges are therefore missing.`,
    );
  }
  if (budget.rootsWalked > 0 && flows.length === 0) {
    notes.push(
      'No call edges were found: the language server reported no outgoing calls between the types ' +
        'on screen, or provides no call hierarchy at all.',
    );
  }

  const positioned = layoutSpheres([...spheres.values()], links, flows);

  return {
    spheres: positioned,
    links,
    flows,
    meta: {
      generatedAt: options.generatedAt ?? model.meta.generatedAt,
      callBudget: budget,
      notes,
      staticCallDisclosure: STATIC_CALL_DISCLOSURE,
    },
  };
}

// ---------------------------------------------------------------------------
// Call sites → flow edges
// ---------------------------------------------------------------------------

/**
 * Fold every walked call graph onto entity pairs.
 *
 * Two rules do the work:
 *
 * - **Calls are lifted from callables to entities** through
 *   `CallParticipant.entityId`, the single documented join between a `CallGraph`
 *   and a `UmlModel` (decisions/08). A participant with no `entityId` is a
 *   module or an external and has no sphere to attach to.
 * - **Call sites are deduplicated by position**, so overlapping depth-1 walks
 *   from two different roots contribute one flow each, not two. This is the
 *   opposite of `mergeCallGraphs`'s multiset rule, and deliberately so: a
 *   sequence diagram must keep two calls written on two lines as two messages,
 *   while a flow edge is asking "how many places in A reach into B" — the same
 *   line counted twice would inflate the answer.
 *
 * Self-flows (A → A) are dropped: a degenerate curve on one sphere says nothing
 * the sphere does not already say.
 */
function aggregateFlows(
  graphs: readonly CallGraph[],
  ensureSphere: (id: EntityId) => boolean,
): SceneFlow[] {
  /** `from|to` → the set of distinct call-site keys seen for that pair. */
  const sites = new Map<string, Set<string>>();
  /** Insertion order, so the output is deterministic for a given input order. */
  const pairs: { readonly key: string; readonly from: EntityId; readonly to: EntityId }[] = [];

  for (const graph of graphs) {
    const entityOfNode = new Map<string, EntityId>();
    const entityOfParticipant = new Map<string, EntityId>();
    for (const participant of graph.participants) {
      if (participant.entityId !== undefined && !participant.isExternal) {
        entityOfParticipant.set(participant.id, participant.entityId);
      }
    }
    for (const node of graph.nodes) {
      const entityId = entityOfParticipant.get(node.participantId);
      if (entityId !== undefined) {
        entityOfNode.set(node.id, entityId);
      }
    }

    for (const call of graph.calls) {
      const from = entityOfNode.get(call.from);
      const to = entityOfNode.get(call.to);
      if (from === undefined || to === undefined || from === to) {
        continue;
      }
      const key = `${from}\u0000${to}`;
      let seen = sites.get(key);
      if (seen === undefined) {
        seen = new Set<string>();
        sites.set(key, seen);
        pairs.push({ key, from, to });
      }
      seen.add(callSiteKey(call.from, call.to, call.callSite));
    }
  }

  const flows: SceneFlow[] = [];
  for (const pair of pairs) {
    if (!ensureSphere(pair.from) || !ensureSphere(pair.to)) {
      continue;
    }
    flows.push({
      id: `flow|${pair.from}|${pair.to}`,
      from: pair.from,
      to: pair.to,
      weight: sites.get(pair.key)?.size ?? 0,
    });
  }
  return flows;
}

/**
 * What makes two calls "the same call site".
 *
 * The callee's identity is part of it: one source line may call two different
 * things (`a(b())`), and those are two call sites, not one. Where the server
 * reported no position we fall back to the callable pair alone, which
 * under-counts rather than inventing distinct positions.
 */
function callSiteKey(from: string, to: string, at: SourceLocation | undefined): string {
  if (at === undefined) {
    return `${from}->${to}@?`;
  }
  return `${from}->${to}@${at.uri}:${at.range.start.line}:${at.range.start.character}`;
}

// ---------------------------------------------------------------------------
// Sizing
// ---------------------------------------------------------------------------

const MIN_RADIUS = 1.1;
const MAX_RADIUS = 3.6;
const GHOST_RADIUS = 0.7;

/** A ghost has no declaration range of its own; its file's first line is the honest aim. */
const ZERO = { line: 0, character: 0 } as const;

/**
 * Area-proportional rather than radius-proportional: a `sqrt` keeps a
 * 40-member class from drawing a sphere forty times the volume of a 1-member
 * one, which would leave everything else invisible inside it.
 */
function radiusFor(memberCount: number, maxMembers: number): number {
  if (maxMembers <= 0) {
    return MIN_RADIUS;
  }
  const scaled = Math.sqrt(memberCount) / Math.sqrt(maxMembers);
  return round(MIN_RADIUS + (MAX_RADIUS - MIN_RADIUS) * scaled);
}
