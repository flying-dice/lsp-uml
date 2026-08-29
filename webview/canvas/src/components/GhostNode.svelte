<!--
  An `<<external>>` stub.

  A relationship endpoint the harvest never got to: `UmlRelationship` is
  explicitly allowed to point outside `model.entities` (src/ir/model.ts:140-145),
  and card 09 dropped those edges entirely. Dropping them hides the most useful
  thing on the diagram — the edge of what we know — so they are drawn instead,
  in the same `<<external>>` vocabulary the PlantUML emitter already uses, with
  a dashed border to say "this box is a stub, not a harvested type".

  It is still fully interactive: the id is a well-formed `<uri>#<qualifiedName>`,
  so clicking opens the file it names, and "Expand Related Types" harvests that
  file and turns the stub into a real node. That is how the diagram grows.
-->
<script lang="ts">
  import { Handle, Position, type NodeProps } from '@xyflow/svelte';

  import { getCanvasActions } from '../actions';
  import type { GhostNodeData } from '../graph';

  let { data, selected }: NodeProps & { data: GhostNodeData } = $props();

  const actions = getCanvasActions();

  /** No harvested location — the file is known, the line is not. */
  const location = $derived({
    uri: data.uri,
    range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
  });

  function onOpen(event: MouseEvent): void {
    event.stopPropagation();
    actions.select(data.entityId);
    actions.reveal(location);
  }

  function onExpand(event: MouseEvent): void {
    event.stopPropagation();
    actions.expandEntity(data.entityId);
  }
</script>

{#each [['top', Position.Top], ['bottom', Position.Bottom], ['left', Position.Left], ['right', Position.Right]] as const as [name, position] (name)}
  <Handle type="source" id="s-{name}" {position} class="!opacity-0" />
  <Handle type="target" id="t-{name}" {position} class="!opacity-0" />
{/each}

<div
  class="uml-ghost flex flex-col justify-center gap-0.5 rounded-[var(--radius-vscode)] border border-dashed bg-transparent px-2 text-muted-foreground"
  class:border-border={!selected}
  class:border-accent={selected}
  style="width: {data.width}px; height: {data.height}px"
  data-entity-id={data.entityId}
  data-external="true"
>
  <span class="text-[9px] tracking-wide">«external»</span>
  <span class="flex items-center gap-1">
    <button
      type="button"
      class="min-w-0 truncate text-left text-[12px] font-medium italic hover:text-foreground"
      title={`${data.qualifiedName}\nNot harvested — click to open ${data.uri}`}
      onclick={onOpen}>{data.name}</button
    >
    <button
      type="button"
      class="uml-expand ml-auto shrink-0 rounded border border-border px-1 py-0.5 text-[9px] leading-none hover:border-accent hover:text-accent"
      title="Expand Related Types — harvest this type's file and merge what it finds"
      aria-label="Expand Related Types"
      onclick={onExpand}>＋</button
    >
  </span>
</div>
