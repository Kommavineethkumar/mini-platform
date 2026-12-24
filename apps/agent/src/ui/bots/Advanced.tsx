// The "Advanced" fold the create flow and the Bot Studio share: the settings most bots never touch, one click away.
// It never hides what is set: it starts open when anything inside it is not the default, closed otherwise, and after
// that a person's own open or close stands for as long as the screen holds it. Its heading keeps saying "in use" for as
// long as something inside is set, so closing it by hand does not make a setting look absent.
import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import { Icon } from "@mini/kit";

export function Advanced({ inUse = false, wide, children }: { inUse?: boolean; wide?: boolean; children: ComponentChildren }) {
  // Read once, when the fold is first drawn: a later change to what is set must not shut or open it under a person.
  const [open] = useState(inUse);
  return (
    <details class={`bot-advanced${wide ? " bs-wide" : ""}`} open={open}>
      <summary class="bot-advanced-summary">
        <span class="bot-advanced-chev" aria-hidden="true"><Icon name="right" size={12} /></span>Advanced{inUse && <span class="bot-advanced-mark"> (in use)</span>}
      </summary>
      {children}
    </details>
  );
}
