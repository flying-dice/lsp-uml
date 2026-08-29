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
  import TopBar from './components/TopBar.svelte';
  import UmlEdge from './components/UmlEdge.svelte';
  import UmlMarkers from './components/UmlMarkers.svelte';
  import { createLayoutEngine } from './elkClient';
  import { gridLayout, planLayout } from './graph';
  import { initialState, isEmpty, reduce, withCollapsedToggled, withLayout } from './state';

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
      view = withCollapsedToggled(view, entityId);
      bridge.persist({ collapsedEntityIds: view.collapsed });
    },
    expandEntity: (entityId) => bridge.expandEntity(entityId),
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
    const plan = planLayout(graph, view.positions);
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

  function onMessage(event: MessageEvent<unknown>): void {
    const message = bridge.accept(event.data);
    if (message === undefined) {
      return;
    }
    const before = view;
    view = reduce(view, message);
    if (view !== before && view.layout === 'laying-out') {
      void runLayout();
    }
  }

  $effect(() => {
    window.addEventListener('message', onMessage);
    bridge.ready();
    return () => window.removeEventListener('message', onMessage);
  });
</script>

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
