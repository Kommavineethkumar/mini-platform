// Clear the blank New Tab page you just left. Leaving an untouched Start page for another tab closes it a few seconds later, so
// empty pages do not pile up. It closes through the same `closeTab` as everything else; a blank page has no page to read, so it
// leaves no Recently closed entry and nothing to undo. Started by `startSidebarPublisher` and stopped with it.
//
// Only the page this view just left is ever a candidate (never a sweep at launch, never a blank in another view's list), and the
// rules are asked again when the timer fires: it must still be untouched, still behind, and not held by anyone.
import { effect } from "@preact/signals";
import { blankToClear } from "./core/tabs";
import { KV } from "./core/types";
import { mini, viewInstance } from "./mini";
import { ready, settings, tabs } from "./state";
import { startWidgets, startWidgetsHere, startWidgetsStaleHere } from "./startWidgets";
import { closeTab } from "./tabActions";

/** How long a left blank page waits before it goes: long enough that cycling past it with Ctrl+Tab never loses it. */
export const BLANK_CLEAR_DELAY_MS = 5_000;
/** The same freshness window the focus note uses in ui/Main.tsx: older than this, another view is not showing the page. */
const FOCUS_FRESH_MS = 15_000;

export interface BlankClearDeps {
  /** The close the rest of the Browser uses. */
  close?: (id: string) => Promise<boolean>;
}

/**
 * A Start page that would show Dashboard widgets is not blank: the person may come back to what it shows. Not decided until the
 * cards were read for this workspace; with Dashboard widgets off, or nothing to show, the page is empty and may go.
 */
function showsStartContent(): boolean {
  if (settings.peek().startWidgets === false) return false;
  const s = startWidgets.peek();
  if (s.status !== "ready") return true;
  return startWidgetsHere(s).length > 0 || startWidgetsStaleHere(s) || s.workspace !== mini.context?.workspace;
}

/** Another Browser view showed this tab within the last moments (best effort: an unreadable note counts as not held). */
async function heldByOtherView(id: string): Promise<boolean> {
  try {
    const f = await mini.kv.get<{ instance?: unknown; tabId?: unknown; at?: unknown }>(KV.focus);
    return !!f && f.instance !== viewInstance() && f.tabId === id && typeof f.at === "number" && Date.now() - f.at < FOCUS_FRESH_MS;
  } catch { return false; }
}

/** Start watching this view's front tab. Returns a stop function. */
export function startBlankClear({ close = closeTab }: BlankClearDeps = {}): () => void {
  let live = true;
  let round = 0;
  let front: string | null = tabs.peek().activeId;
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  /** Pages whose timer ran out while the window was hidden: looked at again once it is shown. */
  const waiting = new Set<string>();
  const hidden = () => typeof document !== "undefined" && document.visibilityState === "hidden";

  const cancel = (id: string) => {
    const t = timers.get(id);
    if (t !== undefined) { clearTimeout(t); timers.delete(id); }
    waiting.delete(id);
  };
  const clearAll = () => { for (const t of timers.values()) clearTimeout(t); timers.clear(); waiting.clear(); };

  const due = async (id: string, mine: number) => {
    timers.delete(id);
    if (!live || mine !== round || !ready.peek()) return;
    if (hidden()) { waiting.add(id); return; }
    if (blankToClear(tabs.peek(), id) !== id || showsStartContent()) return;
    const held = await heldByOtherView(id);
    // The person may have come back, named it, or switched workspace while the answer was pending.
    if (held || !live || mine !== round || blankToClear(tabs.peek(), id) !== id || showsStartContent()) return;
    try { await close(id); } catch { /* it stays and gets another chance the next time it is left */ }
  };

  const arm = (id: string) => {
    cancel(id);
    const mine = round;
    timers.set(id, setTimeout(() => { void due(id, mine); }, BLANK_CLEAR_DELAY_MS));
  };

  const stop = effect(() => {
    const state = tabs.value;
    const now = state.activeId;
    if (now === front) return;
    const left = front;
    front = now;
    if (now) cancel(now);
    if (!left || !ready.peek()) return;
    if (blankToClear(state, left) === left && !showsStartContent()) arm(left);
  });

  const onVisible = () => {
    if (hidden()) return;
    for (const id of [...waiting]) { waiting.delete(id); arm(id); }
  };
  if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVisible);
  // A workspace switch: the waiting pages belong to the one that was left.
  const offContext = mini.on?.("context", () => { round++; clearAll(); }) ?? (() => {});

  return () => {
    live = false;
    stop();
    offContext();
    if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onVisible);
    clearAll();
  };
}
