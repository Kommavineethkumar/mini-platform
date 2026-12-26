// Where the person is reading in each direction of a chat: kept while they are away in another one, so switching never
// throws them to the end. It only moves the view.
import { useEffect, useLayoutEffect, useRef } from "preact/hooks";
import type { Conversation } from "../../core/types";
import { WENT_THERE } from "../chatPlace";

interface Place { /** At the end of the thread, following it. */ end?: true; item?: string; /** Its top, from the top of the view. */ top?: number }

const NEAR_END = 80;
const rowOf = (el: HTMLElement, id: string) => el.querySelector<HTMLElement>(`[data-item="${CSS.escape(id)}"]`);

export function readPlace(el: HTMLElement): Place {
  if (el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_END) return { end: true };
  const view = el.getBoundingClientRect();
  for (const row of el.querySelectorAll<HTMLElement>("[data-item]")) {
    const r = row.getBoundingClientRect();
    if (r.bottom > view.top + 1) return { item: row.dataset.item!, top: r.top - view.top };
  }
  return { end: true };
}

/** Put the row of `item` where it stood. False when it is not in the thread now. */
export function putPlace(el: HTMLElement, p: Place): boolean {
  if (p.end) el.scrollTop = el.scrollHeight;
  else {
    const row = p.item ? rowOf(el, p.item) : null;
    if (!row) return false;
    el.scrollTop += row.getBoundingClientRect().top - el.getBoundingClientRect().top - (p.top ?? 0);
  }
  // The thread stops following its end when the view was put elsewhere on purpose.
  el.dispatchEvent(new CustomEvent("scroll", { detail: WENT_THERE }));
  return true;
}

let anchor: { item: string; top: number } | undefined;
/** The next switch puts `item` (a message of the thread it opens) `top` px down the view: where its other version stands now. */
export function anchorNext(item: string | undefined, top: number): void { anchor = item ? { item, top } : undefined; }

/** Keeps the reading place of each direction of the open chat, and goes back to it when the open direction changes. */
export function useDirectionPlace(conv: Conversation | undefined, scroller: () => HTMLElement | null): void {
  const places = useRef(new Map<string, Place>());
  const now = useRef<{ chat?: string | undefined; branch?: string | undefined }>({});
  const chat = conv?.id, branch = conv?.activeBranchId;
  useEffect(() => {
    const el = scroller();
    if (!el || !conv) return;
    let raf = 0;
    const read = () => { raf = 0; if (now.current.chat === chat && now.current.branch === branch) places.current.set(`${chat}/${branch ?? ""}`, readPlace(el)); };
    const on = () => { if (!raf) raf = requestAnimationFrame(read); };
    el.addEventListener("scroll", on, { passive: true });
    return () => { el.removeEventListener("scroll", on); cancelAnimationFrame(raf); };
  }, [chat, branch, !!conv]);
  useLayoutEffect(() => {
    const was = now.current;
    now.current = { chat, branch };
    const at = anchor;
    anchor = undefined;
    const el = scroller();
    if (!el || !chat || was.chat !== chat || was.branch === branch) return;
    const left = places.current.get(`${chat}/${was.branch ?? ""}`);
    const to = at ?? places.current.get(`${chat}/${branch ?? ""}`) ?? left;
    if (!to) return;
    const put = () => putPlace(el, to);
    if (!put()) return;
    // Replies settle their height over the next frames; a person who scrolls meanwhile is left alone.
    let live = true;
    const stop = () => { live = false; };
    const hands = ["wheel", "touchmove", "keydown", "pointerdown"] as const;
    for (const h of hands) el.addEventListener(h, stop, { once: true, passive: true });
    const later = [0, 80, 240].map((ms) => setTimeout(() => { if (live) put(); }, ms));
    return () => { later.forEach(clearTimeout); for (const h of hands) el.removeEventListener(h, stop); };
  }, [chat, branch]);
}
