<!--
  The sequence view's story harness — a miniature of `App.svelte`'s sequence
  branch, with the bridge taken out.

  The same reasoning as `CanvasStory.svelte`: `LifelineNode` renders svelte-flow
  `<Handle>`s and `MessageEdge` reads the edge context, so neither can be
  mounted on its own — the honest way to show them is inside a real
  `<SvelteFlow>`, which also means every story exercises the same
  `nodeTypes`/`edgeTypes` wiring the webview uses.

  ## Why it takes a graph, not a layout

  So a story cannot drift from what the extension will actually draw. The
  layout is computed here by the very function `state.ts` calls, which means a
  story is a picture of `buildSequenceLayout`'s real output — an arithmetic
  regression shows up as a broken picture, not as a passing story of a
  hand-authored layout.

  The canvas actions arrive as plain callback props, which is what lets a play
  function assert "clicking that arrow asked to reveal *that* call site" and
  "clicking ＋ asked the host to expand *that* callable".
-->
<script lang="ts">
  import { setCanvasActions } from '../actions';
  import SequenceView from '../components/SequenceView.svelte';
  import { buildSequenceLayout } from '../sequenceLayout';
  import type { CallGraph, SourceLocation } from '../../../../src/ir';

  let {
    graph,
    showTopBar = true,
    fitOnInit = true,
    height = 520,
    colorMode = 'dark',
    onReveal = () => {},
    onExpandCall = () => {},
  }: {
    graph: CallGraph;
    showTopBar?: boolean;
    fitOnInit?: boolean;
    height?: number;
    colorMode?: 'dark' | 'light';
    onReveal?: (location: SourceLocation) => void;
    onExpandCall?: (callNodeId: string, location: SourceLocation) => void;
  } = $props();

  const layout = $derived(buildSequenceLayout(graph));

  setCanvasActions({
    reveal: (location) => onReveal(location),
    // The sequence view has no node selection, no collapse and no entity
    // expansion — those are the class view's verbs.
    select: () => {},
    toggleCollapsed: () => {},
    expandEntity: () => {},
    expandCall: (callNodeId, location) => onExpandCall(callNodeId, location),
  });
</script>

<div class="flex flex-col" style="height: {height}px" data-testid="sequence-story">
  <SequenceView {layout} {showTopBar} {colorMode} {fitOnInit} />
</div>
