<!--
  The canvas app.

  Everything with behaviour worth testing lives outside this component — message
  validation in `bridge.ts`, state transitions in `state.ts`, model → graph and
  all the layout arithmetic in `graph.ts`, all pure and covered by vitest. What
  is left here is wiring: subscribe to `message`, run it through the reducer,
  kick the elk worker, hand the result to svelte-flow, and publish the four
  node actions on the context `actions.ts` defines.

  ## Why layout is kicked from the message handler, not an effect

  An `$effect` that both reads `view` and writes `view` is a loop waiting to
  happen. Layout is a *consequence of an event* (a new model arrived), not a
  derivation of state, so it is started where that event is handled and guarded
  by a token so a slow layout for revision 7 cannot overwrite a fast one for
  revision 8.

  ## Two views, one panel (card 28)

  The host may hand this canvas a `UmlModel` (a class diagram) or a `CallGraph`
  (a sequence diagram) — decisions/14-canvas-sequence-layout.md. `view.kind`
  says which arrived last, and this component routes to `<SequenceView>` or to
  the class flow below. Only the class path has an elk step; the sequence
  layout is pure and already finished by the time the reducer returns, which is
  why `runLayout` is never called for it.
-->
<script lang="ts">
  import { onDestroy, untrack } from 'svelte';
  import {
    SvelteFlow,
    Background,
    Controls,
    type Edge,
    type EdgeTypes,
    type Node,
    type NodeTypes,
    type Viewport,
  } from '@xyflow/svelte';

  import { setCanvasActions } from './actions';
  import type { CanvasBridge } from './bridge';
  import EntityNode from './components/EntityNode.svelte';
  import FitView from './components/FitView.svelte';
  import GhostNode from './components/GhostNode.svelte';
  import SequenceView from './components/SequenceView.svelte';
  import TopBar from './components/TopBar.svelte';
  import UmlEdge from './components/UmlEdge.svelte';
  import UmlMarkers from './components/UmlMarkers.svelte';
  import { createLayoutEngine } from './elkClient';
  import { rasterizeSvg } from './exportRaster';
  import { renderGraphSvg, resolvePalette } from './exportSvg';
  import { gridLayout, planLayout, positionGraph } from './graph';
  import type { XY } from './graph';
  import {
    initialState,
    isEmpty,
    isSequence,
    reduce,
    withCollapsedToggled,
    withLayout,
    withPositions,
  } from './state';

  let { bridge }: { bridge: CanvasBridge } = $props();

  // Read once, on purpose: `restored` is what a *previous* incarnation of this
  // webview persisted, so it seeds the viewport and the collapsed set and is
  // then irrelevant. `untrack` says so, rather than leaving Svelte to warn
  // about a prop read outside a reactive context.
  const restored = untrack(() => bridge.restored);

  // Named `view`, not `state`: Svelte reads a `$`-prefixed identifier as a store
  // subscription, so a local called `state` turns every `$state` rune in this
  // component into `$`-of-`state` as far as the tooling is concerned.
  let view = $state(initialState(restored.collapsedEntityIds ?? []));

  // svelte-flow owns node/edge mutation (drag, selection), so these are its
  // arrays, re-seeded whenever a new graph is produced. `$state.raw` is what
  // svelte-flow's own docs prescribe: the arrays are replaced wholesale rather
  // than deeply proxied, which matters at a few hundred nodes.
  let nodes = $state.raw<Node[]>([]);
  let edges = $state.raw<Edge[]>([]);
  let viewport = $state.raw<Viewport>(restored.viewport ?? { x: 0, y: 0, zoom: 1 });
  /** Bumped when a layout lands, so <FitView> knows to frame the new picture. */
  let fitToken = $state(0);
  /**
   * The sequence view's own fit token, bumped only when the diagram is about a
   * *different* callable.
   *
   * Expanding a truncated call re-sends the whole graph, and re-framing it
   * would throw the user's scroll position away at exactly the moment they were
   * reading — features/generate-sequence-diagram.feature asks for "the rest of
   * the diagram is preserved", and where you were looking is part of that.
   */
  let sequenceFitToken = $state(0);
  let framedRoot: string | undefined;

  const nodeTypes: NodeTypes = {
    entity: EntityNode as NodeTypes[string],
    ghost: GhostNode as NodeTypes[string],
  };
  // One edge type for all four relationship kinds: the kind is carried by the
  // arrowhead and the dash pattern, not by a different component.
  const edgeTypes: EdgeTypes = { uml: UmlEdge as EdgeTypes[string] };

  const engine = createLayoutEngine();
  onDestroy(() => engine.dispose());

  setCanvasActions({
    reveal: (location) => bridge.revealLocation(location),
    select: (entityId) => bridge.persist({ selectedEntityId: entityId }),
    toggleCollapsed: (entityId) => {
      // `withCollapsedToggled` rebuilds the graph and re-positions it from
      // `view.positions`, so the live positions have to go in first or every
      // node the user has dragged jumps back to where the layout left it.
      view = withCollapsedToggled(withPositions(view, livePositions()), entityId);
      bridge.persist({ collapsedEntityIds: view.collapsed });
    },
    expandEntity: (entityId) => bridge.expandEntity(entityId),
    expandCall: (callNodeId, location) => bridge.expandCall(callNodeId, location),
  });

  $effect(() => {
    const graph = view.graph;
    // Spread each element: svelte-flow mutates what it is given, and the graph
    // objects are shared with `view`, which must stay the immutable record of
    // what the host sent.
    nodes = graph.nodes.map((node) => ({ ...node, position: { ...node.position } }));
    edges = graph.edges.map((edge) => ({ ...edge }));
  });

  /** Guards against an older layout answering after a newer one. */
  let layoutToken = 0;

  async function runLayout(): Promise<void> {
    const token = (layoutToken += 1);
    const graph = view.graph;
    // `view.positions` plus anything the user has dragged since it was written.
    const plan = planLayout(graph, { ...view.positions, ...livePositions() });
    const outcome = await engine.run(plan, () => gridLayout(graph.nodes));
    if (token !== layoutToken) {
      return;
    }
    view =
      outcome.status === 'ok'
        ? withLayout(view, outcome.positions, 'ready')
        : withLayout(view, outcome.positions, 'fallback', outcome.reason);
    fitToken += 1;
  }

  /**
   * Where every node *actually* is right now.
   *
   * svelte-flow mutates `node.position` in place while the user drags, so this
   * array — not `view.graph` — is the truth about the layout on screen. Both
   * export and the "keep my positions across a refresh" path read it from here.
   */
  function livePositions(): Record<string, XY> {
    const positions: Record<string, XY> = {};
    for (const node of nodes) {
      positions[node.id] = { x: node.position.x, y: node.position.y };
    }
    return positions;
  }

  /**
   * Export (boards/project-backlog/11, features/export.feature).
   *
   * The picture is rebuilt from the graph and the live positions rather than
   * captured from the DOM — see the header of `exportSvg.ts` for why a
   * `foreignObject` capture of svelte-flow's HTML nodes is not a portable SVG.
   * PNG rasterises that same SVG, so the two formats can never disagree.
   */
  async function handleExport(requestId: string, format: 'svg' | 'png', scale: number): Promise<void> {
    if (isSequence(view)) {
      // `exportSvg.ts` serialises a `CanvasGraph`, and a sequence layout is not
      // one (decisions/14, "Consequences"). Saying so beats writing a blank
      // file; the PlantUML path still exports sequence diagrams.
      bridge.exportFailed(
        requestId,
        'exporting a sequence diagram from the canvas is not supported yet — use the PlantUML renderer for that',
      );
      return;
    }
    if (view.model === undefined) {
      bridge.exportFailed(requestId, 'there is no diagram on the canvas yet');
      return;
    }
    try {
      const style = getComputedStyle(document.documentElement);
      const palette = resolvePalette(view.theme, (token) => style.getPropertyValue(token));
      const svg = renderGraphSvg(positionGraph(view.graph, livePositions()), {
        title: document.title,
        palette,
      });
      if (format === 'svg') {
        bridge.exportResult(requestId, 'svg', svg);
        return;
      }
      bridge.exportResult(requestId, 'png', await rasterizeSvg(svg, scale, palette.background));
    } catch (error) {
      bridge.exportFailed(requestId, error instanceof Error ? error.message : String(error));
    }
  }

  function onMessage(event: MessageEvent<unknown>): void {
    const message = bridge.accept(event.data);
    if (message === undefined) {
      return;
    }
    if (message.type === 'requestExport') {
      void handleExport(message.requestId, message.format, message.scale);
      return;
    }
    // svelte-flow owns node positions once the user has dragged one, and never
    // tells the host — so the live array is folded in *before* the reducer
    // decides what survives the new model
    // (features/live-update.feature, "nodes that still exist keep my positions").
    const base = message.type === 'model' ? withPositions(view, livePositions()) : view;
    const next = reduce(base, message);
    if (next === base) {
      // Nothing changed — a stale revision, or a theme that was already set.
      // Deliberately *not* assigned: the effect below re-seeds svelte-flow's
      // node array from `view.graph` on every change to `view`, so assigning
      // here would snap a just-dragged node back to its laid-out position.
      return;
    }
    view = next;
    if (view.layout === 'laying-out') {
      void runLayout();
    }
    if (isSequence(view) && view.sequence.rootNodeId !== framedRoot) {
      // A different callable: frame it. An expansion of the same one leaves the
      // viewport exactly where the user put it.
      framedRoot = view.sequence.rootNodeId;
      sequenceFitToken += 1;
    }
  }

  $effect(() => {
    window.addEventListener('message', onMessage);
    bridge.ready();
    return () => window.removeEventListener('message', onMessage);
  });
</script>

{#if isSequence(view)}
  <SequenceView
    layout={view.sequence}
    colorMode={view.theme === 'light' || view.theme === 'high-contrast-light' ? 'light' : 'dark'}
    fitToken={sequenceFitToken}
    onmoveend={(next) => bridge.persist({ viewport: next })}
  />
{:else}
<TopBar summary={view.graph.summary} layout={view.layout} layoutNote={view.layoutNote} />

<main class="relative min-h-0 flex-1">
  <UmlMarkers />

  {#if isEmpty(view)}
    <p class="p-4 text-muted-foreground">Waiting for a model from the extension…</p>
  {:else}
    <SvelteFlow
      bind:nodes
      bind:edges
      bind:viewport
      {nodeTypes}
      {edgeTypes}
      colorMode={view.theme === 'light' || view.theme === 'high-contrast-light' ? 'light' : 'dark'}
      fitView={restored.viewport === undefined}
      minZoom={0.1}
      maxZoom={2.5}
      nodesDraggable={true}
      proOptions={{ hideAttribution: false }}
      onmoveend={() => bridge.persist({ viewport: { ...viewport } })}
    >
      <Background />
      <Controls showLock={false} />
      <FitView token={restored.viewport === undefined ? fitToken : 0} />
    </SvelteFlow>

    {#if view.layout === 'laying-out'}
      <!--
        The "laying out…" state features/canvas-interaction.feature implies and
        decision 06 makes unavoidable: elk runs in a worker, so there is a real
        window where the picture on screen is the previous layout plus some
        newcomers stacked at the origin.
      -->
      <div
        class="pointer-events-none absolute inset-x-0 top-2 flex justify-center"
        role="status"
        aria-live="polite"
        data-testid="laying-out"
      >
        <span
          class="rounded-full border border-border bg-muted px-3 py-1 text-[11px] text-muted-foreground shadow-sm"
        >
          laying out…
        </span>
      </div>
    {/if}
  {/if}
</main>
{/if}
