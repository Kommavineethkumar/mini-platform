// An action's optional fields, folded under "More details" (docs/dev/SIMPLE_FIRST.md: a form shows the fields most people
// fill). Fields stay in the page, so what they hold is still sent. It opens by itself when one of them already has something
// to show (a value filled in from the pane or a pasted line, an error), and never closes under the person.
import type { ComponentChildren } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import type { Field } from "../../state/schema";

/** With no required field, this many fields still show; one lone optional field is never folded. */
export const OPTIONAL_SHOWN = 2;

/** The fields that show, and the ones that wait under "More details". */
export function foldFields(fields: readonly Field[]): { shown: Field[]; more: Field[] } {
  const required = fields.filter((f) => f.required);
  const shown = required.length ? required : fields.slice(0, OPTIONAL_SHOWN);
  const more = fields.filter((f) => !shown.includes(f));
  return more.length > 1 ? { shown: [...shown], more } : { shown: [...fields], more: [] };
}

/** Put the keyboard in a form field, opening "More details" first when it is in there. */
export function focusField(el: HTMLElement | null): void {
  const fold = el?.closest("details");
  if (fold) fold.open = true;
  el?.focus();
}

export function MoreFields({ open, children }: { open: boolean; children: ComponentChildren }) {
  const box = useRef<HTMLDetailsElement>(null);
  useLayoutEffect(() => { if (open && box.current) box.current.open = true; }, [open]);
  return <details ref={box} class="pal-more"><summary>More details</summary><div class="pal-more-fields">{children}</div></details>;
}
