import { useMakesRoom } from "@mini/kit";
import type { ComponentChildren, JSX } from "preact";
import { useRef } from "preact/hooks";

/** One item's place in a list: as it reads, or as a form. The form that a press opens drops in, and the rows under it slide. */
export function ItemRow({ editing, children, ...rest }: { editing: boolean; children: ComponentChildren } & JSX.HTMLAttributes<HTMLElement>) {
  const box = useRef<HTMLElement>(null);
  useMakesRoom(box, editing ? "form" : "row");
  return <article ref={box} {...rest}>{children}</article>;
}
