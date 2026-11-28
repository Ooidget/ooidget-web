// <oo-widget> in Angular. CUSTOM_ELEMENTS_SCHEMA lets the template use an element Angular does not compile;
// [bundle] and [state] bind properties, (change) and (command) listen to the element's events.

import { Component, CUSTOM_ELEMENTS_SCHEMA, EventEmitter, Input, Output } from "@angular/core";
import { define, type OoCommand } from "@ooidget/web/element";
import bundle from "../toggle.bundle.json";

define();

@Component({
  selector: "app-toggle",
  standalone: true,
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  template: `
    <oo-widget
      [bundle]="bundle"
      [state]="{ label: label, on: on }"
      name="toggle"
      scale="2"
      (change)="toggled.emit($any($event).detail.on)"
      (command)="command.emit($any($event).detail)"
    ></oo-widget>
  `,
})
export class ToggleComponent {
  readonly bundle = bundle;
  @Input() label = "Loop";
  @Input() on = false;
  @Output() toggled = new EventEmitter<boolean>();
  @Output() command = new EventEmitter<OoCommand>();
}
