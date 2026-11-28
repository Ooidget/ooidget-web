// <oo-widget>: an Ooidget as a standard custom element, so plain HTML, React, Solid, Vue, Svelte, Angular and Twist
// all use it as they use any element. Data in through properties (and attributes for the simple cases), data out
// through DOM events. Nothing framework-specific lives here: the custom-elements contract is the integration.
//
//   import { define } from "@ooidget/web/element";
//   define();                                         // registers <oo-widget> (once; a second call is harmless)
//
//   <oo-widget src="/widgets/transport.json" name="fl_transport" scale="2"></oo-widget>
//   el.bundle = { components, styles };               // or a bundle given directly
//   el.state = { tempo: 128 };                        // set: checked against the component's props
//   el.addEventListener("change", (e) => e.detail);   // the state after a change made inside the widget
//   el.addEventListener("command", (e) => e.detail);  // a command for the host: { method, params, from }
//   el.call("reset");                                 // a method of the component's interface
//
// Events: "change" (detail: the state), "command" (detail: { method, params, from }), "load" (the widget is
// drawn), "error" (detail: the error). They bubble and cross shadow roots.

import { mountWidget, describe, runTests } from "./ooidget.js";

const ATTRIBUTES = ["src", "name", "scale", "fit"];

export class OoWidget extends HTMLElement {
  static observedAttributes = ATTRIBUTES;

  #bundle = null;
  #widget = null;
  #pending = null;   // state set before the widget exists
  #loading = 0;      // which fetch is current, so a slow one cannot replace a newer one

  /** The bundle, `{ components, styles }`. Setting it remounts the widget. */
  get bundle() { return this.#bundle; }
  set bundle(b) { this.#bundle = b; this.#mount(); }

  /** The component's root state. Setting it applies a patch, checked against the component's props: a patch that
   * does not fit is refused whole, with an "error" event. */
  get state() { return this.#widget ? this.#widget.state : this.#pending; }
  set state(patch) {
    if (!patch) return;
    if (!this.#widget) { this.#pending = { ...this.#pending, ...patch }; return; }
    const errors = this.#widget.set(patch);
    if (errors) this.#emit("error", new Error(`ooidget: ${errors.join("; ")}`));
  }

  /** Calls a method of the component's interface. */
  call(method, args = null) {
    if (!this.#widget) throw new Error("ooidget: not loaded yet");
    this.#widget.call(method, args);
  }

  /** What the component says of itself: props, events, methods. */
  describe() { return this.#bundle ? describe(this.#bundle, this.#name()) : null; }

  /** Runs the tests the component carries. */
  test() { return this.#bundle ? runTests(this.#bundle, this.#name()) : null; }

  connectedCallback() {
    if (!this.style.display) this.style.display = "inline-block";
    if (this.#bundle) this.#mount();
  }

  disconnectedCallback() {
    this.#widget?.destroy();
    this.#widget = null;
  }

  attributeChangedCallback(attr, before, after) {
    if (before === after) return;
    if (attr === "src") this.#fetch(after);
    else this.#mount();
  }

  #name() {
    const b = this.#bundle;
    return this.getAttribute("name") ?? b?.root ?? Object.keys(b?.components ?? {})[0];
  }

  async #fetch(url) {
    if (!url) return;
    const mine = ++this.#loading;
    try {
      const r = await fetch(new URL(url, document.baseURI));
      if (!r.ok) throw new Error(`ooidget: ${url}: ${r.status}`);
      const j = await r.json();
      if (mine !== this.#loading) return;
      // a bundle, or a single component file standing for a bundle of one
      this.bundle = j.components ? j : { components: { [this.getAttribute("name") ?? "widget"]: j } };
    } catch (e) {
      if (mine === this.#loading) this.#emit("error", e);
    }
  }

  #mount() {
    if (!this.isConnected || !this.#bundle) return;
    const kept = this.#widget ? this.#widget.state : null;
    this.#widget?.destroy();
    this.#widget = null;
    try {
      this.#widget = mountWidget(this, this.#bundle, this.#name(), {
        state: { ...kept, ...this.#pending },
        scale: Number(this.getAttribute("scale") ?? 1),
        fit: this.hasAttribute("fit"),
        onChange: (s) => this.#emit("change", s),
        onCommand: (c) => this.#emit("command", c),
      });
      this.#pending = null;
      this.#emit("load", null);
    } catch (e) {
      this.#emit("error", e);
    }
  }

  #emit(type, detail) {
    this.dispatchEvent(new CustomEvent(type, { detail, bubbles: true, composed: true }));
  }
}

/** Registers the element under `tag` (default oo-widget); a second call is harmless. */
export function define(tag = "oo-widget") {
  if (!customElements.get(tag)) customElements.define(tag, class extends OoWidget {});
}
