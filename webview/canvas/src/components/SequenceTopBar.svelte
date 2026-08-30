<!--
  The sequence view's chrome — deliberately the same bar as the class view's.

  Same markup, same `Badge`, same "count on a badge, first sentence in the
  strip, all of them in the tooltip" rule as `TopBar.svelte`, so
  `stories/testing.ts::caveats` reads either one and a user switching between a
  class diagram and a sequence diagram is not switching UI idioms.

  What differs is the *vocabulary*, and it has to: "3 of 10 types are partially
  harvested" says nothing about a call walk, and "2 calls were not followed"
  says nothing about a class diagram. The sentences themselves are computed in
  `sequenceLayout.ts::sequenceCaveats`, which is where they can be tested.

  The standing "static call sites, not observed execution" caveat is always in
  that list — the PlantUML emitter prints the same sentence as a `note across`
  on every sequence diagram, for the reason
  features/generate-sequence-diagram.feature spells out: static call hierarchy
  never sees a condition, so the caveat is never untrue.
-->
<script lang="ts">
  import { Badge } from '../lib/components/ui/badge';
  import type { SequenceSummary } from '../sequenceLayout';
  import { sequenceCaveats } from '../sequenceLayout';

  let { summary }: { summary: SequenceSummary } = $props();

  const caveats = $derived(sequenceCaveats(summary));
</script>

<header
  class="flex shrink-0 flex-wrap items-center gap-2 border-b border-border bg-muted px-3 py-1.5"
>
  <Badge variant="outline">{summary.participants} participants</Badge>
  <Badge variant="outline">{summary.messages} messages</Badge>
  <Badge variant="outline">depth {summary.maxDepth}</Badge>

  {#if caveats.length > 0}
    <Badge variant="warning" title={caveats.join('\n')}>
      {caveats.length} caveat{caveats.length === 1 ? '' : 's'}
    </Badge>
    <span
      class="min-w-0 flex-1 truncate text-[11px] text-muted-foreground"
      title={caveats.join('\n')}
    >
      {caveats[0]}
    </span>
  {/if}
</header>
