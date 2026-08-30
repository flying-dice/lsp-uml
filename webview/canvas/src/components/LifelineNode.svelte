<!--
  One participant of a sequence diagram: the header box, the stem it hangs
  from, and the activation bars showing when it is doing work.

  ## Why the node is the whole column

  A lifeline is not a box with a line under it — it *is* the column. Making the
  node span the whole diagram height means the stem and the activation bars are
  ordinary children of the node and therefore live inside svelte-flow's viewport
  transform, so they pan and zoom with the arrows for free
  (decisions/14-canvas-sequence-layout.md). Drawing them into a separate overlay
  would be a second source of truth about where the column is.

  ## The anchors

  Every message row this participant takes part in gets an invisible `<Handle>`
  at that row's y, and the *message edge* connects two of them. `position` is
  `Position.Top` with an inline `transform: translateX(-50%)` on purpose: with
  that combination svelte-flow's `getHandlePosition` reports exactly
  (node centre-x, the handle's top) — which is the stem, at the row — instead of
  the half-a-handle offset the default `translate(-50%, -50%)` would introduce.
  Arrows landing 2px off the stem is visible at 2.5× zoom.

  All the geometry arrives as plain data from `sequenceLayout.ts`; this
  component computes nothing (docs/11-canvas-architecture.md).
-->
<script lang="ts">
  import { Handle, Position, type NodeProps } from '@xyflow/svelte';

  import { PARTICIPANT_STEREOTYPES, getCanvasActions } from '../actions';
  import type { LifelineNodeData } from '../sequenceLayout';

  let { data }: NodeProps & { data: LifelineNodeData } = $props();

  const actions = getCanvasActions();

  const stereotype = $derived(PARTICIPANT_STEREOTYPES[data.kind] ?? '');
  const title = $derived(
    [
      data.name,
      data.callables.length > 0 ? `Callables: ${data.callables.join(', ')}` : undefined,
      data.location === undefined
        ? 'Outside the workspace — there is no source to open.'
        : 'Click to open the declaration',
    ]
      .filter((line): line is string => line !== undefined)
      .join('\n'),
  );

  function onHeader(event: MouseEvent | KeyboardEvent): void {
    event.stopPropagation();
    if (data.location !== undefined) {
      actions.reveal(data.location);
    }
  }
</script>

{#each data.anchors as anchor (anchor.id)}
  <!--
    Two handles per anchor id — a message needs a source on one lifeline and a
    target on another, and svelte-flow keys them by (node, type, id).
  -->
  <Handle
    type="source"
    id={anchor.id}
    position={Position.Top}
    class="!opacity-0 !pointer-events-none"
    style="top: {anchor.y}px; left: 50%; transform: translateX(-50%);"
  />
  <Handle
    type="target"
    id={anchor.id}
    position={Position.Top}
    class="!opacity-0 !pointer-events-none"
    style="top: {anchor.y}px; left: 50%; transform: translateX(-50%);"
  />
{/each}

<div
  class="seq-lifeline relative"
  style="width: {data.width}px; height: {data.height}px"
  data-lifeline-id={data.lifelineId}
  data-kind={data.kind}
  data-external={data.isExternal}
  data-root={data.isRoot}
>
  <!-- The stem: dashed, behind everything, centred on the column. -->
  <div
    class="seq-stem pointer-events-none absolute w-px border-l border-dashed border-border"
    style="left: 50%; top: {data.headerHeight}px; height: {Math.max(0, data.height - data.headerHeight)}px"
    aria-hidden="true"
  ></div>

  {#each data.activations as activation (activation.id)}
    <!--
      An activation bar. Nested ones step right, exactly as PlantUML nests
      them, so "checkout is still running while find runs" is readable.
    -->
    <div
      class="seq-activation pointer-events-none absolute rounded-[2px] border border-border bg-muted"
      data-activation={activation.nodeId}
      style="left: calc(50% + {activation.offset}px); top: {activation.top}px; height: {activation.height}px; width: 10px; transform: translateX(-50%)"
    ></div>
  {/each}

  <!-- The participant box. -->
  <button
    type="button"
    class="seq-header absolute inset-x-0 top-0 flex flex-col items-center justify-center gap-0 overflow-hidden rounded-[var(--radius-vscode)] border bg-card px-2 text-card-foreground shadow-sm hover:border-accent"
    class:border-border={!data.isRoot}
    class:border-accent={data.isRoot}
    class:ring-1={data.isRoot}
    style="height: {data.headerHeight}px"
    {title}
    onclick={onHeader}
  >
    {#if stereotype !== ''}
      <span class="seq-stereotype truncate text-[9px] tracking-wide text-muted-foreground"
        >{stereotype}</span
      >
    {/if}
    <span class="seq-name max-w-full truncate text-[12px] font-semibold">{data.name}</span>
  </button>
</div>
