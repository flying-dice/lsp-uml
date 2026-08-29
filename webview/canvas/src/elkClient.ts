/**
 * The impure half of layout: getting an {@link LayoutPlan} to elkjs and the
 * answer back.
 *
 * Everything decidable is decided in `./graph.ts` — what elk is asked to place,
 * what stays pinned, where the answer is translated to. This module only owns
 * the parts that need a browser: constructing the worker, and awaiting a
 * promise. That split is why the layout rules are covered by vitest and this
 * file is covered by the headless browser check instead.
 *
 * ## Why the worker is started from a blob
 *
 * decisions/09-canvas-elk-worker-loading.md has the full reasoning. In one
 * paragraph: a VS Code webview's document (`vscode-webview://…`) and its assets
 * (`https://file+.vscode-resource…`) are different origins, and `new Worker()`
 * refuses a cross-origin script before CSP is even consulted. A `blob:` worker
 * inherits the *document's* origin and CSP, so a two-line shim that
 * `importScripts()` the real worker gets us there — at the cost of
 * `worker-src … blob:` and `<cspSource>` in `script-src`, both asserted in
 * src/canvas/html.test.ts.
 *
 * The worker itself is elkjs's own `elk-worker.min.js`, copied verbatim to
 * `out/media/canvas/elk-worker.js` by webview/canvas/build.mjs. We do not wrap
 * it: `elkjs/lib/elk-api.js` (~10 KB, bundled into canvas.js) already speaks its
 * protocol, and re-implementing that would be a bug farm for no gain.
 */

import ELK from 'elkjs/lib/elk-api.js';
import type { ELK as ElkInstance, ElkNode } from 'elkjs/lib/elk-api.js';

import type { LayoutPlan, XY } from './graph';
import { applyLayoutPlan } from './graph';

/** The file webview/canvas/build.mjs copies next to `canvas.js`. */
export const ELK_WORKER_FILE = 'elk-worker.js';

/**
 * `layered` is decision 06's choice: UML class diagrams are directed hierarchy
 * graphs, which is exactly what Sugiyama-style layering is for.
 *
 * `elk.direction: UP` is the UML part. IR inheritance edges run *from* the
 * subtype *to* the supertype (src/ir/model.ts:146-152), and UML draws
 * supertypes above subtypes — so the layering has to flow bottom-to-top for the
 * picture to read the conventional way.
 */
export const LAYOUT_OPTIONS: Readonly<Record<string, string>> = {
  'elk.algorithm': 'layered',
  'elk.direction': 'UP',
  // Class boxes are wide; these numbers keep a lane of whitespace between
  // columns rather than the default's tight packing.
  'elk.spacing.nodeNode': '48',
  'elk.layered.spacing.nodeNodeBetweenLayers': '72',
  'elk.layered.spacing.edgeNodeBetweenLayers': '32',
  'elk.spacing.edgeNode': '24',
  'elk.padding': '[top=32,left=32,bottom=32,right=32]',
  // A class model is routinely disconnected (a file of unrelated types). Laying
  // the components out separately and then packing them beats one giant sparse
  // layer.
  'elk.separateConnectedComponents': 'true',
  'elk.spacing.componentComponent': '96',
  // Determinism: without this, elk is free to reorder equal-cost nodes, and two
  // runs over the same model would produce two different pictures.
  'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
  'elk.layered.cycleBreaking.strategy': 'GREEDY_MODEL_ORDER',
  'elk.layered.nodePlacement.strategy': 'BRANDES_KOEPF',
};

export type LayoutOutcome =
  | { readonly status: 'ok'; readonly positions: Record<string, XY> }
  | { readonly status: 'fallback'; readonly positions: Record<string, XY>; readonly reason: string };

export interface LayoutEngine {
  /** Place `plan`. Never rejects: a broken worker degrades to the grid. */
  run(plan: LayoutPlan, fallback: () => Record<string, XY>): Promise<LayoutOutcome>;
  dispose(): void;
}

export interface LayoutEngineOptions {
  /**
   * Absolute URL of the elk worker script. Defaults to `elk-worker.js` next to
   * the module doing the asking, which is where build.mjs puts it.
   */
  readonly workerUrl?: string;
  /** Injected in the headless check so both worker paths can be exercised. */
  readonly workerFactory?: (url: string) => Worker;
}

/**
 * Build the elk client. Construction is lazy — nothing is downloaded and no
 * worker is spawned until the first {@link LayoutEngine.run}, so a canvas that
 * never receives a model never pays for elk at all.
 */
export function createLayoutEngine(options: LayoutEngineOptions = {}): LayoutEngine {
  const workerUrl = options.workerUrl ?? defaultWorkerUrl();
  let elk: ElkInstance | undefined;
  let blobUrl: string | undefined;
  let broken: string | undefined;

  function engine(): ElkInstance | undefined {
    if (elk !== undefined || broken !== undefined) {
      return elk;
    }
    try {
      elk = new ELK({
        workerFactory: () => {
          if (options.workerFactory !== undefined) {
            return options.workerFactory(workerUrl);
          }
          const shim = `importScripts(${JSON.stringify(workerUrl)});`;
          blobUrl = URL.createObjectURL(new Blob([shim], { type: 'text/javascript' }));
          return new Worker(blobUrl);
        },
      });
    } catch (error) {
      broken = describe(error);
    }
    return elk;
  }

  return {
    async run(plan, fallback): Promise<LayoutOutcome> {
      if (plan.mode === 'none') {
        return { status: 'ok', positions: { ...plan.pinned } };
      }

      const client = engine();
      if (client === undefined) {
        return { status: 'fallback', positions: fallback(), reason: broken ?? 'no layout worker' };
      }

      try {
        const laid = await client.layout(toElkGraph(plan));
        return { status: 'ok', positions: applyLayoutPlan(plan, readPositions(laid)) };
      } catch (error) {
        return { status: 'fallback', positions: fallback(), reason: describe(error) };
      }
    },

    dispose(): void {
      try {
        elk?.terminateWorker();
      } catch {
        // A worker that never started has nothing to terminate.
      }
      if (blobUrl !== undefined) {
        URL.revokeObjectURL(blobUrl);
        blobUrl = undefined;
      }
      elk = undefined;
    },
  };
}

/** `elk-worker.js` sits next to `canvas.js`; both are written by build.mjs. */
function defaultWorkerUrl(): string {
  return new URL(ELK_WORKER_FILE, import.meta.url).href;
}

export function toElkGraph(plan: LayoutPlan): ElkNode {
  return {
    id: 'root',
    layoutOptions: { ...LAYOUT_OPTIONS },
    children: plan.nodes.map((node) => ({
      id: node.id,
      width: node.width,
      height: node.height,
    })),
    edges: plan.edges.map((edge) => ({
      id: edge.id,
      sources: [edge.source],
      targets: [edge.target],
    })),
  };
}

/**
 * elk answers with absolute-within-parent coordinates on `children`. We take
 * node placement only and let svelte-flow draw the edges (`smoothstep`):
 * consuming elk's `sections` would mean a custom edge component re-projecting
 * bend points through svelte-flow's viewport transform, for a picture that
 * orthogonal smoothstep routing over a layered placement already approximates.
 */
function readPositions(graph: ElkNode): Record<string, XY> {
  const positions: Record<string, XY> = {};
  for (const child of graph.children ?? []) {
    positions[child.id] = { x: child.x ?? 0, y: child.y ?? 0 };
  }
  return positions;
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
