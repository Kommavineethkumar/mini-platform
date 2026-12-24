// A question asked inside a sheet, in the place of what it is about. It is the layer on top while it is there: Escape answers it
// with a no, and the sheet around it stays for the next Escape. Who asks moves the focus in and, after it, back (focus.ts).
import { useFocusScope } from "@mini/kit";
import type { ComponentChildren, RefObject } from "preact";
import { useRef } from "preact/hooks";

export function Question({ box, title, onNo, children }: { box: RefObject<HTMLFieldSetElement>; title: string; onNo: () => void; children: ComponentChildren }) {
  const no = useRef(onNo);
  no.current = onNo;
  useFocusScope(box, { onEscape: () => no.current(), autofocus: false, restore: false });
  return <fieldset ref={box} tabIndex={-1} class="rc-ask"><legend class="lbl">{title}</legend>{children}</fieldset>;
}
