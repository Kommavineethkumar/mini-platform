import { useMakesRoom } from "@mini/kit";
import type { ComponentChildren, JSX } from "preact";
import { useRef } from "preact/hooks";
import { useRowTurned } from "./motion";

/** One item's place in a list: as it reads, or as a form. The form that a press opens drops in, and the rows under it slide. `state`:
 *  what it is now (planned, completed); when a press changes that, the words that say so settle. */
export function ItemRow({ editing, state, children, ...rest }: { editing: boolean; state?: string; children: ComponentChildren } & JSX.HTMLAttributes<HTMLElement>) {
  const box = useRef<HTMLElement>(null);
  useMakesRoom(box, editing ? "form" : "row");
  useRowTurned(box, state);
  return <article ref={box} data-row-menu="" {...rest}>{children}</article>;
}
