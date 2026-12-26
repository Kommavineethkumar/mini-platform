import type { ComponentChildren } from "preact";
import { useRef } from "preact/hooks";
import { SETTLE_SM, useSettle } from "@mini/kit";

/** The main area beside a list: when another item (`id`) is picked, what it shows settles into place. Not on its first item. */
export function Panel({ id, children }: { id?: string; children: ComponentChildren }) {
  const ref = useRef<HTMLElement>(null);
  useSettle(ref, id, SETTLE_SM);
  return <main ref={ref} class="sf-main">{children}</main>;
}
