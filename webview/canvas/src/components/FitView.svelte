<!--
  Frame the graph once each layout lands.

  `SvelteFlow`'s own `fitView` prop only fires at init, and at init the canvas
  has no nodes — the model arrives over the bridge a beat later, and elk moves
  everything a beat after that. So fitting has to be imperative, and
  `useSvelteFlow()` is only callable from *inside* the flow's context, which is
  why this is a component rather than three lines in App.svelte.

  It fires on a changing `token` rather than on the node array, so a collapse (a
  new array, the same picture) does not yank the viewport around.
-->
<script lang="ts">
  import { useSvelteFlow } from '@xyflow/svelte';

  let { token }: { token: number } = $props();

  const flow = useSvelteFlow();
  let fitted = -1;

  $effect(() => {
    const current = token;
    if (current <= 0 || current === fitted) {
      return;
    }
    fitted = current;
    // One frame of slack: svelte-flow measures nodes after they render, and
    // fitting before it has is fitting to the wrong box.
    const handle = requestAnimationFrame(() => {
      void flow.fitView({ padding: 0.12, duration: 200, maxZoom: 1.1 });
    });
    return () => cancelAnimationFrame(handle);
  });
</script>
