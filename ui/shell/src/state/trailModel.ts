// Where the person has been in this window, step by step, so Back and Forward can walk it (state/trail.ts keeps it;
// docs/design/app-switcher.md). Pure: no signals, no DOM.
//
// A stop is what the stage showed: the views side by side, and in each the item its app said it showed (a note, a tab, a board).
// Moving the focus between two panes is not a stop, and neither is a new width: Back goes to another place, never to the same one.

export interface StopPane {
  appId: string;
  viewId: string;
  /** The view that showed it. It comes back as itself while it is still running. */
  item: string;
  /** The item of the app it showed, by its sidebar row's id; null when the app names none. */
  row: string | null;
  /** The app's name, and what it was showing, as they were then. Memory only. */
  app: string;
  title: string;
  /** A page of Mini's own: which part of it. */
  sub?: string;
}
export interface Stop {
  panes: StopPane[];
  /** Which pane had the keyboard. */
  front: number;
  /** The panes' share of the width; they add up to 1. */
  shares: number[];
  at: number;
}
export interface Trail { readonly stops: readonly Stop[]; readonly i: number }

export const emptyTrail: Trail = { stops: [], i: -1 };
/** Stops kept for one workspace: the oldest go first. */
export const TRAIL_MAX = 60;

const paneKey = (p: StopPane): string => [p.appId, p.viewId, p.row ?? p.sub ?? ""].join("\u001f");
/** What makes two stops the same place. */
export const stopKey = (s: Stop): string => s.panes.map(paneKey).join("\u001e");

/** `b` is `a` with an app's item named for the first time: the app was still starting, and nobody went anywhere. */
function settles(a: Stop, b: Stop): boolean {
  return a.panes.length === b.panes.length && a.panes.every((p, k) => {
    const q = b.panes[k];
    return !!q && p.appId === q.appId && p.viewId === q.viewId && p.item === q.item && (p.row === q.row || p.row === null) && p.sub === q.sub;
  });
}

/** The person is at `s`. The same place keeps its stop, with what is new on it; another one is the next stop, and what was ahead is gone. */
export function visit(t: Trail, s: Stop): Trail {
  const here = t.stops[t.i];
  if (here && (stopKey(here) === stopKey(s) || settles(here, s))) return withStop(t, s);
  const stops = [...t.stops.slice(0, t.i + 1), s].slice(-TRAIL_MAX);
  return { stops, i: stops.length - 1 };
}

/** The stop the person is at, as it is now. The same trail when nothing on it changed. */
export function withStop(t: Trail, s: Stop): Trail {
  const here = t.stops[t.i];
  if (!here || sameStop(here, s)) return t;
  return { stops: t.stops.map((x, k) => (k === t.i ? { ...s, at: x.at } : x)), i: t.i };
}
const sameStop = (a: Stop, b: Stop): boolean => a.front === b.front && a.panes.length === b.panes.length
  && a.shares.every((w, k) => Math.abs(w - (b.shares[k] ?? 0)) < 0.005)
  && a.panes.every((p, k) => { const q = b.panes[k]; return !!q && paneKey(p) === paneKey(q) && p.item === q.item && p.title === q.title && p.app === q.app; });

/** The nearest stop before (-1) or after (1) this one that can still be shown, or null. A stop that looks like this one is passed over. */
export function nextStop(t: Trail, dir: -1 | 1, can: (s: Stop) => boolean): number | null {
  const here = t.stops[t.i];
  for (let k = t.i + dir; k >= 0 && k < t.stops.length; k += dir) {
    const s = t.stops[k];
    if (s && can(s) && (!here || stopKey(s) !== stopKey(here))) return k;
  }
  return null;
}

/** The places of the trail, the newest first, each once and never the one the person is at: what a list of them shows. */
export function placesBeen(t: Trail, can: (s: Stop) => boolean, max: number): { stop: Stop; index: number }[] {
  const here = t.stops[t.i];
  const seen = new Set(here ? [stopKey(here)] : []);
  const out: { stop: Stop; index: number }[] = [];
  for (let k = t.stops.length - 1; k >= 0 && out.length < max; k--) {
    const s = t.stops[k];
    if (!s || seen.has(stopKey(s))) continue;
    seen.add(stopKey(s));
    if (can(s)) out.push({ stop: s, index: k });
  }
  return out;
}

/** A stop in words: "Launch plan, Notes" or "Notes and Browser". */
export function stopWords(s: Stop): string {
  const [one, two, three] = s.panes;
  if (!one) return "";
  if (!two) return one.title && one.title !== one.app ? `${one.title}, ${one.app}` : one.app;
  return three ? `${one.app}, ${two.app} and ${three.app}` : `${one.app} and ${two.app}`;
}
