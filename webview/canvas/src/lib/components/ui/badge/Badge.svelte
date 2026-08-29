<!--
  shadcn-svelte `Badge`, vendored (decision 04: "components are copied into the
  repo, no runtime dep to fight"). Trimmed to the three variants the canvas
  actually uses, and its colours come from the VS Code theme tokens defined in
  src/app.css rather than shadcn's default palette.
-->
<script lang="ts">
  import type { Snippet } from 'svelte';

  import { cn } from '../../../utils';

  type Variant = 'default' | 'secondary' | 'outline' | 'warning';

  let {
    variant = 'default',
    class: className = '',
    title,
    children,
  }: {
    variant?: Variant;
    class?: string;
    title?: string;
    children?: Snippet;
  } = $props();

  const VARIANTS: Record<Variant, string> = {
    default: 'bg-primary text-primary-foreground',
    secondary: 'bg-secondary text-secondary-foreground',
    outline: 'border border-border text-muted-foreground',
    warning: 'border border-warning text-warning',
  };
</script>

<span
  {title}
  class={cn(
    'inline-flex items-center gap-1 rounded-[var(--radius-vscode)] px-1.5 py-0.5 text-[11px] leading-none font-medium whitespace-nowrap',
    VARIANTS[variant],
    className,
  )}
>
  {@render children?.()}
</span>
