// My sets: the sidebar's widgets kept under a name ("Work", "Home"), to switch to in one press, or at the times the person set for one.
// The model only: no signals, no DOM, no host (mySets.test.ts). state/mySetsStore.ts holds what is kept and saves it.
//
// A set is what the sidebar showed when it was kept: which widgets, in what order, at what size and look, and whether one at a time.
// Switching replaces the sidebar's list, so what was there is never lost: when it is in no set it is kept as "Before Work", at most
// one of those beside the person's eight. A set that comes by itself, like that copy, keeps the changes made while it shows.
import { slotSpan, cleanSlot, daysText, DAY_MIN, type SeasonSlot } from "./weekTimes";
import { parseSidebarWidgets, type SidebarWidget } from "./widgetsModel";

/** The core setting, beside `sidebar.widgets`. */
export const MY_SETS_KEY = "sidebar.widgetSets";
export const MY_SETS_MAX = 8;
export const MY_SET_NAME_MAX = 24;
/** Nothing of this shows before there is something to keep. */
export const MY_SET_MIN_WIDGETS = 2;

/** One range of time and the weekdays it starts on (0 is Sunday); past midnight when `to` is before `from`. */
export type SetWhen = SeasonSlot;
/** What the sidebar shows: its widgets in order, and whether one at a time. */
export interface Shown { items: SidebarWidget[]; one: boolean }
export interface MySet extends Shown { id: string; name: string; /** Kept by Mini ("Before Work"), not by the person. */ auto?: true; when?: SetWhen }
export interface MySets {
  sets: MySet[];
  /** The set last switched to or kept: with the list changed since, it is still the one that shows. */
  on?: string;
  /** What comes back when a set that came by itself ends: a set, or "-" for an empty sidebar. */
  back?: string;
  /** The last change of time that was dealt with. */
  turn?: string;
}
export const NO_SETS: MySets = { sets: [] };

const EMPTY = "-";
const ID = /^[\w-]{1,40}$/;
export const newSetId = (rand: () => number = Math.random): string => `ws_${Array.from({ length: 10 }, () => Math.floor(rand() * 36).toString(36)).join("")}`;
export const cleanSetName = (v: unknown): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, MY_SET_NAME_MAX).trim() : "");

/** Read the setting leniently: a set without a name or without widgets is dropped, so is one past the eighth, and any second copy of Mini's. */
export function parseMySets(raw: unknown): MySets {
  const o = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
  const seen = new Set<string>();
  const sets: MySet[] = [];
  let mine = 0, autos = 0;
  for (const r of Array.isArray(o.sets) ? o.sets as (Record<string, unknown> | null)[] : []) {
    if (!r || typeof r !== "object" || typeof r.id !== "string" || !ID.test(r.id) || seen.has(r.id)) continue;
    const name = cleanSetName(r.name), items = parseSidebarWidgets(r.items), auto = r.auto === true;
    if (!name || !items.length || (auto ? autos >= 1 : mine >= MY_SETS_MAX)) continue;
    if (auto) autos++; else mine++;
    seen.add(r.id);
    const when = auto ? null : cleanSlot(r.when);
    sets.push({ id: r.id, name, items, one: r.one === true, ...(auto ? { auto } : {}), ...(when ? { when } : {}) });
  }
  const known = (v: unknown): v is string => typeof v === "string" && seen.has(v);
  return {
    sets, ...(known(o.on) ? { on: o.on } : {}), ...(known(o.back) || o.back === EMPTY ? { back: o.back as string } : {}),
    ...(typeof o.turn === "string" && o.turn && o.turn.length <= 80 ? { turn: o.turn } : {}),
  };
}

/** The same widgets in the same order, at the same size and look. "One at a time" counts only when there is more than one. */
export function sameShown(a: Shown, b: Shown): boolean {
  const sig = (s: Shown) => JSON.stringify([s.items.map((w) => [w.app, w.widget, w.input ?? null, w.size ?? "s", w.style ?? null]), s.items.length > 1 && s.one]);
  return sig(a) === sig(b);
}
const byId = (s: MySets, id: string | undefined): MySet | undefined => s.sets.find((x) => x.id === id);
const mineOf = (s: MySets): MySet[] => s.sets.filter((x) => !x.auto);
/** It takes the changes made while it shows, without being asked. */
export const follows = (s: MySet): boolean => !!s.when || !!s.auto;

/** The set that holds what is shown, exactly: the one switched to first, as two sets can hold the same. */
export const keptAs = (s: MySets, shown: Shown): MySet | undefined => [byId(s, s.on), ...s.sets].find((x) => !!x && sameShown(x, shown));

/** The set that shows now. `changed`: the sidebar was changed since, and the set does not take that by itself. */
export function showingSet(s: MySets, shown: Shown): { set: MySet; changed: boolean } | null {
  const exact = keptAs(s, shown);
  if (exact) return { set: exact, changed: false };
  const on = byId(s, s.on);
  return on && shown.items.length ? { set: on, changed: !follows(on) } : null;
}
/** What a set would show: a set that is showing and takes changes by itself holds what the sidebar has now. */
export function widgetsOfSet(s: MySets, set: MySet, shown: Shown): SidebarWidget[] {
  const now = showingSet(s, shown);
  return now?.set.id === set.id && follows(set) ? shown.items : set.items;
}

// ---------------------------------------------------------------- the person's changes

export const setsFull = (s: MySets): boolean => mineOf(s).length >= MY_SETS_MAX;
/** Why a name cannot be used, in words, or nothing. */
export function nameProblem(s: MySets, name: string, id?: string): string {
  const clean = cleanSetName(name).toLowerCase();
  if (!clean) return "Give the set a name.";
  return s.sets.some((x) => x.id !== id && x.name.toLowerCase() === clean) ? "You have a set with this name." : "";
}
/** A name that is not taken: "Plan my day", "Plan my day 2". */
export function freeSetName(s: MySets, base: string): string {
  for (let n = 1; ; n++) {
    const tail = n > 1 ? ` ${n}` : "";
    const name = `${cleanSetName(base).slice(0, MY_SET_NAME_MAX - tail.length).trim() || "Widgets"}${tail}`;
    if (!nameProblem(s, name)) return name;
  }
}
/** Keep these widgets as a set, after the others. `on`: they are what the sidebar shows. Unchanged when there are eight already. */
export function keepSet(s: MySets, shown: Shown, name: string, on: boolean, id = newSetId()): MySets {
  if (setsFull(s) || !shown.items.length || nameProblem(s, name)) return s;
  const set: MySet = { id, name: cleanSetName(name), items: shown.items, one: shown.one };
  // Mini's own copy of the same widgets has done its work.
  const sets = s.sets.filter((x) => !(on && x.auto && (x.id === s.on || sameShown(x, shown))));
  return { ...s, sets: [...sets, set], ...(on ? { on: id } : {}) };
}
/** A new name. Naming Mini's copy makes it one of the person's sets, when there is room for it. */
export function renameSet(s: MySets, id: string, name: string): MySets {
  const set = byId(s, id);
  if (!set || nameProblem(s, name, id) || (set.auto && setsFull(s))) return s;
  const { auto: _auto, ...rest } = set;
  return { ...s, sets: s.sets.map((x) => (x.id === id ? { ...rest, name: cleanSetName(name) } : x)) };
}
/** Make a set what the sidebar shows now. */
export function updateSet(s: MySets, id: string, shown: Shown): MySets {
  return byId(s, id) && shown.items.length ? { ...s, on: id, sets: s.sets.map((x) => (x.id === id ? { ...x, items: shown.items, one: shown.one } : x)) } : s;
}
export function removeSet(s: MySets, id: string): MySets {
  const { on, back, ...rest } = s;
  return { ...rest, sets: s.sets.filter((x) => x.id !== id), ...(on && on !== id ? { on } : {}), ...(back && back !== id ? { back } : {}) };
}
/** The Undo of a removal: the set, where it was. */
export function putBackSet(s: MySets, set: MySet, index: number, was: Pick<MySets, "on" | "back">): MySets {
  if (byId(s, set.id) || (set.auto ? s.sets.some((x) => x.auto) : setsFull(s))) return s;
  const sets = s.sets.slice();
  sets.splice(index, 0, set);
  return { ...s, sets, ...(!s.on && was.on === set.id ? { on: set.id } : {}), ...(!s.back && was.back === set.id ? { back: set.id } : {}) };
}

// ---------------------------------------------------------------- switching

interface Left { state: MySets; /** The set that holds what was shown. */ id?: string; /** Kept just now, by Mini. */ made?: MySet; /** The name of Mini's earlier copy, which this one took the place of. */ lost?: string }
/** Put away what the sidebar shows before `to` takes its place. */
function leave(s: MySets, shown: Shown, to: MySet | null): Left {
  if (!shown.items.length) return { state: s };
  const held = keptAs(s, shown);
  if (held) return { state: s, id: held.id };
  const on = byId(s, s.on);
  if (on && follows(on) && on.id !== to?.id) return { state: { ...updateSet(s, on.id, shown) }, id: on.id };
  const old = s.sets.find((x) => x.auto);
  const rest = s.sets.filter((x) => x !== old);
  const made: MySet = { id: newSetId(), name: freeSetName({ sets: rest }, to && !to.auto ? `Before ${to.name}` : "Earlier widgets"), items: shown.items, one: shown.one, auto: true };
  const lost = old && old.id !== to?.id && !rest.some((x) => sameShown(x, old)) ? old.name : undefined;
  return { state: { ...s, sets: [...rest, made] }, id: made.id, made, ...(lost ? { lost } : {}) };
}
const withOn = (s: MySets, id: string | undefined): MySets => { const { on: _on, ...rest } = s; return byId(s, id) ? { ...rest, on: id } : rest; };
const without = (s: MySets, key: "back"): MySets => { const { [key]: _gone, ...rest } = s; return rest; };

export interface Switched { state: MySets; show: Shown; set: MySet; kept?: MySet; lost?: string }
/** Show a set in place of what is there. Null for a set that is not there. */
export function switchSet(s: MySets, shown: Shown, id: string): Switched | null {
  const set = byId(s, id);
  if (!set) return null;
  const l = leave(s, shown, set);
  return { state: withOn(l.state, id), show: { items: set.items, one: set.one }, set, ...(l.made ? { kept: l.made } : {}), ...(l.lost ? { lost: l.lost } : {}) };
}
/** The sets as they were before a switch, less what the person did to them since. */
export function undoSwitch(before: MySets, after: MySets, now: MySets): MySets {
  const turn = now.turn ? { turn: now.turn } : {};
  if (JSON.stringify(after.sets) === JSON.stringify(now.sets)) { const { turn: _t, ...rest } = before; return { ...rest, ...turn }; }
  const auto = before.sets.find((x) => x.auto);
  return parseMySets({ sets: [...mineOf(now), ...(auto ? [auto] : [])], on: before.on, back: before.back, ...turn });
}

// ---------------------------------------------------------------- by itself

/** The set whose time it is, and since when. Of two at once, the one that started last; then the first in the list. */
export function dueSet(sets: readonly MySet[], now: number): { set: MySet; from: number } | null {
  const d = new Date(now);
  let best: { set: MySet; from: number } | null = null;
  for (const set of sets) for (const off of set.when ? [0, -1] : []) {
    const span = set.when && slotSpan(set.when, new Date(d.getFullYear(), d.getMonth(), d.getDate() + off).getTime());
    if (span && span.from <= now && now < span.until && (!best || span.from > best.from)) best = { set, from: span.from };
  }
  return best;
}
/** A name for this stretch of time. In local time, so a flight does not start the same morning twice. */
export function turnAt(sets: readonly MySet[], now: number): string {
  const due = dueSet(sets, now);
  if (!due) return "";
  const d = new Date(due.from);
  return `${due.set.id}@${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}
const cameBy = (turn: string | undefined): string | undefined => turn?.split("@")[0] || undefined;
const withTurn = (s: MySets, turn: string): MySets => { const { turn: _t, ...rest } = s; return turn ? { ...rest, turn } : rest; };

/** Set or take away a set's time. What shows now stays until the next change of time. */
export function setWhen(s: MySets, id: string, when: SetWhen | null, now: number): MySets {
  const sets = s.sets.map((x) => { if (x.id !== id || x.auto) return x; const { when: _w, ...rest } = x; return when ? { ...rest, when } : rest; });
  return withTurn({ ...s, sets }, turnAt(sets, now));
}

export interface Turned { state: MySets; /** Null: the choice of the moment stays, and only the time is noted. */ show: Shown | null; /** The set that came, or came back. */ set?: MySet; ended?: boolean }
/**
 * What the clock asks for. Null while nothing changed since the last time it was asked. A change of time brings the set whose time it
 * is, or takes the one that came back to what was there before it; it leaves alone a set the person chose meanwhile, and never
 * pushes out Mini's kept copy of something else.
 */
export function turnSets(s: MySets, shown: Shown, now: number): Turned | null {
  const turn = turnAt(s.sets, now);
  if (turn === (s.turn ?? "")) return null;
  const came = cameBy(s.turn) === s.on && !!s.on;
  const stay = (state: MySets): Turned => ({ state: withTurn(without(state, "back"), turn), show: null });
  const due = dueSet(s.sets, now)?.set;
  if (due) {
    if (sameShown(due, shown) || (s.on === due.id && shown.items.length)) return came && s.on === due.id ? { state: withTurn(s, turn), show: null } : stay(withOn(s, due.id));
    const l = leave(s, shown, due);
    if (l.lost) return stay(s);
    const back = came && s.back ? s.back : l.id ?? EMPTY;
    return { state: withTurn({ ...withOn(l.state, due.id), back }, turn), show: { items: due.items, one: due.one }, set: due };
  }
  const to = byId(s, s.back);
  if (!came || (!to && s.back !== EMPTY)) return stay(s);
  const l = leave(s, shown, to ?? null);
  if (l.lost) return stay(s);
  return { state: withTurn(without(withOn(l.state, to?.id), "back"), turn), show: to ? { items: to.items, one: to.one } : { items: [], one: shown.one }, ...(to ? { set: to } : {}), ended: true };
}

// ---------------------------------------------------------------- words

/** "9 AM to 6 PM on weekdays", "8:30 AM to midnight every day". `clock` writes a minute of the day in the person's clock. */
export function whenWords(when: SetWhen, clock: (min: number) => string): string {
  const days = daysText(when.days);
  return `${clock(when.from)} to ${when.to === DAY_MIN ? "midnight" : clock(when.to)}${days === "every day" ? " every day" : ` on ${days}`}`;
}
/** The other sets whose time crosses this one's: of two at once, the one that starts later shows. */
export function crossing(sets: readonly MySet[], id: string, when: SetWhen): MySet[] {
  const spans = (w: SetWhen): [number, number][] => w.days.flatMap((d) => {
    const from = d * DAY_MIN + w.from, until = d * DAY_MIN + (w.to > w.from ? w.to : DAY_MIN + w.to);
    // A Saturday night runs into the week's first morning.
    return [[from, until], [from - 7 * DAY_MIN, until - 7 * DAY_MIN], [from + 7 * DAY_MIN, until + 7 * DAY_MIN]];
  });
  const mine = spans(when);
  return sets.filter((x) => x.id !== id && x.when && spans(x.when).some(([a, b]) => mine.some(([c, d]) => a < d && c < b)));
}
