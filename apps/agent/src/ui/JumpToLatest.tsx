import { useEffect, useState } from "preact/hooks";
import { Icon } from "@mini/kit";

/** How far above the bottom (in px) the thread must be before the button shows. */
export const JUMP_SHOW_PX = 240;

/** Whether a scroll box sits far enough above its end to offer a way back down. */
export function farFromBottom(el: { scrollHeight: number; scrollTop: number; clientHeight: number }, px = JUMP_SHOW_PX): boolean {
  return el.scrollHeight - el.scrollTop - el.clientHeight > px;
}

/** A small floating "Jump to latest" pill over the thread, shown once the person has scrolled well up. */
export function JumpToLatest({ target, watch }: { target: () => HTMLElement | null; watch?: unknown }) {
  const [show, setShow] = useState(false);
  useEffect(() => {
    const el = target();
    if (!el) return;
    const on = () => setShow(farFromBottom(el));
    on();
    el.addEventListener("scroll", on, { passive: true });
    return () => el.removeEventListener("scroll", on);
  }, [target, watch]);
  if (!show) return null;
  const jump = () => {
    const el = target();
    if (!el) return;
    if (typeof el.scrollTo === "function") el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    else el.scrollTop = el.scrollHeight;
    setShow(false);
  };
  return (
    <button type="button" class="ag-jump-latest" onClick={jump} aria-label="Jump to latest message" title="Jump to latest (End)">
      <Icon name="down" size={14} />
      <span>Jump to latest</span>
    </button>
  );
}
