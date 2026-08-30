<!--
  The UML class box.

  Three compartments' worth of UML in a svelte-flow node: a stereotype+name
  header, a rule, and a members compartment with a visibility glyph, a
  kind glyph, the member name and whatever signature text the language server
  gave us. Static members are underlined and abstract ones italic, per UML.

  The component is deliberately logic-thin (docs/11-canvas-architecture.md): the
  member rows, the truncation, the sizes and the "what is partial" sentences are
  all computed in `graph.ts` and arrive as plain data, which is what makes them
  testable under vitest. What is left here is markup and four click handlers,
  each of which delegates to the context object from `actions.ts`.

  Every handler calls `stopPropagation`, because svelte-flow's own node-click
  handler sits on the wrapper: without it, clicking "collapse" would also fire
  "go to source" for the whole entity.
-->
<script lang="ts">
  import { Handle, Position, type NodeProps } from '@xyflow/svelte';

  import { Badge } from '../lib/components/ui/badge';
  import {
    KIND_STEREOTYPES,
    MEMBER_GLYPHS,
    VISIBILITY_GLYPHS,
    VISIBILITY_TITLES,
    getCanvasActions,
  } from '../actions';
  import { memberDetailSuffix, memberLine } from '../graph';
  import type { CanvasMember, EntityNodeData } from '../graph';
  // The node's dimensions come from ./nodeGeometry.ts rather than from Tailwind
  // arbitrary values, because elk is told the same numbers before this ever
  // renders and ./exportSvg.ts draws from them too — three consumers, one table.
  import { COMPARTMENT_TOP_PAD, HEADER_HEIGHT, MEMBER_ROW_HEIGHT } from '../nodeGeometry';

  let { data, selected }: NodeProps & { data: EntityNodeData } = $props();

  const actions = getCanvasActions();

  const stereotype = $derived(KIND_STEREOTYPES[data.kind] ?? '');
  const hidden = $derived(data.memberCount - data.visibleMembers);

  function onHeader(event: MouseEvent): void {
    event.stopPropagation();
    actions.select(data.entityId);
    actions.reveal(data.location);
  }

  function onMember(event: MouseEvent, member: CanvasMember): void {
    event.stopPropagation();
    actions.select(data.entityId);
    actions.reveal(member.location);
  }

  function onToggle(event: MouseEvent): void {
    event.stopPropagation();
    actions.toggleCollapsed(data.entityId);
  }

  function onExpand(event: MouseEvent): void {
    event.stopPropagation();
    actions.expandEntity(data.entityId);
  }
</script>

<!--
  Four source and four target handles, all invisible: the canvas does not
  support drawing connections, but an edge still needs somewhere to leave from
  and arrive at, and `chooseHandles` (graph.ts) picks the pair that makes the
  shortest, most readable run once elk has placed the boxes.
-->
{#each [['top', Position.Top], ['bottom', Position.Bottom], ['left', Position.Left], ['right', Position.Right]] as const as [name, position] (name)}
  <Handle type="source" id="s-{name}" {position} class="!opacity-0" />
  <Handle type="target" id="t-{name}" {position} class="!opacity-0" />
{/each}

<div
  class="uml-node flex flex-col overflow-hidden rounded-[var(--radius-vscode)] border bg-card text-card-foreground shadow-sm"
  class:border-border={!selected}
  class:border-accent={selected}
  class:ring-1={selected}
  style="width: {data.width}px; height: {data.height}px"
  data-entity-id={data.entityId}
  data-kind={data.kind}
  data-collapsed={data.collapsed}
>
  <!-- Header: stereotype, name, kind, and the two node actions. -->
  <div
    class="uml-header flex shrink-0 items-center gap-1.5 px-2"
    style="height: {HEADER_HEIGHT}px"
    role="button"
    tabindex="0"
    title={`${data.qualifiedName}\nClick to open the declaration`}
    onclick={onHeader}
    onkeydown={(event) => {
      if (event.key === 'Enter') {
        onHeader(event as unknown as MouseEvent);
      }
    }}
  >
    <button
      type="button"
      class="uml-toggle shrink-0 rounded px-1 text-[10px] leading-none text-muted-foreground hover:text-foreground"
      title={data.collapsed ? 'Show members' : 'Hide members'}
      aria-label={data.collapsed ? 'Show members' : 'Hide members'}
      aria-expanded={!data.collapsed}
      onclick={onToggle}
    >
      {data.collapsed ? '▸' : '▾'}
    </button>

    <span class="flex min-w-0 flex-col leading-tight">
      {#if stereotype !== ''}
        <span class="truncate text-[9px] tracking-wide text-muted-foreground">{stereotype}</span>
      {/if}
      <span
        class="uml-name truncate text-[12px] font-semibold"
        class:italic={data.kind === 'interface'}>{data.name}</span
      >
    </span>

    <span class="ml-auto flex shrink-0 items-center gap-1">
      {#if data.partial}
        <Badge variant="warning" title={data.partialReasons.join('\n')}>partial</Badge>
      {/if}
      <button
        type="button"
        class="uml-expand rounded border border-border px-1 py-0.5 text-[9px] leading-none text-muted-foreground hover:border-accent hover:text-accent"
        title="Expand Related Types — harvest this type's file and merge what it finds"
        aria-label="Expand Related Types"
        onclick={onExpand}
      >
        ＋
      </button>
    </span>
  </div>

  {#if !data.collapsed}
    <!-- The compartment rule: a real UML separator, not a gap. -->
    <div class="uml-separator h-px shrink-0 bg-border"></div>

    <div
      class="uml-members flex flex-col overflow-hidden"
      style="padding-top: {COMPARTMENT_TOP_PAD}px; padding-bottom: {COMPARTMENT_TOP_PAD}px"
    >
      {#each data.members as member (member.name + member.location.range.start.line)}
        <button
          type="button"
          class="uml-member flex w-full shrink-0 items-center gap-1 px-2 text-left text-[11px] hover:bg-muted"
          style="height: {MEMBER_ROW_HEIGHT}px"
          data-member={member.name}
          title={`${memberLine(member)}\n${VISIBILITY_TITLES[member.visibility] ?? ''}\nClick to open the declaration`}
          onclick={(event) => onMember(event, member)}
        >
          <span class="uml-visibility w-[7px] shrink-0 text-center text-muted-foreground"
            >{VISIBILITY_GLYPHS[member.visibility] ?? ''}</span
          >
          <span class="uml-member-kind w-[9px] shrink-0 text-center text-muted-foreground"
            >{MEMBER_GLYPHS[member.kind] ?? '•'}</span
          >
          <!--
            Name and signature truncate as ONE run, so a long signature eats
            the ellipsis and the member name stays readable — and so the visible
            text is a prefix of the `title` above, which carries it in full.
            Two sibling `truncate` spans clipped independently and could show
            `checkout…(member: Mem…`, which is a prefix of nothing.
          -->
          <span class="truncate">
            <span
              class="uml-member-name"
              class:underline={member.isStatic}
              class:italic={member.isAbstract}>{member.name}</span
            ><span class="uml-member-detail text-muted-foreground"
              >{memberDetailSuffix(member)}</span
            >
          </span>
        </button>
      {/each}

      {#if hidden > 0}
        <span
          class="flex shrink-0 items-center px-2 text-[11px] text-muted-foreground"
          style="height: {MEMBER_ROW_HEIGHT}px"
        >
          + {hidden} more
        </span>
      {/if}

      {#if data.members.length === 0}
        <span
          class="flex shrink-0 items-center px-2 text-[11px] text-muted-foreground"
          style="height: {MEMBER_ROW_HEIGHT}px"
        >
          {data.partialReasons.length > 0 ? 'no members harvested' : 'no members'}
        </span>
      {/if}
    </div>
  {/if}
</div>
