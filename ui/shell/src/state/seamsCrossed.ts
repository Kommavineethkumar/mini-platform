// Living seams, crossings that apps report (`seam.crossed`, `mini.seam.crossed`, CONTRACT § 5 "Seam crossings"). Pastes
// and drops inside an app frame never reach the shell, so an app may say that something arrived from outside it: the kind
// and how, never the thing. The shell records it with the frame's pane as `to` and, as `from`, the most recent other pane
// the person was in, from this window's focus history, within a few seconds. When it cannot tell, it records nothing:
// a seam on the wrong pair would say something that did not happen.
//
// Nothing here is kept with the lab (`labs.seams`) off, and turning it off forgets the focus history too. In memory only.
import { focusedId, layout } from "./store";
import { findItem } from "./layout";
import { labSeams } from "./labs";
import { recordSeam } from "./seamsSession";
import type { SeamContent, SeamEnd } from "./seams";

/** How long after the person left a pane a crossing may still be said to come from it. */
export const CROSSING_WINDOW_MS = 5000;
/** The fewest milliseconds between two reports from one pane that are looked at (the SDK sends no faster). */
export const CROSSING_INTERVAL_MS = 1000;
/** How many earlier panes the focus history keeps. */
export const FOCUS_TRAIL_CAP = 8;

/** A pane the person was in, and when they left it (ms since the epoch). */
export interface FocusStep { end: SeamEnd & { item: string }; until: number }

/** `trail` with `step` added at the end, keeping the latest `cap`. Never changes `trail`. */
export function addStep(trail: readonly FocusStep[], step: FocusStep, cap = FOCUS_TRAIL_CAP): FocusStep[] {
  const next = [...trail, step];
  return next.length > cap ? next.slice(next.length - cap) : next;
}

/**
 * Where a crossing into `to` came from, or null when that cannot be told. A drop may come from the pane the person is in
 * now (they dragged out of it); otherwise it is the pane they left most lately, other than `to`, at most `windowMs` ago.
 */
export function crossingSource(trail: readonly FocusStep[], focused: (SeamEnd & { item: string }) | null, to: SeamEnd, via: "paste" | "drop", now: number, windowMs = CROSSING_WINDOW_MS): SeamEnd | null {
  if (!to.item) return null;
  if (via === "drop" && focused && focused.item !== to.item) return { app: focused.app, item: focused.item };
  for (let i = trail.length - 1; i >= 0; i--) {
    const s = trail[i];
    if (!s || s.end.item === to.item) continue;
    if (s.until > now || now - s.until > windowMs) return null;
    return { app: s.end.app, item: s.end.item };
  }
  return null;
}

/** Per pane: whether a report at `now` is looked at (at most one per `intervalMs`). Pure apart from its own map. */
export function createCrossingGate(intervalMs = CROSSING_INTERVAL_MS) {
  const last = new Map<string, number>();
  return (pane: string, now: number): boolean => {
    const was = last.get(pane);
    if (was !== undefined && now - was < intervalMs && now >= was) return false;
    last.set(pane, now);
    if (last.size > 64) for (const k of [...last.keys()].slice(0, last.size - 64)) last.delete(k);
    return true;
  };
}

// ---------------------------------------------------------------- the session's focus history

let trail: FocusStep[] = [];
let current: (SeamEnd & { item: string }) | null = null;
let gate = createCrossingGate();

const endOf = (id: string | null): (SeamEnd & { item: string }) | null => {
  const it = findItem(layout.peek(), id);
  return it ? { app: it.appId, item: it.id } : null;
};

focusedId.subscribe((id) => {
  const next = endOf(id);
  if (labSeams.peek() && current && current.item !== next?.item) trail = addStep(trail, { end: current, until: Date.now() });
  current = next;
});

labSeams.subscribe((on) => { if (!on) { trail = []; gate = createCrossingGate(); } });

/** The focus history (for tests). */
export const focusTrailNow = (): readonly FocusStep[] => trail;

/**
 * An app frame reported a crossing into its pane `to`. Recorded only with the lab on, at most once a second per pane, and
 * only when the pane it came from is known. True when a seam was recorded.
 */
export function recordAppCrossing(to: SeamEnd, c: { kind: SeamContent; via: "paste" | "drop" }, at: number = Date.now()): boolean {
  if (!labSeams.peek() || !to.item) return false;
  if (!gate(to.item, at)) return false;
  const focused = endOf(focusedId.peek());
  const from = crossingSource(trail, focused, to, c.via, at);
  if (!from) return false;
  return recordSeam({ from, to, kind: c.via, content: c.kind }, at);
}
