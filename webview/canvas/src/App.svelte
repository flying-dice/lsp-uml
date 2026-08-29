<!--
  The canvas app.

  Everything with behaviour worth testing lives outside this component — message
  validation in `bridge.ts`, message handling in `state.ts`, model → graph in
  `graph.ts`, all pure and covered by vitest. What is left here is wiring:
  subscribe to `message`, run it through the reducer, hand the result to
  svelte-flow, and post the two outbound messages back.

  Card 09 scope: pan/zoom (free from svelte-flow), a grid of placeholder nodes,
  labelled edges, and click-through to source. Card 10 brings elkjs layout, real
  UML node bodies, expand/collapse and on-demand expansion of related types.
-->
<script lang="ts">
  import { untrack } from 'svelte';
  import {
    SvelteFlow,
    Background,
    Controls,
    type Edge,
    type Node,
    type NodeTypes,
    type Viewport,
  } from '@xyflow/svelte';

  import type { CanvasBridge } from './bridge';
  import EntityNode from './components/EntityNode.svelte';
  import TopBar from './components/TopBar.svelte';
  import type { EntityNodeData } from './graph';
  import { INITIAL_STATE, isEmpty, reduce } from './state';

  let { bridge }: { bridge: CanvasBridge } = $props();

  // Read once, on purpose: `restored` is what a *previous* incarnation of this
  // webview persisted, so it seeds the viewport and is then irrelevant.
  // `untrack` says so, rather than leaving Svelte to warn about a prop read
  // outside a reactive context.
  const restored = untrack(() => bridge.restored);

  // Named `view`, not `state`: Svelte reads a `$`-prefixed identifier as a store
  // subscription, so a local called `state` turns every `$state` rune in this
  // component into `$`-of-`state` as far as the tooling is concerned.
  let view = $state(INITIAL_STATE);

  // svelte-flow owns node/edge mutation (drag, selection), so these are its
  // arrays, re-seeded whenever the reducer produces a new graph. `$state.raw`
  // is what svelte-flow's own docs prescribe: the arrays are replaced wholesale
  // rather than deeply proxied, which matters at a few hundred nodes.
  let nodes = $state.raw<Node[]>([]);
  let edges = $state.raw<Edge[]>([]);
  let viewport = $state.raw<Viewport>(restored.viewport ?? { x: 0, y: 0, zoom: 1 });

  const nodeTypes: NodeTypes = { entity: EntityNode as NodeTypes[string] };

  $effect(() => {
    const graph = view.graph;
    // Spread each element: svelte-flow mutates what it is given, and the graph
    // objects are shared with `view`, which must stay the immutable record of
    // what the host sent.
    nodes = graph.nodes.map((node) => ({ ...node, position: { ...node.position } }));
    edges = graph.edges.map((edge) => ({ ...edge }));
  });

  function onMessage(event: MessageEvent<unknown>): void {
    const message = bridge.accept(event.data);
    if (message !== undefined) {
      view = reduce(view, message);
    }
  }

  $effect(() => {
    window.addEventListener('message', onMessage);
    bridge.ready();
    return () => window.removeEventListener('message', onMessage);
  });
</script>

<TopBar summary={view.graph.summary} />

<main class="min-h-0 flex-1">
  {#if isEmpty(view)}
    <p class="p-4 text-muted-foreground">Waiting for a model from the extension…</p>
  {:else}
    <SvelteFlow
      bind:nodes
      bind:edges
      bind:viewport
      {nodeTypes}
      colorMode={view.theme === 'light' || view.theme === 'high-contrast-light' ? 'light' : 'dark'}
      fitView={restored.viewport === undefined}
      minZoom={0.1}
      maxZoom={2.5}
      proOptions={{ hideAttribution: false }}
      onnodeclick={({ node }) => {
        const data = node.data as unknown as EntityNodeData;
        bridge.persist({ selectedEntityId: data.entityId });
        bridge.revealLocation(data.location);
      }}
      onmoveend={() => bridge.persist({ viewport: { ...viewport } })}
    >
      <Background />
      <Controls showLock={false} />
    </SvelteFlow>
  {/if}
</main>
