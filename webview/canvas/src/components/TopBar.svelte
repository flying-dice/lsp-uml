<!--
  The canvas chrome: what is on screen, and what the harvest could not see.

  The completeness caveat is not decoration. decisions/07-phased-harvest-strategy
  and features/graceful-degradation.feature both insist that a diagram built from
  incomplete data says so rather than reading as the whole truth — the PlantUML
  renderer does it with a `PARTIAL_DATA` note block
  (src/render/plantuml/emit.ts:438-468), and this is the canvas's equivalent.
-->
<script lang="ts">
  import { Badge } from '../lib/components/ui/badge';
  import type { GraphSummary } from '../graph';

  let { summary }: { summary: GraphSummary } = $props();

  const caveats = $derived(
    [
      summary.partialEntities > 0
        ? `${summary.partialEntities} of ${summary.entities} types are partially harvested`
        : undefined,
      summary.droppedEdges > 0
        ? `${summary.droppedEdges} relationship${summary.droppedEdges === 1 ? '' : 's'} point outside this scope and are not drawn`
        : undefined,
      ...summary.notes,
    ].filter((note): note is string => note !== undefined),
  );
</script>

<header
  class="flex shrink-0 flex-wrap items-center gap-2 border-b border-border bg-muted px-3 py-1.5"
>
  <Badge variant="outline">{summary.entities} types</Badge>
  <Badge variant="outline">{summary.relationships} relationships</Badge>

  {#if caveats.length > 0}
    <Badge variant="warning" title={caveats.join('\n')}>
      {caveats.length} caveat{caveats.length === 1 ? '' : 's'}
    </Badge>
    <span class="min-w-0 flex-1 truncate text-[11px] text-muted-foreground" title={caveats.join('\n')}>
      {caveats[0]}
    </span>
  {/if}
</header>
