<!--
  A UML relationship.

  Geometrically this is svelte-flow's built-in `smoothstep` edge — same
  `getSmoothStepPath`, same `BaseEdge` — and the arrowhead and dashes arrive as
  plain `markerEnd`/`style` from `graph.ts`. The only thing this component adds
  is *when the label is drawn*: on hover or selection, never permanently.

  That is a deliberate call. A thirty-type class diagram has eighty edges, and
  eighty always-on "implements"/"uses" labels bury the picture they are meant to
  annotate — while UML already encodes the relationship in the arrowhead and the
  line. The word is the fallback for "which arrowhead was that again", so it
  appears when the user asks for it by pointing at the edge.
-->
<script lang="ts">
  import { BaseEdge, EdgeLabel, getSmoothStepPath, type EdgeProps } from '@xyflow/svelte';

  let {
    id,
    interactionWidth,
    label,
    labelStyle,
    style,
    markerEnd,
    markerStart,
    selected,
    sourcePosition,
    sourceX,
    sourceY,
    targetPosition,
    targetX,
    targetY,
  }: EdgeProps = $props();

  let hovered = $state(false);

  let [path, labelX, labelY] = $derived(
    getSmoothStepPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition }),
  );

  const showLabel = $derived((selected === true || hovered) && typeof label === 'string' && label !== '');
</script>

<BaseEdge
  {id}
  {path}
  {markerStart}
  {markerEnd}
  {interactionWidth}
  {style}
  onpointerenter={() => (hovered = true)}
  onpointerleave={() => (hovered = false)}
/>

{#if showLabel}
  <EdgeLabel x={labelX} y={labelY} style={labelStyle} class="uml-edge-label">{label}</EdgeLabel>
{/if}
