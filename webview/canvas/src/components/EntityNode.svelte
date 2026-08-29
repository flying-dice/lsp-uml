<!--
  The placeholder entity node: name, kind badge, member count, and a "partial"
  badge when the harvest could not finish an axis of this entity.

  Card 09 scope only. Card 10 turns this into the real UML class shape —
  compartments, members with visibility markers, expand/collapse
  (features/canvas-interaction.feature) — which is exactly why the node is
  already a custom component rather than a built-in `default` node: swapping the
  body out later touches this file and nothing else.
-->
<script lang="ts">
  import { Handle, Position, type NodeProps } from '@xyflow/svelte';

  import { Badge } from '../lib/components/ui/badge';
  import { NODE_WIDTH } from '../graph';
  import type { EntityNodeData } from '../graph';

  let { data, selected }: NodeProps & { data: EntityNodeData } = $props();
</script>

<!--
  Handles are what svelte-flow anchors edges to. They are invisible here
  (`!opacity-0`) because this scaffold does not support drawing connections —
  an edge still needs a source and a target to route between.
-->
<Handle type="target" position={Position.Top} class="!opacity-0" />

<div
  class="flex flex-col gap-1 rounded-[var(--radius-vscode)] border bg-card px-3 py-2 text-card-foreground shadow-sm"
  class:border-border={!selected}
  class:border-accent={selected}
  style="width: {NODE_WIDTH}px"
>
  <div class="flex items-center justify-between gap-2">
    <span class="truncate font-medium" title={data.qualifiedName}>{data.name}</span>
    <Badge variant="secondary">{data.kind}</Badge>
  </div>
  <div class="flex items-center gap-1.5 text-[11px] text-muted-foreground">
    <span>{data.memberCount} {data.memberCount === 1 ? 'member' : 'members'}</span>
    {#if data.partial}
      <Badge variant="warning" title="The harvest could not complete every axis for this type">
        partial
      </Badge>
    {/if}
  </div>
</div>

<Handle type="source" position={Position.Bottom} class="!opacity-0" />
