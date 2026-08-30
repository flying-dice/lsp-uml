<!--
  The story harness: a miniature of `App.svelte`, with the bridge taken out.

  ## Why a harness at all

  `EntityNode` and `GhostNode` render svelte-flow `<Handle>`s, and a `Handle`
  reads the flow store and its owning node's id out of context. Mounting either
  component on its own therefore throws before a single assertion runs. The
  honest fix is not to stub that context — it is to render the component the way
  the canvas renders it: as a node type inside a real `<SvelteFlow>`. That also
  means every story exercises the same `nodeTypes`/`edgeTypes` wiring the
  webview uses, so a story cannot pass while the app is broken.

  ## Why it takes a model, not a graph

  Collapse is a *behaviour*: the chevron toggles an id, `buildGraph` re-derives
  the node (a collapsed node is a different size with no compartment), and the
  picture changes. A harness handed a finished `CanvasGraph` could only ever
  show the two end states; handed a `UmlModel` it reproduces the transition, so
  a play function can click the chevron and assert the compartment really went
  away. That mirrors `App.svelte`'s `toggleCollapsed`, which likewise rebuilds
  rather than mutates.

  What is deliberately NOT here: the elk worker (positions are fixtures — see
  `fixtures.ts`), the message bridge, and persistence. The four canvas actions
  arrive as plain callback props, which is what lets a play function assert
  "clicking this row asked to reveal *that* location".
-->
<script lang="ts">
  import { untrack } from 'svelte';
  import {
    Background,
    Controls,
    SvelteFlow,
    type Edge,
    type EdgeTypes,
    type Node,
    type NodeTypes,
  } from '@xyflow/svelte';

  import { setCanvasActions } from '../actions';
  import EntityNode from '../components/EntityNode.svelte';
  import FitView from '../components/FitView.svelte';
  import GhostNode from '../components/GhostNode.svelte';
  import TopBar from '../components/TopBar.svelte';
  import UmlEdge from '../components/UmlEdge.svelte';
  import UmlMarkers from '../components/UmlMarkers.svelte';
  import type { XY } from '../graph';
  import type { LayoutPhase } from '../state';
  import type { SourceLocation, UmlModel } from '../../../../src/ir';
  import { graphOf } from './fixtures';

  let {
    model,
    positions = undefined,
    collapsed = [],
    layout = 'ready',
    layoutNote = undefined,
    showTopBar = true,
    fitToken = 0,
    fitOnInit = false,
    height = 420,
    colorMode = 'dark',
    onReveal = () => {},
    onSelect = () => {},
    onToggleCollapsed = () => {},
    onExpandEntity = () => {},
  }: {
    model: UmlModel;
    positions?: Readonly<Record<string, XY>> | undefined;
    collapsed?: readonly string[];
    layout?: LayoutPhase;
    layoutNote?: string | undefined;
    showTopBar?: boolean;
    /** Bumped to make <FitView> frame the graph; 0 leaves the viewport alone. */
    fitToken?: number;
    fitOnInit?: boolean;
    height?: number;
    colorMode?: 'dark' | 'light';
    onReveal?: (location: SourceLocation) => void;
    onSelect?: (entityId: string) => void;
    onToggleCollapsed?: (entityId: string) => void;
    onExpandEntity?: (entityId: string) => void;
  } = $props();

  // The collapsed set is state, not a prop read: the whole point of the harness
  // is that a click can change it. `untrack` says "seed once" out loud — the
  // same thing App.svelte does with the persisted state it restores.
  let collapsedIds = $state<string[]>(untrack(() => [...collapsed]));

  const graph = $derived(graphOf(model, { collapsed: collapsedIds, ...(positions ? { positions } : {}) }));

  let nodes = $state.raw<Node[]>([]);
  let edges = $state.raw<Edge[]>([]);

  const nodeTypes: NodeTypes = {
    entity: EntityNode as NodeTypes[string],
    ghost: GhostNode as NodeTypes[string],
  };
  const edgeTypes: EdgeTypes = { uml: UmlEdge as EdgeTypes[string] };

  setCanvasActions({
    reveal: (location) => onReveal(location),
    select: (entityId) => onSelect(entityId),
    toggleCollapsed: (entityId) => {
      collapsedIds = collapsedIds.includes(entityId)
        ? collapsedIds.filter((id) => id !== entityId)
        : [...collapsedIds, entityId];
      onToggleCollapsed(entityId);
    },
    expandEntity: (entityId) => onExpandEntity(entityId),
    // The class view never offers it; the sequence harness
    // (./SequenceStory.svelte) is where `expandCall` is exercised.
    expandCall: () => {},
  });

  // Same shape as App.svelte's seeding effect, including the per-element spread:
  // svelte-flow mutates what it is handed, and `graph` is derived state.
  $effect(() => {
    const current = graph;
    nodes = current.nodes.map((node) => ({ ...node, position: { ...node.position } }));
    edges = current.edges.map((edge) => ({ ...edge }));
  });
</script>

<div class="flex flex-col" style="height: {height}px" data-testid="canvas-story">
  {#if showTopBar}
    <TopBar summary={graph.summary} {layout} {layoutNote} />
  {/if}

  <main class="relative min-h-0 flex-1">
    <UmlMarkers />

    {#if graph.nodes.length === 0}
      <p class="p-4 text-muted-foreground">Waiting for a model from the extension…</p>
    {:else}
      <SvelteFlow
        bind:nodes
        bind:edges
        {nodeTypes}
        {edgeTypes}
        {colorMode}
        fitView={fitOnInit}
        minZoom={0.1}
        maxZoom={2.5}
        nodesDraggable={true}
        proOptions={{ hideAttribution: true }}
      >
        <Background />
        <Controls showLock={false} />
        <FitView token={fitToken} />
      </SvelteFlow>

      {#if layout === 'laying-out'}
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
</div>
