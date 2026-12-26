// Rows of a sidebar menu that a press swaps for others in place (More…, "Layout: Classic…"): what it shows fades in where the
// pressed row stood, the rows under it slide down, and the menu's ground grows with them (kit menuSize.ts). The rows inside stay
// the menu's own rows: the arrows, the reading order and where the keyboard lands are as without this box.
import type { ComponentChildren } from "preact";
import { useRef } from "preact/hooks";
import { useMakesRoom } from "@mini/kit";

/** `shows`: what a press has shown here, "" for nothing yet. */
export function MenuRoom({ shows, children }: { shows: boolean; children: ComponentChildren }) {
  const box = useRef<HTMLDivElement>(null);
  useMakesRoom(box, shows ? "all" : "");
  return <div ref={box} class="sb-menu-room">{children}</div>;
}
