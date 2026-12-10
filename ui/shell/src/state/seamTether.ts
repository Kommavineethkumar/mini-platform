// Living seams, the pop-out's tether (docs/design/mini-vision/shell.html#living-seams: "A pop-out keeps a tether to the
// seam it left, so merging it back restores the ledger"). The seam log names each pane by its layout item id. A pane that
// moves to its own window leaves this window's layout, and when it comes back (the pop-out's "Move back", or a merge or a
// magnet snap that hands it to this window) it is a new item with a new id, so the crossings it had here would no longer
// be drawn on any divider. A tether remembers, for a pane that left with crossings in the log, which view it was and its
// old id; when that view comes back to this window, its crossings are moved onto the new pane, and the divider beside it
// shows its ledger again (Go to where it came from, Undo and Take the change included).
//
// Only a view that comes back through the return paths is matched (store.ts `paneMoves.came`: `absorbViews`, and the
// pop-out's `popBack` in main.tsx): the same view opened afresh from the launcher starts its own ledger. A tether keeps ids only (the app, the
// view, its params as a key, the old item id), in memory, for this window, and is forgotten with the log: when the lab goes
// off, on Clear seams, and on reload. What a pane records while it is out in its own window stays in that window's log.
import { announce } from "./announce";
import { labSeams } from "./labs";
import type { Seam, SeamEnd } from "./seams";
import { seamLog } from "./seamsSession";
import { appById, paneMoves } from "./store";

/** A view that left or came back: its layout item and what it shows. */
export interface TetherView { id: string; appId: string; viewId: string; params?: unknown }

/** One pane that left this window with crossings in the log. Ids only. */
export interface SeamTether { app: string; view: string; params: string; item: string; at: number }

/** The most tethers this window keeps; the oldest go first. */
export const TETHER_CAP = 20;

const paramsKey = (p: unknown): string => { try { return JSON.stringify(p ?? null) ?? "null"; } catch { return "?"; } };

let tethers: SeamTether[] = [];

/** The tethers held now, oldest first (for tests and the Labs page). */
export const seamTethers = (): readonly SeamTether[] => tethers;

/** How many crossings in `log` have pane `item` at either end. */
export const crossingsOf = (log: readonly Seam[], item: string): number => log.filter((s) => s.from.item === item || s.to.item === item).length;

/**
 * `log` with pane `from` renamed `to` at both ends of every crossing. A crossing that would then join the pane to itself
 * (the view came back into the very pane it had crossed with) is dropped: nothing crossed between two panes. Never changes `log`.
 */
export function retether(log: readonly Seam[], from: string, to: string): Seam[] {
  if (from === to) return log.slice();
  const move = (e: SeamEnd): SeamEnd => (e.item === from ? { ...e, item: to } : e);
  const out: Seam[] = [];
  for (const s of log) {
    if (s.from.item !== from && s.to.item !== from) { out.push(s); continue; }
    const next = { ...s, from: move(s.from), to: move(s.to) };
    if (next.from.item && next.from.item === next.to.item) continue;
    out.push(next);
  }
  return out;
}

/**
 * The tether a view coming back as `v` takes: the latest with the same app, view and params, else the latest with the same
 * app and view (its params may have moved on while it was out, as a Notes pop-out showing another note). -1 when none.
 */
export function tetherFor(list: readonly SeamTether[], v: TetherView): number {
  const key = paramsKey(v.params);
  for (let i = list.length - 1; i >= 0; i--) { const t = list[i]; if (t && t.app === v.appId && t.view === v.viewId && t.params === key) return i; }
  for (let i = list.length - 1; i >= 0; i--) { const t = list[i]; if (t && t.app === v.appId && t.view === v.viewId) return i; }
  return -1;
}

/**
 * Views are leaving this window for another (store.ts `letGo`). Each one that has crossings in the log gets a tether. With
 * the lab off, nothing. Returns how many tethers were made.
 */
export function tetherLeaving(views: readonly TetherView[], at: number = Date.now()): number {
  if (!labSeams.peek()) return 0;
  const log = seamLog.peek();
  let n = 0;
  for (const v of views) {
    if (!v.id || !crossingsOf(log, v.id)) continue;
    tethers = [...tethers.filter((t) => t.item !== v.id), { app: v.appId, view: v.viewId, params: paramsKey(v.params), item: v.id, at }];
    n++;
  }
  if (tethers.length > TETHER_CAP) tethers = tethers.slice(tethers.length - TETHER_CAP);
  return n;
}

/** What a screen reader hears when a view came back with its crossings: kinds and counts only. */
export function tetherBackLine(name: string, n: number): string {
  return `${name} is back, with its ${n === 1 ? "crossing" : `${n} crossings`} in the seam ledger.`;
}

/**
 * Views came back into this window as new panes (a pop-out moved back, a merge, a magnet snap). Each that matches a tether
 * takes back its crossings, and the tether is spent. With the lab off, nothing. `nameOf` gives the app's name for the
 * live region. Returns how many crossings were moved onto the panes that came back.
 */
export function tetherReturned(views: readonly TetherView[], nameOf: (appId: string, viewId: string) => string = (a) => a): number {
  if (!labSeams.peek() || !tethers.length) return 0;
  let log = seamLog.peek();
  let moved = 0, changed = false;
  const said: string[] = [];
  for (const v of views) {
    if (!v.id) continue;
    const i = tetherFor(tethers, v);
    const t = tethers[i];
    if (!t) continue;
    tethers = tethers.filter((_, k) => k !== i);
    if (t.item === v.id) continue;
    const before = crossingsOf(log, t.item);
    if (!before) continue;
    log = retether(log, t.item, v.id);
    changed = true;
    const now = crossingsOf(log, v.id);
    moved += now;
    if (now) said.push(tetherBackLine(nameOf(v.appId, v.viewId), now));
  }
  if (changed) seamLog.value = log;
  if (said.length) announce(said.join(" "));
  return moved;
}

/** Forget every tether. */
export function clearTethers(): void { tethers = []; }

// The tethers go with the log: the lab off, Clear seams and a reload all forget them.
seamLog.subscribe((l) => { if (!l.length) clearTethers(); });
labSeams.subscribe((on) => { if (!on) clearTethers(); });

/** The app's name for the live region (never a pane's title, which can carry words from inside it). */
const appName = (appId: string): string => appById.peek().get(appId)?.manifest.name ?? appId;

paneMoves.left.push((items) => { tetherLeaving(items); });
paneMoves.came.push((items) => { tetherReturned(items, appName); });
