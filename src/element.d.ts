// Types for <oo-widget>, and its place in each framework's JSX or template checker.

export interface OoBundle {
  components: Record<string, unknown>;
  styles?: Record<string, unknown>;
  root?: string;
}

export interface OoCommand {
  method: string;
  params: unknown;
  from: string;
}

export interface OoWidgetEventMap extends HTMLElementEventMap {
  change: CustomEvent<Record<string, unknown>>;
  command: CustomEvent<OoCommand>;
  load: CustomEvent<null>;
  error: CustomEvent<Error>;
}

export declare class OoWidget extends HTMLElement {
  bundle: OoBundle | null;
  state: Record<string, unknown> | null;
  call(method: string, args?: unknown): void;
  describe(): unknown;
  test(): { passed: number; failed: { name: string; error: string }[] } | null;
  addEventListener<K extends keyof OoWidgetEventMap>(type: K, listener: (this: OoWidget, e: OoWidgetEventMap[K]) => unknown, options?: boolean | AddEventListenerOptions): void;
  addEventListener(type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions): void;
}

export declare function define(tag?: string): void;

/** What every framework below lets you write on the element. */
interface OoWidgetAttributes {
  src?: string;
  name?: string;
  scale?: number | string;
  fit?: boolean;
}

declare global {
  interface HTMLElementTagNameMap {
    "oo-widget": OoWidget;
  }
  // React 19 and Twist
  namespace React.JSX {
    interface IntrinsicElements {
      "oo-widget": OoWidgetAttributes & { ref?: unknown; bundle?: OoBundle; state?: Record<string, unknown>; class?: string; className?: string; style?: unknown };
    }
  }
  // Svelte 5
  namespace svelteHTML {
    interface IntrinsicElements {
      "oo-widget": OoWidgetAttributes & { bundle?: OoBundle; state?: Record<string, unknown>; onchange?: (e: CustomEvent) => void; oncommand?: (e: CustomEvent<OoCommand>) => void };
    }
  }
}
