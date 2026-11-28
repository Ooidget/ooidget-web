<!--
  <oo-widget> in Vue 3. Tell the compiler the tag is a custom element (vite.config.js):

    vue({ template: { compilerOptions: { isCustomElement: (tag) => tag === "oo-widget" } } })

  `.prop` sets a property rather than an attribute; `@change` listens to the element's event.
-->
<script setup>
import { define } from "@ooidget/web/element";
import bundle from "../toggle.bundle.json";

define();

const props = defineProps({ label: String, on: Boolean });
const emit = defineEmits(["toggle", "command"]);
</script>

<template>
  <oo-widget
    :bundle.prop="bundle"
    :state.prop="{ label: props.label, on: props.on }"
    name="toggle"
    scale="2"
    @change="emit('toggle', $event.detail.on)"
    @command="emit('command', $event.detail)"
  />
</template>
