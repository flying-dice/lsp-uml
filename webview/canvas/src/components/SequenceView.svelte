<!--
  The sequence diagram, whole.

  The sibling of the class view inside `App.svelte`, and a component rather than
  a branch inside it so a Storybook story can mount exactly what the extension
  mounts (webview/canvas/src/stories/SequenceStory.svelte is a two-line wrapper
  around this).

  ## What it does not do

  No elk, no layout phase, no worker, no "laying out…" pill: the geometry is a
  pure function of the graph (decisions/14-canvas-sequence-layout.md), computed
  synchronously in the reducer, so by the time this renders the picture is
  final. That also means:

  - **`nodesDraggable` is off.** A sequence diagram whose lifelines can be
    dragged out of order is a lie about message order.
  - **nothing is persisted per node.** There is no user-owned layout to keep, so
    an expansion redraws in place and the viewport is simply left alone — which
    is how "the rest of the diagram is preserved"
    (features/generate-sequence-diagram.feature) turns into "your scroll
    position does not move".
-->
<script lang="ts">
  import {
    Background,
    Controls,
    SvelteFlow,
    type Edge,
    type EdgeTypes,
    type Node,
    type NodeTypes,
    type Viewport,
  } from '@xyflow/svelte';

  import type { SequenceLayout } from '../sequenceLayout';
  import FitView from './FitView.svelte';
  import LifelineNode from './LifelineNode.svelte';
  import MessageEdge from './MessageEdge.svelte';
  import SequenceMarkers from './SequenceMarkers.svelte';
  import SequenceTopBar from './SequenceTopBar.svelte';

  let {
    layout,
    showTopBar = true,
    colorMode = 'dark',
    fitOnInit = false,
    fitToken = 0,
    onmoveend = undefined,
  }: {
    layout: SequenceLayout;
    showTopBar?: boolean;
    colorMode?: 'dark' | 'light';
    fitOnInit?: boolean;
    /** Bumped when a *new* diagram arrives; an expansion must not bump it. */
    fitToken?: number;
    onmoveend?: ((viewport: Viewport) => void) | undefined;
  } = $props();

  let nodes = $state.raw<Node[]>([]);
  let edges = $state.raw<Edge[]>([]);
  let viewport = $state.raw<Viewport>({ x: 0, y: 0, zoom: 1 });

  const nodeTypes: NodeTypes = { lifeline: LifelineNode as NodeTypes[string] };
  const edgeTypes: EdgeTypes = { message: MessageEdge as EdgeTypes[string] };

  // Spread each element: svelte-flow mutates what it is given, and the layout
  // objects are shared with the state record, which must stay immutable.
  $effect(() => {
    const current = layout;
    nodes = current.nodes.map((node) => ({ ...node, position: { ...node.position } }));
    edges = current.edges.map((edge) => ({ ...edge }));
  });
</script>

{#if showTopBar}
  <SequenceTopBar summary={layout.summary} />
{/if}

<main class="relative min-h-0 flex-1" data-testid="sequence-view">
  <SequenceMarkers />

  <SvelteFlow
    bind:nodes
    bind:edges
    bind:viewport
    {nodeTypes}
    {edgeTypes}
    {colorMode}
    fitView={fitOnInit}
    minZoom={0.1}
    maxZoom={2.5}
    nodesDraggable={false}
    nodesConnectable={false}
    proOptions={{ hideAttribution: true }}
    onmoveend={() => onmoveend?.({ ...viewport })}
  >
    <Background />
    <Controls showLock={false} />
    <FitView token={fitToken} />
  </SvelteFlow>

  {#if layout.messages.length === 0}
    <!--
      A leaf callable really does call nothing, and that is a useful answer —
      but an empty diagram and a broken one look alike at a glance, so it is
      said out loud (the status bar says the same thing host-side).
    -->
    <div
      class="pointer-events-none absolute inset-x-0 bottom-4 flex justify-center"
      role="status"
      aria-live="polite"
      data-testid="no-messages"
    >
      <span
        class="rounded-full border border-border bg-muted px-3 py-1 text-[11px] text-muted-foreground shadow-sm"
      >
        no outgoing calls the language server can see
      </span>
    </div>
  {/if}
</main>
