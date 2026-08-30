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
 */

import type { CallGraph } from './callGraph';
import type {
  EntityId,
  HarvestScope,
  RelationshipKind,
  SourceLocation,
  UmlEntity,
  UmlModel,
} from './model';
import { IR_VERSION, makeRelationshipKey, parseEntityId } from './model';

/** Bumped when a shape below changes incompatibly. Independent of {@link IR_VERSION}. */
export const SCENE3D_VERSION = '1';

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
 * `radius` is derived from {@link SceneSphere.memberCount} and is already
 * resolved to world units — the webview scales nothing. `group` is a directory
 * family index used for hue, *not* for position: decision 16 rejects layering by
 * directory because the picture is meant to be about calls and relationships,
 * not about the filesystem.
 */
export interface SceneSphere {
  readonly id: EntityId;
  /** Display name, e.g. `Book`. */
  readonly name: string;
  readonly qualifiedName: string;
  readonly kind: UmlEntity['kind'];
  readonly position: Vec3;
  readonly radius: number;
  readonly memberCount: number;
  /**
   * An endpoint referenced by an edge but never harvested — the same convention
   * the canvas's ghost nodes use (docs/11-canvas-architecture.md, "External
   * stubs"). Drawn small, dim and wireframe, and still clickable through to its
   * file.
   */
  readonly isGhost: boolean;
  /** Any `completeness` axis below `'full'`. Drawn wireframe. */
  readonly isPartial: boolean;
  /** Directory family index, assigned in first-appearance order. Hue only. */
  readonly group: number;
  /** Where to open on a click. Ghosts point at their file's first line. */
  readonly location: SourceLocation;
}

/** One `UmlRelationship`, as a line. Styling is the webview's, per `kind`. */
export interface SceneLink {
  /** {@link makeRelationshipKey} — stable, and unique per drawn line. */
  readonly id: string;
  readonly from: EntityId;
  readonly to: EntityId;
  readonly kind: RelationshipKind;
  readonly label?: string;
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

/** What the call-graph pass was allowed to do, so the legend can say it. */
export interface CallBudget {
  /** Method/constructor members actually walked. */
  readonly rootsWalked: number;
  /** The cap that stopped it, whether or not it bit. */
  readonly rootCap: number;
  /** Levels of outgoing calls per root. 1 = "the calls this method makes". */
  readonly depth: number;
  /** Roots that existed but were not walked because the cap bit. */
  readonly rootsSkipped: number;
}

export interface Scene3dMeta {
  readonly sceneVersion: string;
  readonly irVersion: string;
  /** ISO 8601. A snapshot, never a persisted document. */
  readonly generatedAt: string;
  readonly scope?: HarvestScope;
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

const EMPTY_BUDGET: CallBudget = { rootsWalked: 0, rootCap: 0, depth: 0, rootsSkipped: 0 };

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

  const groups = new Map<string, number>();
  const groupOf = (uri: string): number => {
    const dir = directoryOf(uri);
    const existing = groups.get(dir);
    if (existing !== undefined) {
      return existing;
    }
    const next = groups.size;
    groups.set(dir, next);
    return next;
  };

  const maxMembers = kept.reduce((most, entity) => Math.max(most, entity.members.length), 0);

  const spheres = new Map<EntityId, SceneSphere>();
  for (const entity of kept) {
    spheres.set(entity.id, {
      id: entity.id,
      name: entity.name,
      qualifiedName: entity.qualifiedName,
      kind: entity.kind,
      // Overwritten wholesale once the solver has run; see `withPositions`.
      position: ORIGIN,
      radius: radiusFor(entity.members.length, maxMembers),
      memberCount: entity.members.length,
      isGhost: false,
      isPartial:
        entity.completeness.members !== 'full' ||
        entity.completeness.inheritance !== 'full' ||
        entity.completeness.associations !== 'full',
      group: groupOf(entity.location.uri),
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
      qualifiedName: parsed.qualifiedName,
      kind: 'unknown',
      position: ORIGIN,
      radius: GHOST_RADIUS,
      memberCount: 0,
      isGhost: true,
      isPartial: true,
      group: groupOf(parsed.uri),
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
    links.push({
      id,
      from: relationship.from,
      to: relationship.to,
      kind: relationship.kind,
      ...(relationship.label === undefined ? {} : { label: relationship.label }),
    });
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

  const positioned = withPositions([...spheres.values()], links, flows);

  return {
    spheres: positioned,
    links,
    flows,
    meta: {
      sceneVersion: SCENE3D_VERSION,
      irVersion: model.meta.irVersion ?? IR_VERSION,
      generatedAt: options.generatedAt ?? model.meta.generatedAt,
      ...(model.meta.scope === undefined ? {} : { scope: model.meta.scope }),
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
      const key = `${from} ${to}`;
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

function directoryOf(uri: string): string {
  const at = uri.lastIndexOf('/');
  return at <= 0 ? uri : uri.slice(0, at);
}

// ---------------------------------------------------------------------------
// Layout — seeded spring-electrical, in a bounded sphere
// ---------------------------------------------------------------------------

const ZERO = { line: 0, character: 0 } as const;
const ORIGIN: Vec3 = { x: 0, y: 0, z: 0 };

/** Fixed, because a converged-enough picture that is always the same beats a better one that is not. */
const ITERATIONS = 300;
const REPULSION = 430;
const SPRING = 0.035;
const REST_LENGTH = 17;
const CENTRING = 0.012;
const INITIAL_STEP = 3.2;
/** World radius the finished layout is rescaled into, so camera framing is model-independent. */
const BOUND = 46;

interface Body {
  x: number;
  y: number;
  z: number;
}

interface Spring {
  readonly a: number;
  readonly b: number;
  readonly strength: number;
}

/**
 * Run the solver and stamp the result onto the spheres.
 *
 * Deterministic end to end: the seed is a hash of the entity ids in the order
 * they were collected, initial positions come from that seed, and every loop
 * below is a fixed-length scan in array order. No `Math.random`, no `Date`, no
 * iteration over an object's keys.
 */
function withPositions(
  spheres: readonly SceneSphere[],
  links: readonly SceneLink[],
  flows: readonly SceneFlow[],
): SceneSphere[] {
  const count = spheres.length;
  if (count === 0) {
    return [];
  }
  if (count === 1) {
    return [{ ...(spheres[0] as SceneSphere), position: ORIGIN }];
  }

  const indexOf = new Map<EntityId, number>();
  spheres.forEach((sphere, index) => indexOf.set(sphere.id, index));

  const random = mulberry32(hashIds(spheres.map((sphere) => sphere.id)));
  const bodies: Body[] = [];
  for (let i = 0; i < count; i += 1) {
    // A Fibonacci-ish spherical shell rather than a cube: starting inside a ball
    // of roughly the final size means the solver spends its iterations
    // separating neighbours instead of inflating the whole cloud.
    const u = random() * 2 - 1;
    const theta = random() * Math.PI * 2;
    const r = BOUND * 0.6 * Math.cbrt(0.15 + 0.85 * random());
    const planar = Math.sqrt(Math.max(0, 1 - u * u));
    bodies.push({ x: r * planar * Math.cos(theta), y: r * planar * Math.sin(theta), z: r * u });
  }

  const springs: Spring[] = [];
  for (const link of links) {
    const a = indexOf.get(link.from);
    const b = indexOf.get(link.to);
    if (a !== undefined && b !== undefined && a !== b) {
      springs.push({ a, b, strength: 1 });
    }
  }
  for (const flow of flows) {
    const a = indexOf.get(flow.from);
    const b = indexOf.get(flow.to);
    if (a !== undefined && b !== undefined && a !== b) {
      // Heavier collaborators sit closer, saturating so one hot pair cannot
      // collapse the rest of the picture onto itself.
      springs.push({ a, b, strength: 0.6 + 0.5 * Math.min(1, Math.log2(flow.weight + 1) / 4) });
    }
  }

  const fx = new Float64Array(count);
  const fy = new Float64Array(count);
  const fz = new Float64Array(count);

  for (let iteration = 0; iteration < ITERATIONS; iteration += 1) {
    fx.fill(0);
    fy.fill(0);
    fz.fill(0);

    // Repulsion: every pair. O(n²), and see MAX_ENTITIES for why that is fine.
    for (let i = 0; i < count; i += 1) {
      const a = bodies[i] as Body;
      for (let j = i + 1; j < count; j += 1) {
        const b = bodies[j] as Body;
        let dx = a.x - b.x;
        let dy = a.y - b.y;
        let dz = a.z - b.z;
        let d2 = dx * dx + dy * dy + dz * dz;
        if (d2 < 0.01) {
          // Coincident bodies have no direction to separate along; nudge them
          // apart along a fixed, index-derived axis so the result stays
          // reproducible rather than depending on floating-point noise.
          dx = 0.1 * (((i + j) % 3) - 1);
          dy = 0.1 * (((i + j) % 5) - 2);
          dz = 0.1 * (((i + j) % 7) - 3);
          d2 = Math.max(0.01, dx * dx + dy * dy + dz * dz);
        }
        const d = Math.sqrt(d2);
        const force = REPULSION / d2;
        const ux = (dx / d) * force;
        const uy = (dy / d) * force;
        const uz = (dz / d) * force;
        fx[i] = (fx[i] as number) + ux;
        fy[i] = (fy[i] as number) + uy;
        fz[i] = (fz[i] as number) + uz;
        fx[j] = (fx[j] as number) - ux;
        fy[j] = (fy[j] as number) - uy;
        fz[j] = (fz[j] as number) - uz;
      }
    }

    // Attraction along every drawn edge.
    for (const spring of springs) {
      const a = bodies[spring.a] as Body;
      const b = bodies[spring.b] as Body;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dz = b.z - a.z;
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 0.0001;
      const force = SPRING * spring.strength * (d - REST_LENGTH);
      const ux = (dx / d) * force;
      const uy = (dy / d) * force;
      const uz = (dz / d) * force;
      fx[spring.a] = (fx[spring.a] as number) + ux;
      fy[spring.a] = (fy[spring.a] as number) + uy;
      fz[spring.a] = (fz[spring.a] as number) + uz;
      fx[spring.b] = (fx[spring.b] as number) - ux;
      fy[spring.b] = (fy[spring.b] as number) - uy;
      fz[spring.b] = (fz[spring.b] as number) - uz;
    }

    // A weak pull to the origin keeps disconnected components — which repulsion
    // alone would fling to infinity — inside the same picture.
    for (let i = 0; i < count; i += 1) {
      const body = bodies[i] as Body;
      fx[i] = (fx[i] as number) - CENTRING * body.x;
      fy[i] = (fy[i] as number) - CENTRING * body.y;
      fz[i] = (fz[i] as number) - CENTRING * body.z;
    }

    const step = INITIAL_STEP * (1 - iteration / ITERATIONS);
    for (let i = 0; i < count; i += 1) {
      const body = bodies[i] as Body;
      const dx = fx[i] as number;
      const dy = fy[i] as number;
      const dz = fz[i] as number;
      const magnitude = Math.sqrt(dx * dx + dy * dy + dz * dz);
      const scale = magnitude > step ? step / magnitude : 1;
      body.x += dx * scale;
      body.y += dy * scale;
      body.z += dz * scale;
    }
  }

  return rescale(spheres, bodies);
}

/**
 * Centre on the centroid and scale the widest extent to {@link BOUND}, so the
 * webview's camera can frame any scene with one fixed distance. A single scene
 * of two nodes and one of a hundred both arrive filling the same ball.
 */
function rescale(spheres: readonly SceneSphere[], bodies: readonly Body[]): SceneSphere[] {
  let cx = 0;
  let cy = 0;
  let cz = 0;
  for (const body of bodies) {
    cx += body.x;
    cy += body.y;
    cz += body.z;
  }
  cx /= bodies.length;
  cy /= bodies.length;
  cz /= bodies.length;

  let extent = 0;
  for (const body of bodies) {
    extent = Math.max(
      extent,
      Math.hypot(body.x - cx, body.y - cy, body.z - cz),
    );
  }
  const scale = extent > 0.001 ? BOUND / extent : 1;

  return spheres.map((sphere, index) => {
    const body = bodies[index] as Body;
    return {
      ...sphere,
      position: {
        x: round((body.x - cx) * scale),
        y: round((body.y - cy) * scale),
        z: round((body.z - cz) * scale),
      },
    };
  });
}

/** Four decimals: enough for a 46-unit world, and it keeps the JSON small. */
function round(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

/** FNV-1a over the ids, in collection order. Same model in, same seed out. */
function hashIds(ids: readonly string[]): number {
  let hash = 0x811c9dc5;
  for (const id of ids) {
    for (let i = 0; i < id.length; i += 1) {
      hash ^= id.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193);
    }
    hash ^= 0x2f;
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/**
 * mulberry32 — 32-bit, seedable, and a handful of arithmetic ops. Chosen over
 * `Math.random` for the reason the whole module exists: the same model must
 * produce the same picture (decisions/16).
 */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}
