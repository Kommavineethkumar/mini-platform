// Ctrl+Tab's recent tabs list. Ctrl+Tab opens it (Ctrl+Shift+Tab from the oldest row); more Tab presses step while Control is held;
// letting go of Control lands on the highlighted tab; Esc, a click elsewhere or leaving the window cancels. A quick tap flips between
// your last two tabs with nothing drawn: the list only appears after SHOW_AFTER_MS.
import { useEffect, useRef, useState } from "preact/hooks";
import type { ComponentChild } from "preact";
import { h } from "preact";
import { openSwitcher, recentTabs, stepSwitcher, type Switcher } from "../core/recentTabs";
import type { Tab } from "../core/types";
import { activate, switchableTabs, useOcclusion } from "../tabActions";
import { tabs } from "../state";
import { RecentTabs } from "./RecentTabs";

/** How long Control must stay down before the list is drawn, so a quick tap never flashes it. */
export const SHOW_AFTER_MS = 150;

const isChord = (e: KeyboardEvent) => e.ctrlKey && !e.metaKey && !e.altKey;

export function useRecentTabs(): { view: ComponentChild; onKeyDown: (e: KeyboardEvent) => boolean } {
  const state = useRef<Switcher | null>(null);
  const [shown, setShown] = useState<{ rows: Tab[]; index: number } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const draw = () => {
    const s = state.current;
    if (!s) return;
    const byId = new Map(switchableTabs().map(t => [t.id, t]));
    const rows = s.ids.flatMap(id => byId.get(id) ?? []);
    // A row whose tab left the list under us: the order is no longer true, so close without switching.
    if (rows.length !== s.ids.length) { close(); return; }
    setShown({ rows, index: s.index });
  };
  const close = () => {
    clearTimeout(timer.current);
    state.current = null;
    setShown(null);
  };
  const land = () => {
    const s = state.current;
    close();
    const id = s?.ids[s.index];
    if (id && switchableTabs().some(t => t.id === id)) void activate(id);
  };
  const open = (back: boolean) => {
    const rows = recentTabs(switchableTabs(), tabs.peek().activeId);
    state.current = openSwitcher(rows, tabs.peek().activeId, back);
    if (state.current) timer.current = setTimeout(draw, SHOW_AFTER_MS);
  };
  const step = (back: boolean) => {
    if (!state.current) return;
    state.current = stepSwitcher(state.current, back);
    if (shown) draw();
  };

  // Listeners stay on for the life of the Browser view and do nothing unless a switch is under way, so a tap shorter than the
  // draw delay (no render yet) still lands when Control comes up.
  const latest = useRef({ land, close });
  latest.current = { land, close };
  useEffect(() => {
    const live = () => state.current !== null;
    const onKeyUp = (e: KeyboardEvent) => { if (live() && e.key === "Control") latest.current.land(); };
    const onBlur = () => { if (live()) latest.current.close(); };
    const onHidden = () => { if (live() && document.visibilityState === "hidden") latest.current.close(); };
    const onPointer = (e: Event) => { if (live() && !(e.target instanceof Element && e.target.closest(".br-recent"))) latest.current.close(); };
    addEventListener("keyup", onKeyUp); addEventListener("blur", onBlur); addEventListener("pointerdown", onPointer, true);
    document.addEventListener("visibilitychange", onHidden);
    return () => {
      removeEventListener("keyup", onKeyUp); removeEventListener("blur", onBlur); removeEventListener("pointerdown", onPointer, true);
      document.removeEventListener("visibilitychange", onHidden);
    };
  }, []);
  useEffect(() => () => clearTimeout(timer.current), []);
  useOcclusion(!!shown, "recent tabs");

  const onKeyDown = (e: KeyboardEvent): boolean => {
    if (state.current) {
      // Control let go without us seeing the key come up (focus was elsewhere): land now so the list never sticks.
      if (!e.ctrlKey && e.key !== "Control") { land(); return false; }
      if (e.key === "Escape") { e.preventDefault(); close(); return true; }
      if (e.key === "Enter") { e.preventDefault(); land(); return true; }
      if (e.key === "Tab" || e.key.startsWith("Arrow")) {
        e.preventDefault();
        if (!e.repeat) step(e.key === "Tab" ? e.shiftKey : e.key === "ArrowUp" || e.key === "ArrowLeft");
        return true;
      }
      return false;
    }
    if (isChord(e) && e.key === "Tab") {
      e.preventDefault();
      if (!e.repeat) open(e.shiftKey);
      return true;
    }
    return false;
  };

  const view = shown ? h(RecentTabs, { rows: shown.rows, index: shown.index, onPick: (id: string) => { state.current = { ids: [id], index: 0 }; land(); } }) : null;
  return { view, onKeyDown };
}
