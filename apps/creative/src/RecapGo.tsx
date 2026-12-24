// From a row of the recap to its card on the board: a press on the row, or the button the keyboard finds in it. The words stay
// text that can be selected and copied, so the row itself is no button, and a press that ends a selection goes nowhere.
// From the card, one press on "Back to the recap", or Escape, returns to the very row (RecapBack).
import type { ComponentChildren, JSX } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, IconButton, motionLevel } from "@mini/kit";
import { oneLine } from "./model";

export const SHOW_ON_BOARD = "Show on the board";
export const BACK_TO_RECAP = "Back to the recap";
/** By when the board has scrolled to the card, in ms. */
const SCROLLED_MS = 1500;
export type GoToCard = (id: string, row: HTMLElement) => void;
/** The row a person left the recap from. */
export interface RecapLeft { id: string; row: HTMLElement }
const PRESSABLE = "a, button, input, select, textarea, summary";

export function RecapRow({ id, text, onGo, class: cls, style, children }: {
  id: string; text: string; /** Goes to the card from this row; absent, the row is only read. */ onGo?: GoToCard;
  class: string; style?: JSX.CSSProperties; children: ComponentChildren;
}) {
  if (!onGo) return <li class={cls} style={style}>{children}</li>;
  const press = (e: MouseEvent) => {
    const row = e.currentTarget as HTMLElement, on = e.target as Element, picked = row.ownerDocument.getSelection();
    if (e.defaultPrevented || on.closest(PRESSABLE) || (picked && !picked.isCollapsed && row.contains(picked.anchorNode))) return;
    onGo(id, row);
  };
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: the button in the row does the same from the keyboard
    <li class={`${cls} recap-go`} style={style} title={SHOW_ON_BOARD} data-recap-card={id} onClick={press}>
      {children}
      <span class="recap-go-key"><IconButton icon="eye" size={14} label={`${SHOW_ON_BOARD}: ${oneLine(text, 60)}`} onClick={(e) => { const row = (e.currentTarget as HTMLElement).closest("li"); if (row) onGo(id, row); }} /></span>
    </li>
  );
}

/** Back to the row: the keyboard on its button, and the row in sight. With the recap folded meanwhile, to the recap itself. */
export function returnToRecap({ id, row }: RecapLeft): void {
  const at = row.isConnected ? row : document.querySelector<HTMLElement>(`[data-recap-card="${CSS.escape(id)}"]`);
  (at?.querySelector<HTMLElement>(".recap-go-key button") ?? document.querySelector<HTMLElement>(".recap-toggle"))?.focus({ preventScroll: true });
  (at ?? document.querySelector(".recap-toggle"))?.scrollIntoView?.({ block: "center", behavior: motionLevel() === "full" ? "smooth" : "auto" });
}

/**
 * The way back, over the foot of the board while the row is out of sight. `onDone` when it has served: the person went back,
 * scrolled to the row themselves, or began to write in a lane.
 */
export function RecapBack({ left, keys, onDone }: { left: RecapLeft; /** Whether Escape is free to go back. */ keys: () => boolean; onDone: () => void }) {
  const [away, setAway] = useState(typeof IntersectionObserver !== "function");
  const now = useRef({ keys, onDone });
  now.current = { keys, onDone };
  const back = () => { returnToRecap(left); now.current.onDone(); };
  useEffect(() => {
    if (typeof IntersectionObserver !== "function") return;
    let gone = false;
    const io = new IntersectionObserver((seen) => {
      const inSight = seen[seen.length - 1]?.isIntersecting === true;
      if (!inSight) { gone = true; setAway(true); } else if (gone) now.current.onDone();
    });
    io.observe(left.row);
    // Card and row both in sight: there is nothing to go back to.
    const settled = setTimeout(() => { if (!gone) now.current.onDone(); }, SCROLLED_MS);
    return () => { io.disconnect(); clearTimeout(settled); };
  }, [left]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || e.isComposing || !now.current.keys() || !(e.target as Element | null)?.matches?.(".card, .recap-back *")) return;
      e.preventDefault();
      back();
    };
    const onWrite = (e: FocusEvent) => { if ((e.target as Element | null)?.matches?.(".lane-add textarea")) now.current.onDone(); };
    document.addEventListener("keydown", onKey);
    document.addEventListener("focusin", onWrite);
    return () => { document.removeEventListener("keydown", onKey); document.removeEventListener("focusin", onWrite); };
  }, [left]);
  if (!away) return null;
  return <div class="creative-undo-slot recap-back"><Button size="sm" icon="down" onClick={back}>{BACK_TO_RECAP}</Button></div>;
}
