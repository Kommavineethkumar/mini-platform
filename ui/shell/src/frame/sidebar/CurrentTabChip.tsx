// A small chip at the edge of the sidebar list when the selected tab has scrolled out of view; pressing it scrolls back to that tab.
// It sits beside the list, not in it: the list's fade-out mask would fade a chip placed inside.
import type { RefObject } from "preact";
import { useComputed } from "@preact/signals";
import { useLayoutEffect, useState } from "preact/hooks";
import { Icon, motionLevel, useLeaving } from "@mini/kit";
import { openRows } from "../../state/openApps";
import { entries, folded } from "../../state/sidebar";
import { glanceAudience } from "../../state/glanceSafeStore";
import { keyOf } from "../../state/sidebarModel";
import { currentTabWords, edgeOfRow, type Edge } from "../../state/currentTabEdge";
import { EntryIcon } from "./rows";

const THRESHOLDS = [0, 0.5, 1];

/** The drawn element of the selected tab: its row button, or in the rail its icon button. */
function selectedElement(list: HTMLElement, key: string): HTMLElement | null {
  const item = [...list.querySelectorAll<HTMLElement>('.sb-item.sel[data-kind="tab"]')].find((el) => el.dataset.entry === key);
  return item?.querySelector<HTMLElement>(".sb-r") ?? list.querySelector<HTMLElement>(".app-btn.sel");
}

/** What scrolls the tab: the box of its app's rows when that has more than fits (OpenApps.tsx), else the list. */
function scrollerOf(el: HTMLElement, list: HTMLElement): HTMLElement {
  const box = el.closest<HTMLElement>(".sb-appitems");
  return box && box.scrollHeight > box.clientHeight + 1 ? box : list;
}

/** Which edge of the list the selected tab is out of, or null while it is (mostly) in view or not drawn. */
function useCurrentTabEdge(list: RefObject<HTMLElement>, key: string | undefined, rail: boolean, rows: unknown, places: unknown): Edge | null {
  const [edge, setEdge] = useState<Edge | null>(null);
  useLayoutEffect(() => {
    const nav = list.current;
    const el = nav && key ? selectedElement(nav, key) : null;
    if (!nav || !el || typeof IntersectionObserver === "undefined") { setEdge(null); return; }
    const io = new IntersectionObserver((seen) => {
      const last = seen[seen.length - 1];
      if (!last?.target.isConnected || !last.rootBounds) return;
      setEdge(edgeOfRow(last.boundingClientRect, last.rootBounds));
    }, { root: scrollerOf(el, nav), threshold: THRESHOLDS });
    io.observe(el);
    return () => io.disconnect();
  }, [list, key, rail, rows, places]);
  return edge;
}

export function CurrentTabChip({ list, rail }: { list: RefObject<HTMLElement>; rail: boolean }) {
  const rows = entries.value;
  // Opening, closing or folding an app draws its rows anew somewhere else in the list.
  const places = useComputed(() => [openRows.value, folded.value]).value;
  const sel = rows.find((e) => e.kind === "tab" && e.selected);
  const key = sel ? keyOf(sel) : undefined;
  const edge = useCurrentTabEdge(list, key, rail, rows, places);
  const leaving = useLeaving<HTMLButtonElement>();
  if (!sel || !key || !edge) return null;
  const words = currentTabWords(sel, glanceAudience.value);
  const show = () => {
    const nav = list.current;
    const el = nav ? selectedElement(nav, key) : null;
    if (!nav || !el) return;
    // The keyboard is on the tab at once; the list goes there under the eye when it is near enough to be followed.
    const near = Math.abs(el.getBoundingClientRect().top - nav.getBoundingClientRect().top) <= 3 * nav.clientHeight;
    el.scrollIntoView({ block: "center", inline: "nearest", behavior: near && motionLevel() === "full" ? "smooth" : "instant" });
    // The chip goes away as the tab comes into view; keep the keyboard where the person is looking.
    el.focus({ preventScroll: true });
  };
  return (
    <button ref={leaving} type="button" class={`sb-curtab ${edge}${rail ? " rail" : ""}`} aria-label={words.label} title={words.label} onClick={show}>
      {words.generic ? <Icon name="globe" size={14} /> : <EntryIcon e={sel} size={14} />}
      {!rail && <span class="t">{words.text}</span>}
    </button>
  );
}
