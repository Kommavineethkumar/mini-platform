// Scrolling the chat thread to one of its items, shared by the timeline and the thread (kept tiny: the thread is in the
// entry bundle, the timeline is not).
import { reducedMotion } from "@mini/kit";

/** Asks the chat thread to mount an earlier item it windowed out (`detail` is the item id). */
export const REVEAL_ITEM = "ag:reveal-item";

/** Scroll the thread to an item (`data-item` on its row, see Chat.tsx). */
export function scrollToItem(itemId: string): boolean {
  const el = document.querySelector(`[data-item="${CSS.escape(itemId)}"]`) as HTMLElement | null;
  if (!el) {
    // A long chat mounts only its latest turns. The thread takes the event (cancels it) when it holds the item, mounts back
    // to it and calls this again once it has rendered.
    const ev = new CustomEvent(REVEAL_ITEM, { detail: itemId, cancelable: true });
    if (!document.dispatchEvent(ev)) return true;
  }
  const target = (el && (el.firstElementChild as HTMLElement | null)) ?? el;
  if (!target) return false;
  target.scrollIntoView({ block: "center", behavior: reducedMotion() ? "auto" : "smooth" });
  target.classList.add("ag-flash");
  setTimeout(() => target.classList.remove("ag-flash"), 1200);
  return true;
}
