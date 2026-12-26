// The card a chore opens in, beside the list. Another chore settles in the same card.
import type { ComponentChildren } from "preact";
import { useRef } from "preact/hooks";
import { useSettled } from "./motion";

export function Beside({ id, children }: { id: string; children: ComponentChildren }) {
  const card = useRef<HTMLDivElement>(null);
  useSettled(card, id, true);
  return <div ref={card} class="ch-beside-card mini-home-card">{children}</div>;
}
