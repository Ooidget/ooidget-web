// <oo-widget> in a Twist page (a Sluurp app). Twist renders the element like any other; a ref sets its
// properties and listens to its events, which works whatever a JSX runtime does with unknown props.

import { useEffect, useRef } from "react";
import { define, type OoWidget } from "@ooidget/web/element";
import bundle from "../toggle.bundle.json" with { type: "json" };

define();

export default function Toggle({ label = "Loop", on = false, onToggle }: { label?: string; on?: boolean; onToggle?: (on: boolean) => void }) {
  const ref = useRef<OoWidget>(null);

  useEffect(() => {
    const el = ref.current!;
    el.bundle = bundle;
    const changed = (e: CustomEvent) => onToggle?.(e.detail.on);
    el.addEventListener("change", changed as EventListener);
    return () => el.removeEventListener("change", changed as EventListener);
  }, [onToggle]);

  useEffect(() => {
    if (ref.current) ref.current.state = { label, on };
  }, [label, on]);

  return <oo-widget ref={ref} name="toggle" scale="2" />;
}
