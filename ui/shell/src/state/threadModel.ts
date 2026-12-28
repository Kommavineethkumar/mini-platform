// Pure logic for the "Thread" sidebar layout (docs/design/sidebar-redesign/DESIGN.md, direction E "Thread + Lens", and its
// "Adaptive sidebar" section). No signals, no DOM: unit-tested. The piles, colours, Later and clock come from sidebarModel.ts.
//
//   Lens (one tap apart, the same rows re-sorted):
//     Day    ("Thread"): stacks as beads on a time spine, newest first; the active stack open, a Now marker on top, stacks not
//                        touched since this part of the day folded into one "Earlier today" row, a tray for loose tabs, Later.
//     Stacks:            the groups in the person's own order, the active ones open, loose tabs last.
//     Tabs:              one flat list by recency with the group colour on each row, "Earlier today" folded.
//   Adaptive:
//     appContext   which apps are in front (the focused one and every app on screen) and which step back (dimmed, never hidden).
//     defaultLens  what a first-time app gets, from what it publishes.
//     paneMap      the split as a small proportional map, and which pane holds a row.

import { BROWSER_APP_ID } from "./startPage";
import { columnSlots, dockOf, type ShellLayout, type ViewItem } from "./layout";
import {
  colorOf, foldCutoff, foldLabel, foldsAwayFlat, hourLabel, keyOf, laterOf, needsPerson, nowLabel, pilesOf, presentFlat, spineLabel, splitMixed, startOfDay, timeOf,
  type EntryKind, type Pile, type SbEntry,
} from "./sidebarModel";

/** The start of hour `h` (0 to 23) of the day `t` falls on. */
const hourOf = (t: number, h: number) => { const d = new Date(t); d.setHours(h, 0, 0, 0); return d.getTime(); };

// ---------------------------------------------------------------- lenses

export type Lens = "day" | "stacks" | "tabs";
export const LENSES: { id: Lens; label: string; hint: string }[] = [
  { id: "day", label: "Day", hint: "Your groups on today's timeline" },
  // Shown as "Groups": a plain word for what this lens lists. The id stays "stacks" so saved choices keep working.
  { id: "stacks", label: "Groups", hint: "Groups in your own order" },
  { id: "tabs", label: "Tabs", hint: "Open tabs and recent workspace items" },
];
export const isLens = (v: unknown): v is Lens => LENSES.some((l) => l.id === v);

// Publishing a tab order opts an app into a stable tab list. Explicit per-app lens choices still win.
const orderedTab = (e: SbEntry) => e.kind === "tab" && e.order !== undefined;

const KIND_LENS: Record<EntryKind, Lens> = { tab: "day", task: "stacks", item: "stacks", session: "tabs", chat: "tabs", run: "tabs" };

/**
 * The lens a first-time app gets, from what it publishes: ordered tabs → Tabs, unordered tabs → Day; mostly tasks or items → Stacks; mostly chats,
 * runs or sessions → Tabs; nothing (or no app) → Day. A tie goes to Day, then Stacks.
 */
export function defaultLens(appId: string | null | undefined, entries: readonly SbEntry[]): Lens {
  if (!appId) return "day";
  const n: Record<Lens, number> = { day: 0, stacks: 0, tabs: 0 };
  for (const e of entries) if (e.appId === appId) n[orderedTab(e) ? "tabs" : KIND_LENS[e.kind]]++;
  // Keep the tab list in place through the gap between closing the last tab and opening its replacement.
  if (appId === BROWSER_APP_ID && !n.tabs && !n.stacks && !n.day) return "tabs";
  let best: Lens = "day";
  if (n.stacks > n[best]) best = "stacks";
  if (n.tabs > n[best]) best = "tabs";
  return best;
}

// ---------------------------------------------------------------- the open app

/** Which apps are in front. Entries of any other app are "back": they stay where they are, at lower contrast. */
export interface AppContext {
  focusedAppId: string | null;
  /** App ids in front: the focused app and every app on screen. */
  forward: ReadonlySet<string>;
  /** Keys (`keyOf`) of the entries that step back. Empty when nothing is in front, so the list never dims as a whole. */
  back: ReadonlySet<string>;
}

export function appContext(focusedAppId: string | null | undefined, onScreenAppIds: Iterable<string>, entries: readonly SbEntry[]): AppContext {
  const forward = new Set(onScreenAppIds);
  if (focusedAppId) forward.add(focusedAppId);
  const back = new Set<string>();
  // Dimming means "this app is in front"; with none of the rows in front (Settings is focused, say) it would only grey the lot.
  if (entries.some((e) => forward.has(e.appId))) for (const e of entries) if (!forward.has(e.appId)) back.add(keyOf(e));
  return { focusedAppId: focusedAppId ?? null, forward, back };
}
export const NO_CONTEXT: AppContext = appContext(null, [], []);

export const isBack = (ctx: AppContext, e: SbEntry) => ctx.back.has(keyOf(e));
/** 0 the focused app, 1 another app on screen, 2 the rest: Stacks and Tabs sort by this first (stable within a rank). */
export const appRank = (ctx: AppContext, appId: string): 0 | 1 | 2 => (appId === ctx.focusedAppId ? 0 : ctx.forward.has(appId) ? 1 : 2);
const pileRank = (ctx: AppContext, p: Pile) => Math.min(...p.entries.map((e) => appRank(ctx, e.appId)));
/** The focused app's own list (its notes, chats or sessions, never a group of tabs): the app in front is opened out (D127). */
const ownPile = (ctx: AppContext, p: Pile) => p.entries.some((e) => e.appId === ctx.focusedAppId && e.kind !== "tab");
const pileForward = (ctx: AppContext, p: Pile) => p.entries.some((e) => !isBack(ctx, e));

/** The apps with a view on screen: the visible columns, the dock and the sidebar panel. */
export function onScreenApps(layout: ShellLayout): string[] {
  const ids = new Set<string>();
  for (const it of columnSlots(layout, layout.mode)) if (it) ids.add(it.appId);
  for (const it of layout.items) if (it.slot === "dock" || it.slot === "sidebar-panel") ids.add(it.appId);
  return [...ids];
}

/**
 * Keys of the rows on screen: each visible column's, the dock's and the sidebar panel's active row. A row with no
 * `ownerInstance` counts only when exactly one visible view shows its app (the rule of `paneOf`, with one pane too).
 */
export function onScreenKeys(layout: ShellLayout, entries: readonly SbEntry[]): Set<string> {
  const visible: ViewItem[] = [];
  for (const it of columnSlots(layout, layout.mode)) if (it) visible.push(it);
  for (const it of layout.items) if (it.slot === "dock" || it.slot === "sidebar-panel") visible.push(it);
  const ids = new Set(visible.map((it) => it.id));
  const views = new Map<string, number>();
  for (const it of visible) views.set(it.appId, (views.get(it.appId) ?? 0) + 1);
  const keys = new Set<string>();
  for (const e of entries) {
    if (!e.state?.active) continue;
    if (e.ownerInstance ? ids.has(e.ownerInstance) : views.get(e.appId) === 1) keys.add(keyOf(e));
  }
  return keys;
}

// ---------------------------------------------------------------- shared

type Later = { entry: SbEntry; label: string }[];
/** Favourites live in the grid above the list; everything else is on it. */
const listed = (entries: readonly SbEntry[], now: number) => presentFlat(entries, now).filter((e) => !(e.pinned && (e.kind === "tab" || e.kind === "item")));
/** An entry nobody has a time for counts as now, like Day's "current" hour. */
const stamp = (e: SbEntry, now: number) => (e.state?.active ? now : timeOf(e) ?? now);
const isActive = (e: SbEntry) => !!(e.selected || e.state?.active);
/** A pile an agent is working in: its row says so (`agent`) and is running or is a run. */
const isLive = (p: Pile) => p.entries.some((e) => e.state?.agent && (e.state.loading || e.kind === "run"));

// ---------------------------------------------------------------- Day lens ("Thread")

export interface Bead {
  /** The pile's id (`g:<appId>:<groupId>`, `k:chat`, …). */
  id: string;
  pile: Pile;
  /** Latest activity in the stack. */
  time: number;
  /** `3 PM`: where the bead sits on the spine. */
  label: string;
  color: string;
  /** The open stack: its rows are listed under the bead. */
  open: boolean;
  /** An agent is working in it. */
  live: boolean;
  /** The focused app or an app on screen is in it: it keeps full strength. */
  forward: boolean;
}
export interface RibbonHour { hour: number; label: string; segs: { id: string; color: string; n: number }[] }
export interface ThreadModel {
  now: { label: string };
  /** Newest first. */
  beads: Bead[];
  /** Stacks untouched since this part of the day began, as one foldable row (never the open one). */
  earlier: { label: string; beads: Bead[] } | null;
  /** Tabs in no group. */
  loose: SbEntry[];
  /** Is one of them the tab on screen: the tray opens itself. */
  looseActive: boolean;
  later: Later;
  /** Tabs touched per hour today, coloured by stack: the 24-hour ribbon behind the Now marker. Tabs closed today count at the hour they closed. */
  ribbon: RibbonHour[];
}

/** `chosen` value: the person folded the open stack, so none is open. */
export const NO_PILE = "-";
/** The colour of the loose tray on the ribbon. */
export const LOOSE_COLOR = "var(--sb-label3)";

/**
 * The open stack is the one the person picked (`chosen`, or `NO_PILE` for none), else the one holding the selected row, else
 * one holding an active row, else (when no loose tab is on screen) the newest. `closed` are today's closed tabs
 * (state/sidebarHistory.ts): they are on the ribbon only, at the hour each one closed, in its stack's colour.
 */
export function buildThread(entries: readonly SbEntry[], now: number, appName: (appId: string) => string = (a) => a, ctx: AppContext = NO_CONTEXT, chosen?: string | null, closed: readonly SbEntry[] = []): ThreadModel {
  const live = listed(entries, now);
  const { piles, loose } = pilesOf(live, appName);
  const timed = piles.map((pile, i) => {
    let maxT = -Infinity;
    let hasSel = 0;
    let hasAct = false;
    for (const e of pile.entries) {
      const t = stamp(e, now);
      if (t > maxT) maxT = t;
      if (e.selected) hasSel = 1;
      if (e.state?.active) hasAct = true;
    }
    return { pile, i, time: maxT, hasSel, hasAct, rank: pileRank(ctx, pile) };
  });
  timed.sort((a, b) => b.time - a.time || b.hasSel - a.hasSel || a.rank - b.rank || a.i - b.i);

  let openId: string | null = null;
  if (chosen === NO_PILE) openId = null;
  else if (chosen && piles.some((p) => p.id === chosen)) openId = chosen;
  else {
    let firstSel: string | null = null;
    let firstAct: string | null = null;
    for (const p of piles) {
      for (const e of p.entries) {
        if (!firstSel && e.selected) firstSel = p.id;
        if (!firstAct && e.state?.active) firstAct = p.id;
      }
      if (firstSel) break;
    }
    openId = firstSel ?? firstAct;
    if (!openId && !loose.some(isActive)) openId = timed[0]?.pile.id ?? null;
  }

  const cutoff = foldCutoff(now);
  const beads: Bead[] = [];
  const old: Bead[] = [];
  const fresh: Bead[] = [];
  let earliest = Infinity;
  for (const { pile, time } of timed) {
    const b: Bead = {
      id: pile.id, pile, time, label: spineLabel(time, now), color: pile.color, open: pile.id === openId, live: isLive(pile), forward: pileForward(ctx, pile),
    };
    beads.push(b);
    // A stack holding a row that needs the person stays on the spine however old it is. A run alone does not hold it (as it
    // does in a list of chats): one old finished run would keep "Chats and runs" out of the fold for good.
    if (!b.open && b.time < cutoff && !pile.entries.some(needsPerson)) {
      old.push(b);
      if (b.time < earliest) earliest = b.time;
    } else {
      fresh.push(b);
    }
  }

  return {
    now: { label: nowLabel(now) },
    beads: fresh,
    earlier: old.length ? { label: foldLabel(earliest, now), beads: old } : null,
    loose,
    looseActive: loose.some(isActive),
    later: laterOf(entries, now),
    ribbon: ribbonOf(beads, loose, now, closed),
  };
}

/** Today's hours up to now (at most 12), each with the tabs touched in it per stack. Empty when nothing was touched today. */
function ribbonOf(beads: readonly Bead[], loose: readonly SbEntry[], now: number, closed: readonly SbEntry[] = []): RibbonHour[] {
  const day = startOfDay(now);
  const perHour = new Map<number, Map<string, { color: string; n: number }>>();
  let minHour = 24;
  const add = (e: SbEntry, id: string, color: string) => {
    const t = timeOf(e);
    if (t === undefined || t < day || t > now) return;
    const hour = new Date(t).getHours();
    if (hour < minHour) minHour = hour;
    let m = perHour.get(hour);
    if (!m) { m = new Map(); perHour.set(hour, m); }
    let seg = m.get(id);
    if (!seg) { seg = { color, n: 0 }; m.set(id, seg); }
    seg.n++;
  };
  const beadColor = closed.length ? new Map<string, string>() : null;
  for (const b of beads) {
    if (beadColor) beadColor.set(b.id, b.color);
    for (const entry of b.pile.entries) add(entry, b.id, b.color);
  }
  for (const entry of loose) add(entry, "loose", LOOSE_COLOR);
  // A closed tab joins its group's stack (the same id and colour as `pilesOf` gives a group), else the loose tray.
  for (const e of closed) {
    if (e.group) { const id = `g:${e.appId}:${e.group.id}`; add(e, id, beadColor?.get(id) ?? colorOf(id, e.group.color)); }
    else add(e, "loose", LOOSE_COLOR);
  }
  if (!perHour.size) return [];
  const last = new Date(now).getHours();
  const first = Math.max(minHour, last - 11);
  const out: RibbonHour[] = [];
  for (let h = first; h <= last; h++) {
    const m = perHour.get(h);
    const segs: { id: string; color: string; n: number }[] = [];
    if (m) for (const [id, s] of m) segs.push({ id, color: s.color, n: s.n });
    out.push({ hour: h, label: hourLabel(hourOf(now, h)), segs });
  }
  return out;
}

// ---------------------------------------------------------------- Stacks lens

export interface LensGroup {
  id: string;
  pile: Pile;
  color: string;
  /** Holds the row on screen (or an active one), or is the focused app's own list: open until the person folds it. */
  active: boolean;
  forward: boolean;
  live: boolean;
}
export interface LensStacksModel { groups: LensGroup[]; loose: SbEntry[]; looseActive: boolean; later: Later }

/** Groups in the order the apps publish them, the focused app's first, then other apps on screen; loose tabs last. */
export function buildLensStacks(entries: readonly SbEntry[], now: number, appName: (appId: string) => string = (a) => a, ctx: AppContext = NO_CONTEXT): LensStacksModel {
  const { piles, loose } = pilesOf(listed(entries, now), appName);
  const ranked = piles.map((pile, i) => ({ pile, i, rank: pileRank(ctx, pile) }));
  ranked.sort((a, b) => a.rank - b.rank || a.i - b.i);
  const groups = ranked.map(({ pile }): LensGroup => ({ id: pile.id, pile, color: pile.color, active: pile.entries.some(isActive) || ownPile(ctx, pile), forward: pileForward(ctx, pile), live: isLive(pile) }));
  return {
    groups,
    loose: [...loose].sort((a, b) => appRank(ctx, a.appId) - appRank(ctx, b.appId)),
    looseActive: loose.some(isActive),
    later: laterOf(entries, now),
  };
}

// ---------------------------------------------------------------- Tabs lens

/** `color` is the tab group's colour (null for tabs in no group and for rows that are not tabs). */
export interface LensRow { entry: SbEntry; color: string | null; stack: string | null }
export interface LensTabsModel {
  rows: LensRow[];
  earlier: { label: string; rows: LensRow[] } | null;
  later: Later;
}

/** Chats count with their runs: each of these lists keeps at most `SECTION_FRESH_MAX` rows out of the fold. */
const FOLD_LIST: Partial<Record<EntryKind, string>> = { chat: "chat", run: "chat", task: "task", session: "session" };

/**
 * Every row (tabs, tasks, chats, sessions, items) as one list: the focused app's rows first, then other apps on screen, each by
 * recency. The focused app’s ordered tabs keep their published positions and stay open. Other rows untouched since this part of the day began (and not on screen) fold into "Earlier today".
 * Chats, tasks and sessions fold by the sidebar's shared rule instead (`foldsAwayFlat`): never while they need the person, and
 * past the first few of each list.
 */
export function buildLensTabs(entries: readonly SbEntry[], now: number, _appName: (appId: string) => string = (a) => a, ctx: AppContext = NO_CONTEXT): LensTabsModel {
  // Of each app's items the newest few are on the list; the others are in the fold with what is older.
  const all = listed(entries, now), { shown, more } = splitMixed(all);
  const on = new Set(shown), past = new Set(more);
  const live = all.filter((e) => on.has(e) || past.has(e));
  // Resolve tab-group color and title directly from the first tab in each group (matching pilesOf without building piles/thumbs/sites).
  const groupInfo = new Map<string, { color: string; title: string }>();
  const cutoff = foldCutoff(now);
  const rows: LensRow[] = [], earlier: LensRow[] = [];
  const recent: { row: LensRow; time: number; rank: number }[] = [];
  let earliest = now;
  for (const entry of live) {
    let color: string | null = null;
    let stack: string | null = null;
    if (entry.kind === "tab" && entry.group) {
      const gid = `g:${entry.appId}:${entry.group.id}`;
      let info = groupInfo.get(gid);
      if (!info) {
        info = { color: colorOf(gid, entry.group.color), title: entry.group.title };
        groupInfo.set(gid, info);
      }
      color = info.color;
      stack = info.title;
    }
    const row = { entry, color, stack };
    // listed() already applies the app's order. Keep its tabs out of the recency sort.
    if (entry.appId === ctx.focusedAppId && orderedTab(entry)) rows.push(row);
    else recent.push({ row, time: stamp(entry, now), rank: appRank(ctx, entry.appId) });
  }
  recent.sort((a, b) => a.rank - b.rank || b.time - a.time);
  const lists = new Map<string, LensRow[]>();
  for (const { row } of recent) {
    const list = FOLD_LIST[row.entry.kind];
    if (!list) continue;
    let same = lists.get(list);
    if (!same) { same = []; lists.set(list, same); }
    same.push(row);
  }
  const capped = new Set<LensRow>();
  for (const list of lists.values()) for (const row of foldsAwayFlat(list, (r) => r.entry, now)) capped.add(row);
  for (const { row, time } of recent) {
    if (FOLD_LIST[row.entry.kind] ? capped.has(row) : past.has(row.entry) || (time < cutoff && !isActive(row.entry))) {
      earlier.push(row);
      if (time < earliest) earliest = time;
    } else rows.push(row);
  }
  return {
    rows,
    earlier: earlier.length ? { label: foldLabel(earliest, now), rows: earlier } : null,
    later: laterOf(entries, now),
  };
}

// ---------------------------------------------------------------- split panes

export type PaneName = "left" | "middle" | "right" | "dock";
export interface PaneCell {
  /** The view item (pane) id: `focusView(id)` focuses it. */
  id: string;
  appId: string;
  /** Column slot, 0 to `cols - 1` (sparse splits keep their slot); -1 for the dock. */
  col: number;
  /** Relative width (`size ?? 1`); the dock's size is a height in pixels, so its weight is 1. */
  weight: number;
  pane: PaneName;
  dock: boolean;
  focused: boolean;
  /** The title of the row showing in the pane (the active entry it owns), else the app's name. */
  title: string;
}
export interface PaneMap {
  /** Visible column slots (the layout's mode); empty slots have no cell. */
  cols: number;
  /** Columns left to right. Empty with fewer than two panes: the map is not drawn. */
  cells: PaneCell[];
  /** Under the first column (`span: "first"`) or under all of them. */
  dock: PaneCell | null;
  span: "first" | "all";
  /** Which pane holds an active row: by `ownerInstance`, else an app shown in exactly one pane. Null when it is not on screen, and always null without a map. */
  paneOf: (e: SbEntry) => PaneName | null;
}

const weightOf = (it: ViewItem) => (typeof it.size === "number" && Number.isFinite(it.size) && it.size > 0 ? it.size : 1);

/** `appName(appId, viewId)` names a pane with no active row: the app's name, or a core page's own title (Settings, Library).
 *  The pane itself comes third, for a page that shows something of its own (an app of another workspace). `shows` is the row each
 *  view says it shows (state/viewRows.ts): with it two panes on one row both carry its title. */
export function paneMap(layout: ShellLayout, focusedId: string | null | undefined, entries: readonly SbEntry[], appName: (appId: string, viewId: string, item: ViewItem) => string = (a) => a, shows?: ReadonlyMap<string, string | null>): PaneMap {
  const cols = layout.mode;
  const slots = columnSlots(layout, cols);
  const rowOf = (it: ViewItem) => {
    const id = shows?.get(it.id);
    return entries.find((e) => (id ? e.appId === it.appId && e.id === id : e.ownerInstance === it.id && !!e.state?.active));
  };
  const titleOf = (it: ViewItem) => rowOf(it)?.title || appName(it.appId, it.viewId, it);
  const cell = (it: ViewItem, col: number, pane: PaneName): PaneCell => ({
    id: it.id, appId: it.appId, col, weight: pane === "dock" ? 1 : weightOf(it), pane, dock: pane === "dock", focused: it.id === focusedId, title: titleOf(it),
  });
  const cells: PaneCell[] = [];
  slots.forEach((it, k) => { if (it) cells.push(cell(it, k, k === 0 ? "left" : k === cols - 1 ? "right" : "middle")); });
  const dockItem = dockOf(layout);
  const dock = dockItem ? cell(dockItem, -1, "dock") : null;
  if (cells.length + Number(!!dock) < 2) return { cols, cells: [], dock: null, span: "first", paneOf: () => null };
  const byItem = new Map<string, PaneName>();
  const byApp = new Map<string, PaneName[]>();
  for (const c of dock ? [...cells, dock] : cells) {
    byItem.set(c.id, c.pane);
    byApp.set(c.appId, [...(byApp.get(c.appId) ?? []), c.pane]);
  }
  const paneOf = (e: SbEntry): PaneName | null => {
    if (!e.state?.active) return null;
    if (e.ownerInstance) return byItem.get(e.ownerInstance) ?? null;
    const panes = byApp.get(e.appId);
    return panes?.length === 1 ? panes[0] ?? null : null;
  };
  return { cols, cells, dock, span: layout.dockSpan ?? "first", paneOf };
}

/** CSS `grid-template-columns` for a pane map: one `fr` per slot (an empty slot counts 1). */
export function paneColumns(map: Pick<PaneMap, "cols" | "cells">): string {
  return Array.from({ length: map.cols }, (_, k) => `${map.cells.find((c) => c.col === k)?.weight ?? 1}fr`).join(" ");
}
