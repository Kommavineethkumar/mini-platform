// Gravity (lab `labs.gravity`, design hub queue row 12): the recorder behind the tab weights in sidebarModel.ts. While the lab is
// on it watches which sidebar tab is focused (the `selected` row) and credits visits and dwell to it; with the lab off it records
// nothing and the Tabs lens sorts as it always has. Weights stay on this device (localStorage, at most `GRAVITY.maxKeys`), like the
// sidebar's other per-row state, and are never kept for a pinned, private or redacted row.
import { computed, effect, signal } from "@preact/signals";
import { sidebarRowsPrivate } from "@mini/types";
import { labGravity } from "./labs";
import { entries } from "./sidebar";
import {
  GRAVITY_IDLE, decayed, forgetWeights, gravityEligible, gravityStep, isTabsSort, keyOf, parseWeights, pruneWeights, serializeWeights,
  type GravityTrack, type SbEntry, type TabsSort, type Weights,
} from "./sidebarModel";
import { appById } from "./store";
import { visibleInterval } from "./visibleInterval";

const WEIGHTS_KEY = "mini.sidebar.gravity";
const SORT_KEY = "mini.sidebar.tabsSort";
/** How often a long visit's dwell is credited while the window is visible. */
const TICK_MS = 15_000;

const local = typeof localStorage === "undefined" ? undefined : localStorage;
const readJson = (k: string): unknown => { try { const v = local?.getItem(k); return v == null ? null : JSON.parse(v); } catch { return null; } };
const writeJson = (k: string, v: unknown) => { try { local?.setItem(k, JSON.stringify(v)); } catch { /* private mode or full */ } };

/** The weights on this device, as last read or written. */
export const gravityWeights = signal<Weights>(parseWeights(readJson(WEIGHTS_KEY)));

/** The Tabs lens's order. Only used while the lab is on; "recent" is today's order. */
export const tabsSortPref = signal<TabsSort>((() => { const v = readJson(SORT_KEY); return isTabsSort(v) ? v : "recent"; })());
export function setTabsSort(s: TabsSort) { tabsSortPref.value = s; writeJson(SORT_KEY, s); }
/** The order the Tabs lens uses now: by weight only with the lab on and that sort picked. */
export const tabsSort = computed<TabsSort>(() => (labGravity.value ? tabsSortPref.value : "recent"));

/** A row's weight now. Reads `gravityWeights`, so a component using it follows changes. */
export function weightOf(e: SbEntry, now: number = Date.now()): number {
  return decayed(gravityWeights.value[keyOf(e)], now);
}

const appPrivate = (appId: string) => sidebarRowsPrivate(appById.peek().get(appId)?.manifest);
const visible = () => typeof document === "undefined" || document.visibilityState !== "hidden";

/** The focused tab that may carry weight, or null (none, not a tab, pinned, private, or the window is hidden). */
export function focusKeyOf(list: readonly SbEntry[], isPrivate: (appId: string) => boolean = appPrivate, shown = visible()): string | null {
  if (!shown) return null;
  const e = list.find((x) => x.selected);
  return e && gravityEligible(e, isPrivate(e.appId)) ? keyOf(e) : null;
}

let track: GravityTrack = GRAVITY_IDLE;
const sameWeights = (a: Weights, b: Weights) => a === b || JSON.stringify(serializeWeights(a)) === JSON.stringify(serializeWeights(b));

/**
 * One step of the recorder: credit the visit being timed, follow the focus, forget rows that are private now, prune, save.
 * Reads storage first so two windows add to the same weights. Does nothing with the lab off.
 */
export function gravityTick(now: number = Date.now(), list: readonly SbEntry[] = entries.peek()): void {
  if (!labGravity.peek()) { track = GRAVITY_IDLE; return; }
  const stored = parseWeights(readJson(WEIGHTS_KEY));
  const step = gravityStep(stored, track, focusKeyOf(list), now);
  track = step.track;
  const priv = list.filter((e) => e.kind === "tab" && (e.private ?? appPrivate(e.appId))).map(keyOf);
  const next = pruneWeights(forgetWeights(step.weights, priv), now);
  if (next !== stored) writeJson(WEIGHTS_KEY, serializeWeights(next));
  if (!sameWeights(next, gravityWeights.peek())) gravityWeights.value = next;
}

let wired = false;
/** Follow the focus while the lab is on. Idempotent; called once by the sidebar. */
export function wireGravity(): void {
  if (wired) return;
  wired = true;
  // Every change of the rows (the focus moves, a tab turns private) or of the switch is a step.
  effect(() => {
    const on = labGravity.value;
    const list = entries.value;
    if (!on) { track = GRAVITY_IDLE; return; }
    gravityTick(Date.now(), list);
  });
  // Dwell keeps adding while a tab stays focused; hiding the window ends the visit.
  visibleInterval(() => gravityTick(), TICK_MS);
  if (typeof document !== "undefined") document.addEventListener("visibilitychange", () => gravityTick());
  if (typeof window !== "undefined") {
    window.addEventListener("storage", (ev) => {
      if (ev.key === WEIGHTS_KEY) gravityWeights.value = parseWeights(readJson(WEIGHTS_KEY));
      else if (ev.key === SORT_KEY) { const v = readJson(SORT_KEY); if (isTabsSort(v)) tabsSortPref.value = v; }
    });
  }
}

/** Test hook: forget the visit being timed and the wiring, and read storage again. */
export function resetGravityForTest(): void {
  track = GRAVITY_IDLE;
  wired = false;
  gravityWeights.value = parseWeights(readJson(WEIGHTS_KEY));
  const v = readJson(SORT_KEY);
  tabsSortPref.value = isTabsSort(v) ? v : "recent";
}
