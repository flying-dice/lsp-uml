<!--
  The UML arrowheads.

  svelte-flow takes `markerEnd` as an `url(#id)` string and looks the id up in
  the document, so the markers only have to *exist* somewhere on the page —
  this zero-sized SVG is where. Two shapes cover the four relationship kinds,
  because UML encodes the other axis in the line, not the head:

  | relationship   | head            | line   |
  | -------------- | --------------- | ------ |
  | inheritance    | hollow triangle | solid  |
  | implementation | hollow triangle | dashed |
  | association    | open arrow      | solid  |
  | dependency     | open arrow      | dashed |

  The dashes come from `edgeStyle()` in graph.ts; the heads come from here.

  Colours are theme variables rather than literals, and the *fill* of the hollow
  triangle is the canvas background rather than `none`: a see-through head sits
  on top of the line it terminates and reads as a solid arrow.

  The stroke fallback is not decoration. A marker's contents resolve custom
  properties against the marker element's own place in the DOM, not against the
  path that references it — and this `<svg>` is a sibling of `.svelte-flow`, not
  a descendant, so `--xy-edge-stroke` (which svelte-flow defines on
  `.svelte-flow`) is simply not in scope here. Without the fallback the stroke
  is invalid, resolves to `none`, and every arrowhead silently disappears while
  the marker element itself still exists — which is exactly the shape of bug a
  "does the marker resolve?" assertion would miss. `--color-muted-foreground` is
  a Tailwind `@theme` token and therefore lives on `:root`, where this element
  can see it.
-->
<svg class="uml-markers" width="0" height="0" aria-hidden="true" focusable="false">
  <defs>
    <marker
      id="uml-triangle"
      viewBox="0 0 14 12"
      refX="13"
      refY="6"
      markerWidth="14"
      markerHeight="12"
      markerUnits="userSpaceOnUse"
      orient="auto-start-reverse"
    >
      <path
        d="M 1 1 L 13 6 L 1 11 Z"
        fill="var(--color-background)"
        stroke="var(--xy-edge-stroke, var(--color-muted-foreground, #9d9d9d))"
        stroke-width="1.25"
        stroke-linejoin="miter"
      />
    </marker>

    <marker
      id="uml-open-arrow"
      viewBox="0 0 12 12"
      refX="11"
      refY="6"
      markerWidth="12"
      markerHeight="12"
      markerUnits="userSpaceOnUse"
      orient="auto-start-reverse"
    >
      <path
        d="M 2 1 L 11 6 L 2 11"
        fill="none"
        stroke="var(--xy-edge-stroke, var(--color-muted-foreground, #9d9d9d))"
        stroke-width="1.25"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </marker>
  </defs>
</svg>

<style>
  .uml-markers {
    position: absolute;
    width: 0;
    height: 0;
    overflow: hidden;
  }
</style>
