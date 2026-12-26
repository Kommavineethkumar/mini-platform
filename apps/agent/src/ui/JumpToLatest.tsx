import { useEffect, useRef, useState } from "preact/hooks";
import { Icon, useLeaving } from "@mini/kit";
import { messageBox } from "./keyFocus";
import { typingIn } from "./FindInChat";
import { glide } from "./motion";

/** How far above the bottom (in px) the thread must be before the button shows. */
export const JUMP_SHOW_PX = 240;

/** Whether a scroll box sits far enough above its end to offer a way back down. */
export function farFromBottom(el: { scrollHeight: number; scrollTop: number; clientHeight: number }, px = JUMP_SHOW_PX): boolean {
  return el.scrollHeight - el.scrollTop - el.clientHeight > px;
}

/** Two presses of Home this close together mean the top of the chat. */
const HOME_AGAIN_MS = 1200;

/** Where the message that fills the top of the view starts, a little room above it; 0 (the top) when no message starts out of sight. */
export function startAbove(el: HTMLElement, room = 16): number {
  const top = el.getBoundingClientRect().top;
  for (const row of el.querySelectorAll<HTMLElement>("[data-item]")) {
    // A message's row has no box of its own (`display: contents`): what is in it says where it is. One px is its hidden heading.
    const boxes = [...row.children].map((x) => x.getBoundingClientRect()).filter((r) => r.height > 1);
    const first = Math.min(...boxes.map((r) => r.top)), last = Math.max(...boxes.map((r) => r.bottom));
    if (first < top - room && last > top + room) return Math.max(0, Math.round(el.scrollTop + first - top - room));
  }
  return 0;
}

function threadScrollKey(event: KeyboardEvent, key: "Home" | "End"): boolean {
  return event.key === key && !event.defaultPrevented && !event.isComposing && event.keyCode !== 229
    && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey
    && !typingIn(document.activeElement) && !document.querySelector("[aria-modal='true']");
}

/** A small floating "Jump to latest" pill over the thread, shown once the person has scrolled well up. It wears a "New"
 *  badge when messages arrived below while they read above, and the End key (outside a text box) does the same jump. */
export function JumpToLatest({ target, watch, count }: { target: () => HTMLElement | null; watch?: unknown; /** How many items the thread holds; a rise while scrolled up marks the pill New. */ count?: number }) {
  const [show, setShow] = useState(false);
  const [fresh, setFresh] = useState(false);
  const seen = useRef(count);
  const leaving = useLeaving<HTMLButtonElement>();
  useEffect(() => {
    const el = target();
    if (!el) return;
    const on = () => { const far = farFromBottom(el); setShow(far); if (!far) setFresh(false); };
    on();
    el.addEventListener("scroll", on, { passive: true });
    return () => el.removeEventListener("scroll", on);
  }, [target, watch]);
  useEffect(() => { setFresh(false); seen.current = count; }, [watch]);
  useEffect(() => {
    if (count !== undefined && seen.current !== undefined && count > seen.current && show) setFresh(true);
    seen.current = count;
  }, [count]);
  const jump = () => {
    const el = target();
    if (!el) return false;
    if (typeof el.scrollTo === "function") el.scrollTo({ top: el.scrollHeight, behavior: glide() });
    else el.scrollTop = el.scrollHeight;
    setShow(false);
    setFresh(false);
    return true;
  };
  useEffect(() => {
    if (!show) return;
    const key = (e: KeyboardEvent) => {
      if (threadScrollKey(e, "End") && jump()) e.preventDefault();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [show, target]);
  // Home (outside a text box) goes to the start of the message being read, when that is out of sight above, and else to
  // the top of what the thread has loaded, the way End comes back down.
  useEffect(() => {
    let pressed = -HOME_AGAIN_MS;
    const key = (e: KeyboardEvent) => {
      if (!threadScrollKey(e, "Home")) return;
      const el = target();
      if (!el) return;
      e.preventDefault();
      // Pressed again on the way there, it goes on to the top.
      const again = e.timeStamp - pressed < HOME_AGAIN_MS;
      pressed = e.timeStamp;
      const top = again ? 0 : startAbove(el);
      if (typeof el.scrollTo === "function") el.scrollTo({ top, behavior: glide() });
      else el.scrollTop = top;
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [target]);
  if (!show) return null;
  return (
    <button ref={leaving} type="button" class="ag-jump-latest" onClick={(e) => {
      // The button goes once it is pressed: the keyboard goes on to the message box, as in the side panel.
      const held = document.activeElement === e.currentTarget;
      if (jump() && held) messageBox()?.focus({ preventScroll: true });
    }} aria-label={fresh ? "Jump to latest message: new messages below" : "Jump to latest message"} title="Jump to latest (End)">
      <Icon name="down" size={14} />
      <span>Jump to latest</span>
      {fresh && <span class="ag-new-badge">New</span>}
    </button>
  );
}
