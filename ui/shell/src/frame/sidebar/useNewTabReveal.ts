// A tab that opens in the background scrolls into view in the sidebar if it landed out of sight. Nothing else moves: not a foreground
// tab (the selected row already follows), not a restore or a bulk open, not a row that is not drawn.
import type { RefObject } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { effect } from "@preact/signals";
import { entries, sidebarLoaded } from "../../state/sidebar";
import { keyOf, isSnoozed } from "../../state/sidebarModel";
import { createNewRowTracker } from "../../state/newRows";
import { sbDrag, sbKeyLift } from "./dnd";

const FRAMES_TO_WAIT = 4;

function rowOf(list: HTMLElement, key: string): HTMLElement | null {
  const item = [...list.querySelectorAll<HTMLElement>(".sb-item[data-entry]")].find((el) => el.dataset.entry === key);
  return item?.querySelector<HTMLElement>(".sb-r") ?? null;
}

/** `scopeKey` names what the list shows (workspace, room, tab scope); a change of it only re-takes the baseline. */
export function useNewTabReveal(list: RefObject<HTMLElement>, scopeKey: string): void {
  const scope = useRef(scopeKey);
  scope.current = scopeKey;
  useEffect(() => {
    const tracker = createNewRowTracker();
    let frame = 0;
    const stop = effect(() => {
      const rows = entries.value;
      // Until the first load lands, the list is empty or partial: what arrives then is not "new".
      if (!sidebarLoaded.value) return;
      const at = Date.now();
      const tabs = rows.filter((e) => e.kind === "tab").map((e) => ({ key: keyOf(e), selected: e.selected === true, openedAt: e.openedAt, snoozed: isSnoozed(e, at) }));
      const fresh = tracker.next({ tabs, scopeKey: scope.current, now: at });
      if (!fresh.length) return;
      cancelAnimationFrame(frame);
      let tries = FRAMES_TO_WAIT;
      const reveal = () => {
        const nav = list.current;
        if (!nav || document.activeElement?.closest(".sb-filter") || sbDrag.peek() || sbKeyLift.peek()) return;
        const els = fresh.map((key) => rowOf(nav, key)).filter((el): el is HTMLElement => el !== null);
        if (!els.length) { if (--tries > 0) frame = requestAnimationFrame(reveal); return; }
        // With a few at once, the last one is where the eye ends up.
        els.at(-1)?.scrollIntoView({ block: "nearest", inline: "nearest" });
      };
      frame = requestAnimationFrame(reveal);
    });
    return () => { stop(); cancelAnimationFrame(frame); };
  }, [list]);
}
