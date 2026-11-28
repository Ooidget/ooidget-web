<!--
  <oo-widget> in Svelte 5. Svelte sets a custom element's properties when it has them, and `on…` attributes
  listen to its events.
-->
<script>
  import { define } from "@ooidget/web/element";
  import bundle from "../toggle.bundle.json";

  define();

  let { label = "Loop", on = false, ontoggle, oncommand } = $props();
</script>

<oo-widget
  {bundle}
  state={{ label, on }}
  name="toggle"
  scale="2"
  onchange={(e) => ontoggle?.(e.detail.on)}
  oncommand={(e) => oncommand?.(e.detail)}
></oo-widget>
