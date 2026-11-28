// <oo-widget> in Solid. `prop:` sets a property rather than an attribute, and `on:` listens to an event by its
// exact name.

import { define } from "@ooidget/web/element";
import bundle from "../toggle.bundle.json";

define();

export function Toggle(props) {
  return (
    <oo-widget
      prop:bundle={bundle}
      prop:state={{ label: props.label, on: props.on }}
      name="toggle"
      scale="2"
      on:change={(e) => props.onToggle?.(e.detail.on)}
      on:command={(e) => props.onCommand?.(e.detail)}
    />
  );
}

// (TypeScript: declare the element for Solid's JSX)
//   declare module "solid-js" { namespace JSX { interface IntrinsicElements { "oo-widget": any } } }
