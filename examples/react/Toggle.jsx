// <oo-widget> in React 19. React 19 sets properties on custom elements and listens to their events by name: `onchange`
// and `oncommand`, lower case as the events are named. (React 18 passed everything as attributes; there, use a ref to
// set `bundle` and `state` and addEventListener for the events.) check.html runs this pattern from a CDN.

import { define } from "@ooidget/web/element";
import bundle from "../toggle.bundle.json";

define();

export function Toggle({ label, on, onToggle, onCommand }) {
  return (
    <oo-widget
      bundle={bundle}
      name="toggle"
      scale="2"
      state={{ label, on }}
      onchange={(e) => onToggle?.(e.detail.on)}
      oncommand={(e) => onCommand?.(e.detail)}
    />
  );
}
