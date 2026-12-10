// Gravity (lab `labs.gravity`, design hub queue row 12): the recorder behind the tab weights in sidebarModel.ts. While the lab is
// on it watches which sidebar tab is focused (the `selected` row) and credits visits and dwell to it; with the lab off it records
// nothing and the Tabs lens sorts as it always has. Weights stay on this device (localStorage, at most `GRAVITY.maxKeys`), like the
// sidebar's other per-row state, and are never kept for a pinned, private or redacted row. Floating back (a tab visited
// `GRAVITY.floatVisits` times within `GRAVITY.floatWindowMs`) adds `GRAVITY.floatBoost` once and lights the row's cue for `CUE_MS`;
// the visits it counts are kept in memory only. A tab on screen in a pane other than the focused one holds its weight and counts as
// seen (`holdOnScreen`, the hub's "anything in a pane stays full"), so a page kept open beside the work does not fade or sink.
import { computed, effect, signal } from "@preact/signals";
import { sidebarRowsPrivate } from "@mini/types";
import { labGravity } from "./labs";
import { entries } from "./sidebar";
import {
  GRAVITY, GRAVITY_IDLE, addWeight, decayed, forgetWeights, gravityEligible, gravityStep, holdOnScreen, isTabsSort, keyOf, lastVisitOf, noteVisit,
  parseWeights, pruneWeights, serializeWeights, type GravityTrack, type Returns, type SbEntry, type TabsSort, type Weight, type Weights,
} from "./sidebarModel";
import { appById, focusedId, layout } from "./store";
import type { ShellLayout } from "./layout";
import { paneMap } from "./threadModel";
import { visibleInterval } from "./visibleInterval";

const WEIGHTS_KEY = "mini.sidebar.gravity";
const SORT_KEY = "mini.sidebar.tabsSort";
/** How often a long visit's dwell is credited while the window is visible. */
const TICK_MS = 15_000;
/** How long a tab that floated back shows its cue. */
export const CUE_MS = 4_000;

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

/** When a row was last visited (its last credited weight or its own time). Reads `gravityWeights`. */
export function lastVisit(e: SbEntry, now: number = Date.now()): number {
  return lastVisitOf(e, gravityWeights.value[keyOf(e)], now);
}

/** Tabs that floated back in the last `CUE_MS` (by `keyOf`): the Tabs lens shows a brief cue on them in the weight sort. */
export const floated = signal<ReadonlySet<string>>(new Set());
const cueTimers = new Map<string, ReturnType<typeof setTimeout>>();
function cue(key: string) {
  floated.value = new Set([...floated.peek(), key]);
  const old = cueTimers.get(key);
  if (old) clearTimeout(old);
  cueTimers.set(key, setTimeout(() => {
    cueTimers.delete(key);
    const next = new Set(floated.peek()); next.delete(key); floated.value = next;
  }, CUE_MS));
}

const appPrivate = (appId: string) => sidebarRowsPrivate(appById.peek().get(appId)?.manifest);
const visible = () => typeof document === "undefined" || document.visibilityState !== "hidden";

/** The focused tab that may carry weight, or null (none, not a tab, pinned, private, or the window is hidden). */
export function focusKeyOf(list: readonly SbEntry[], isPrivate: (appId: string) => boolean = appPrivate, shown = visible()): string | null {
  if (!shown) return null;
  const e = list.find((x) => x.selected);
  return e && gravityEligible(e, isPrivate(e.appId)) ? keyOf(e) : null;
}

/**
 * The tabs on screen in a pane that may carry weight, other than the focused one (its visit is timed instead): each pane's active
 * row, as the sidebar's pane map reads it. None while the window is hidden, and none with a single pane (its tab is the focused one).
 */
export function onScreenKeysOf(
  list: readonly SbEntry[], l: ShellLayout = layout.peek(), focusId: string | null = focusedId.peek(),
  isPrivate: (appId: string) => boolean = appPrivate, shown = visible(),
): string[] {
  if (!shown) return [];
  const map = paneMap(l, focusId, list);
  return list.filter((e) => !e.selected && gravityEligible(e, isPrivate(e.appId)) && map.paneOf(e) !== null).map(keyOf);
}

let track: GravityTrack = GRAVITY_IDLE;
let returns: Returns = {};
/** What each tab on screen holds (`holdOnScreen`), in memory only. */
let held: Record<string, number> = {};
const sameWeights = (a: Weights, b: Weights) => a === b || JSON.stringify(serializeWeights(a)) === JSON.stringify(serializeWeights(b));

/**
 * One step of the recorder: credit the visit being timed, follow the focus, forget rows that are private now, prune, save.
 * Reads storage first so two windows add to the same weights. Does nothing with the lab off.
 */
export function gravityTick(now: number = Date.now(), list: readonly SbEntry[] = entries.peek()): void {
  if (!labGravity.peek()) { track = GRAVITY_IDLE; returns = {}; held = {}; return; }
  const stored = parseWeights(readJson(WEIGHTS_KEY));
  const step = gravityStep(stored, track, focusKeyOf(list), now);
  track = step.track;
  const hold = holdOnScreen(step.weights, held, onScreenKeysOf(list), now);
  held = hold.held;
  let weights = hold.weights;
  if (step.visited) {
    const r = noteVisit(returns, step.visited, now);
    returns = r.returns;
    if (r.floated) { weights = addWeight(weights, step.visited, GRAVITY.floatBoost, now); cue(step.visited); }
  }
  const priv = list.filter((e) => e.kind === "tab" && (e.private ?? appPrivate(e.appId))).map(keyOf);
  if (priv.length) returns = Object.fromEntries(Object.entries(returns).filter(([k2]) => !priv.includes(k2)));
  const next = pruneWeights(forgetWeights(weights, priv), now);
  if (next !== stored) writeJson(WEIGHTS_KEY, serializeWeights(next));
  if (!sameWeights(next, gravityWeights.peek())) gravityWeights.value = next;
}

/**
 * Bring sunk tabs back on the person's press (the related-tabs offer, gravityResurface.ts): each gets `GRAVITY.floatBoost` and
 * counts as visited now, so it leaves Later and floats up with the "back" cue. Returns an undo that puts back each weight as it
 * was, but only for a tab whose weight is still the one this press wrote (a visit since keeps its own). Does nothing with the
 * lab off, or for a key that may not carry weight (`keys` come from rows the weight sort sank, never pinned).
 */
export function liftTabs(keys: readonly string[], now: number = Date.now()): () => number {
  if (!labGravity.peek() || !keys.length) return () => 0;
  const stored = parseWeights(readJson(WEIGHTS_KEY));
  const before = new Map(keys.map((k) => [k, stored[k]] as const));
  let next = stored;
  for (const k of keys) next = addWeight(next, k, GRAVITY.floatBoost, now);
  const wrote = new Map(keys.map((k) => [k, next[k]] as const));
  writeJson(WEIGHTS_KEY, serializeWeights(next));
  gravityWeights.value = next;
  for (const k of keys) cue(k);
  return () => {
    // Switched off since the press: the lab writes nothing more, so the weights stay as they are.
    if (!labGravity.peek()) return 0;
    const cur = parseWeights(readJson(WEIGHTS_KEY));
    const out: Record<string, Weight> = { ...cur };
    let n = 0;
    for (const [k, w] of wrote) {
      const c = cur[k];
      // Stored weights are rounded to 3 places, so compare as stored.
      if (!c || !w || c.at !== w.at || Math.abs(c.w - w.w) > 0.001) continue;
      const was = before.get(k);
      if (was) out[k] = was; else delete out[k];
      n++;
    }
    if (n) { writeJson(WEIGHTS_KEY, serializeWeights(out)); gravityWeights.value = out; }
    return n;
  };
}

/** Related-tabs offers the person said "Not now" to this session (by `Resurface.id`), so the same offer does not come back. */
export const resurfaceNotNow = signal<ReadonlySet<string>>(new Set());
export function notNowResurface(id: string) { resurfaceNotNow.value = new Set([...resurfaceNotNow.peek(), id]); }

let wired = false;
/** Follow the focus while the lab is on. Idempotent; called once by the sidebar. */
export function wireGravity(): void {
  if (wired) return;
  wired = true;
  // Every change of the rows (the focus moves, a tab turns private) or of the switch is a step.
  effect(() => {
    const on = labGravity.value;
    const list = entries.value;
    // A pane opened, closed or refocused changes what is on screen.
    void layout.value; void focusedId.value;
    if (!on) {
      track = GRAVITY_IDLE;
      returns = {};
      held = {};
      for (const t of cueTimers.values()) clearTimeout(t);
      cueTimers.clear();
      if (floated.peek().size) floated.value = new Set();
      return;
    }
    gravityTick(Date.now(), list);
  });
  // Dwell keeps adding while a tab stays focused; hiding the window ends the visit.
  // The clock and the listener exist only while the lab is on: with it off nothing is left running.
  effect(() => {
    if (!labGravity.value) return undefined;
    const stop = visibleInterval(() => gravityTick(), TICK_MS);
    const onVisibility = (): void => gravityTick();
    if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stop();
      if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onVisibility);
    };
  });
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
  returns = {};
  held = {};
  for (const t of cueTimers.values()) clearTimeout(t);
  cueTimers.clear();
  floated.value = new Set();
  resurfaceNotNow.value = new Set();
  wired = false;
  gravityWeights.value = parseWeights(readJson(WEIGHTS_KEY));
  const v = readJson(SORT_KEY);
  tabsSortPref.value = isTabsSort(v) ? v : "recent";
}
