<!--
  One message of a sequence diagram.

  Geometrically the simplest edge in the app: a straight horizontal run between
  two anchors on two stems, or — when the caller calls itself — a loop out to
  the right and back. `sourceX`/`sourceY`/`targetX`/`targetY` arrive already in
  flow coordinates from the invisible handles `LifelineNode.svelte` renders, so
  there is no geometry to invent here.

  ## Why the label is always on

  The opposite of `UmlEdge.svelte`, deliberately. A class diagram encodes the
  relationship in the arrowhead and has eighty edges; a sequence diagram
  encodes *nothing* in the arrowhead — the message name is the content — and has
  as many messages as a human will read. So the number and the name are painted,
  the way PlantUML's `autonumber` paints them.

  ## The two markers, drawn rather than inferred

  `decisions/08` put `recursion` and `truncated` in the data precisely so a
  renderer would not have to guess:

  - **recursion** — the self-message is annotated «recursive». It is drawn once
    and never expanded, and saying so is the difference between "this is all of
    it" and "we stopped".
  - **truncated** — the arrow is drawn in full, and a `＋` affordance beside it
    asks the host to go and look
    (features/generate-sequence-diagram.feature, "Expanding depth from within
    the diagram"). The affordance deliberately does *not* claim how many calls
    are hidden: the walk never looked, and a made-up number is exactly the
    dishonesty this codebase keeps refusing.
-->
<script lang="ts">
  import { BaseEdge, EdgeLabel, type EdgeProps } from '@xyflow/svelte';

  import { getCanvasActions } from '../actions';
  import { SELF_LOOP_WIDTH } from '../sequenceLayout';
  import type { MessageEdgeData } from '../sequenceLayout';

  let {
    id,
    data,
    interactionWidth,
    sourceX,
    sourceY,
    targetX,
    targetY,
  }: EdgeProps & { data: MessageEdgeData } = $props();

  const actions = getCanvasActions();

  const isSelf = $derived(data.direction === 'self');

  const path = $derived(
    isSelf
      ? // Out to the right, down a row, and back to the same stem.
        `M ${sourceX} ${sourceY} L ${sourceX + SELF_LOOP_WIDTH} ${sourceY} ` +
        `L ${sourceX + SELF_LOOP_WIDTH} ${targetY} L ${targetX} ${targetY}`
      : `M ${sourceX} ${sourceY} L ${targetX} ${targetY}`,
  );

  /**
   * A self-message has no midpoint to sit on. The middle of a loop is the stem
   * it left from, which is exactly where the activation bar is drawn, so
   * centring the label there buried it under the bar and clipped it
   * (boards/project-backlog/33). `sequenceLayout.ts` parks it past the loop
   * instead and widens the column gap to hold it, and `data.labelDx` is that
   * answer — this component still decides nothing.
   *
   * Every other label keeps the midpoint of the two *measured* handles. The
   * layout agrees with that to within half a pixel, and preferring its number
   * would only introduce a second opinion about the same point.
   */
  const labelX = $derived(isSelf ? sourceX + data.labelDx : (sourceX + targetX) / 2);
  const labelY = $derived(isSelf ? (sourceY + targetY) / 2 : sourceY - 11);

  /** Where clicking the message takes you: the call site, else the declaration. */
  const revealTarget = $derived(data.callSite ?? data.targetLocation);

  const truncated = $derived(data.marker === 'truncated');
  const recursive = $derived(data.marker === 'recursion');
  /**
   * An external callee cannot usefully be expanded.
   *
   * It usually *has* a location — `lib.es5.d.ts` line 900 — so "no location" is
   * not the test. The test is that it is outside the workspace: a declaration
   * file has no bodies, so the walk would spend a provider round trip to learn
   * nothing, and a button that always does nothing is worse than one that says
   * why it is disabled.
   */
  const expandable = $derived(truncated && !data.toExternal && data.targetLocation !== undefined);

  const title = $derived(
    [
      `${data.number}. ${data.qualifiedLabel}()`,
      recursive ? 'Recursive call — drawn once and not expanded.' : undefined,
      truncated
        ? `Depth limit ${data.maxDepth} reached — calls made by ${data.label}() are not shown.`
        : undefined,
      revealTarget === undefined ? undefined : 'Click to open the call site',
    ]
      .filter((line): line is string => line !== undefined)
      .join('\n'),
  );

  function onReveal(event: MouseEvent): void {
    event.stopPropagation();
    if (revealTarget !== undefined) {
      actions.reveal(revealTarget);
    }
  }

  function onExpand(event: MouseEvent): void {
    event.stopPropagation();
    if (data.targetLocation !== undefined) {
      actions.expandCall(data.toNodeId, data.targetLocation);
    }
  }
</script>

<BaseEdge
  {id}
  {path}
  {interactionWidth}
  markerEnd="url(#seq-arrow)"
  style={truncated ? 'stroke-dasharray: 7 4;' : ''}
/>

<!--
  A self-message's box is pinned to the width the layout reserved for it, and
  the content inside is `w-fit` and therefore left-aligned in it. `EdgeLabel`
  centres on `x`: without the pin, the box would be as wide as the text really
  measured, and since the estimate deliberately errs generous, the label would
  drift *left* of the slot — back towards the activation bar the slot exists to
  clear. Left-aligning in a reserved box makes a wide estimate leave air on the
  right, which is the harmless direction.
-->
<EdgeLabel
  x={labelX}
  y={labelY}
  width={isSelf ? data.labelWidth : undefined}
  class="seq-message-label"
>
  <span
    class="pointer-events-auto flex items-center gap-1 whitespace-nowrap rounded-[var(--radius-vscode)] bg-background/85 px-1 text-[11px] leading-tight"
    class:w-fit={isSelf}
    data-message={id}
    data-marker={data.marker ?? ''}
  >
    <button
      type="button"
      class="seq-message flex items-center gap-1 rounded px-0.5 text-foreground hover:text-accent"
      data-message-number={data.number}
      {title}
      onclick={onReveal}
    >
      <span class="seq-number text-muted-foreground">{data.number}</span>
      <span class="seq-label font-medium">{data.label}()</span>
      {#if data.toExternal}
        <span class="seq-external text-[9px] text-muted-foreground">«external»</span>
      {/if}
    </button>

    {#if recursive}
      <span class="seq-recursive text-[9px] italic text-muted-foreground">«recursive»</span>
    {/if}

    {#if truncated}
      <button
        type="button"
        class="seq-expand rounded border border-border px-1 text-[9px] leading-none text-muted-foreground hover:border-accent hover:text-accent disabled:opacity-50"
        disabled={!expandable}
        aria-label={`Expand ${data.qualifiedLabel} — its calls are not shown`}
        title={expandable
          ? `Depth limit ${data.maxDepth} reached — calls made by ${data.label}() are not shown. Click to harvest them.`
          : `Depth limit ${data.maxDepth} reached, and ${data.label}() is outside the workspace, so there is nothing to harvest.`}
        onclick={onExpand}
      >
        ＋ expand
      </button>
    {/if}
  </span>
</EdgeLabel>
