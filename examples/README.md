# Using Ooidgets in a page or a framework

`<oo-widget>` ([src/element.js](../src/element.js)) is a standard custom element, so the integration is the one every
framework already has for custom elements:

|                                              | Property in                                                                                      | Event out                                                                                                                    |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| `bundle`                                     | `{ components, styles, root? }`; or the `src` attribute, a URL of a bundle or one component file |                                                                                                                              |
| `state`                                      | a patch, checked against the component's props; a refused patch fires `error`                    | `change`: the state after a change made inside the widget (never for a host's own `state =`, so echoing it back cannot loop) |
|                                              |                                                                                                  | `command`: `{ method, params, from }`, an action for the host                                                                |
| `call(method, args)`, `describe()`, `test()` | the component's interface                                                                        | `load`, `error`                                                                                                              |

Attributes: `name` (which component of the bundle), `scale`, `fit`.

| Framework | Example                                                                    | How                                              |
| --------- | -------------------------------------------------------------------------- | ------------------------------------------------ |
| None      | [vanilla.html](vanilla.html)                                               | properties and `addEventListener`                |
| React 19  | [react/Toggle.jsx](react/Toggle.jsx), [react/check.html](react/check.html) | props become properties; `onchange`, `oncommand` |
| Solid     | [solid/Toggle.jsx](solid/Toggle.jsx)                                       | `prop:bundle`, `on:change`                       |
| Vue 3     | [vue/Toggle.vue](vue/Toggle.vue)                                           | `isCustomElement`, `:bundle.prop`, `@change`     |
| Svelte 5  | [svelte/Toggle.svelte](svelte/Toggle.svelte)                               | `{bundle}`, `onchange`                           |
| Angular   | [angular/toggle.component.ts](angular/toggle.component.ts)                 | `CUSTOM_ELEMENTS_SCHEMA`, `[bundle]`, `(change)` |

Checked in a browser: vanilla and React 19 (check.html). The others follow each framework's documented
custom-element support (custom-elements-everywhere.com scores all of them 100%) but have not been built here yet.
Types for TypeScript, React's JSX and Svelte: [src/element.d.ts](../src/element.d.ts).
