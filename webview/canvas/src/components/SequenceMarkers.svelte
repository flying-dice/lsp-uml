<!--
  The sequence-message arrowhead.

  A separate zero-sized `<svg>` from `UmlMarkers.svelte` rather than two more
  entries in it: a class diagram's four heads encode *relationship kind*, and a
  sequence message has no kind — it has one head, filled and solid, which is the
  UML convention for a synchronous call. Keeping them apart means the class
  view's marker table stays exactly the table its doc comment describes.

  The stroke and fill fallbacks are load-bearing for the reason
  `UmlMarkers.svelte` documents at length: a marker's contents resolve custom
  properties against the marker element's own place in the DOM, not against the
  path that references it, and this `<svg>` is a sibling of `.svelte-flow` — so
  `--xy-edge-stroke` is simply not in scope. Without the fallback the fill is
  invalid, resolves to `none`, and every arrowhead silently disappears while the
  marker element still exists. `--color-muted-foreground` is a Tailwind `@theme`
  token and therefore lives on `:root`, where this element can see it.
-->
<svg class="seq-markers" width="0" height="0" aria-hidden="true" focusable="false">
  <defs>
    <marker
      id="seq-arrow"
      viewBox="0 0 12 12"
      refX="11"
      refY="6"
      markerWidth="11"
      markerHeight="11"
      markerUnits="userSpaceOnUse"
      orient="auto-start-reverse"
    >
      <path
        d="M 1 1.5 L 11 6 L 1 10.5 Z"
        fill="var(--xy-edge-stroke, var(--color-muted-foreground, #9d9d9d))"
        stroke="none"
      />
    </marker>
  </defs>
</svg>

<style>
  .seq-markers {
    position: absolute;
    width: 0;
    height: 0;
    overflow: hidden;
  }
</style>
