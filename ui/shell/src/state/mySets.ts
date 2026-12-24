// My sets: the sidebar's widgets kept under a name ("Work", "Home"), to switch to in one press, or at the times the person set for one.
// The model only: no signals, no DOM, no host (mySets.test.ts). state/mySetsStore.ts holds what is kept and saves it.
//
// A set is what the sidebar showed when it was kept: which widgets, in what order, at what size and look, and whether one at a time.
// Switching replaces the sidebar's list, so what was there is never lost: when it is in no set it is kept as "Before Work", at most
// one of those beside the person's eight. A set that comes by itself, like that copy, keeps the changes made while it shows.
//
// A set comes by itself at set times (`when`), while the person is in a project (`project`), or both. The project wins: coming into it
// shows its set whatever the time, and until the person leaves the set times wait. Leaving brings back what was there, and only then is
// the clock asked, as if the project had not been. A choice made by hand meanwhile holds until the next change of either.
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
export interface MySet extends Shown { id: string; name: string; /** Kept by Mini ("Before Work"), not by the person. */ auto?: true; when?: SetWhen; /** Shown while the person is in this project (state/projects.ts `placeKey`: an id, never a name). One set to a project. */ project?: string }
export interface MySets {
  sets: MySet[];
  /** The set last switched to or kept: with the list changed since, it is still the one that shows. */
  on?: string;
  /** What comes back when a set that came by itself ends: a set, or "-" for an empty sidebar. */
  back?: string;
  /** The last change of time that was dealt with. It rests while a project's set is there. */
  turn?: string;
  /** The project the person came into, with the set it has: `<set>@<project>`. */
  place?: string;
  /** What comes back when they leave it, as in `back`. */
  placeBack?: string;
}
export const NO_SETS: MySets = { sets: [] };

const EMPTY = "-";
const ID = /^[\w-]{1,40}$/;
const PROJECT = /^(?:pj_[a-z0-9]{8}|team:\S{1,200})$/;
export const newSetId = (rand: () => number = Math.random): string => `ws_${Array.from({ length: 10 }, () => Math.floor(rand() * 36).toString(36)).join("")}`;
export const cleanSetName = (v: unknown): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, MY_SET_NAME_MAX).trim() : "");

/** Read the setting leniently: a set without a name or without widgets is dropped, so is one past the eighth, and any second copy of Mini's. */
export function parseMySets(raw: unknown): MySets {
  const o = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
  const seen = new Set<string>();
  const sets: MySet[] = [];
  const projects = new Set<string>();
  let mine = 0, autos = 0;
  for (const r of Array.isArray(o.sets) ? o.sets as (Record<string, unknown> | null)[] : []) {
    if (!r || typeof r !== "object" || typeof r.id !== "string" || !ID.test(r.id) || seen.has(r.id)) continue;
    const name = cleanSetName(r.name), items = parseSidebarWidgets(r.items), auto = r.auto === true;
    if (!name || !items.length || (auto ? autos >= 1 : mine >= MY_SETS_MAX)) continue;
    if (auto) autos++; else mine++;
    seen.add(r.id);
    const when = auto ? null : cleanSlot(r.when);
    const project = !auto && typeof r.project === "string" && PROJECT.test(r.project) && !projects.has(r.project) ? r.project : undefined;
    if (project) projects.add(project);
    sets.push({ id: r.id, name, items, one: r.one === true, ...(auto ? { auto } : {}), ...(when ? { when } : {}), ...(project ? { project } : {}) });
  }
  const known = (v: unknown): v is string => typeof v === "string" && seen.has(v);
  const place = typeof o.place === "string" && known(bringer(o.place)) && PROJECT.test(placeProject(o.place) ?? "") ? o.place : undefined;
  return {
    sets, ...(known(o.on) ? { on: o.on } : {}), ...(known(o.back) || o.back === EMPTY ? { back: o.back as string } : {}),
    ...(typeof o.turn === "string" && o.turn && o.turn.length <= 80 ? { turn: o.turn } : {}),
    ...(place ? { place, ...(known(o.placeBack) || o.placeBack === EMPTY ? { placeBack: o.placeBack as string } : {}) } : {}),
  };
}

/** The same widgets in the same order, at the same size and look. "One at a time" counts only when there is more than one. */
export function sameShown(a: Shown, b: Shown): boolean {
  const sig = (s: Shown) => JSON.stringify([s.items.map((w) => [w.app, w.widget, w.input ?? null, w.size ?? "s", w.style ?? null]), s.items.length > 1 && s.one]);
  return sig(a) === sig(b);
}
/** The set that a change of time or of project brought (`turn`, `place`), and the project of `place`. */
const bringer = (change: string | undefined): string | undefined => change?.split("@")[0] || undefined;
export const placeProject = (place: string | undefined): string | undefined => (place?.includes("@") ? place.slice(place.indexOf("@") + 1) : undefined);
const byId = (s: MySets, id: string | undefined): MySet | undefined => s.sets.find((x) => x.id === id);
const mineOf = (s: MySets): MySet[] => s.sets.filter((x) => !x.auto);
/** It takes the changes made while it shows, without being asked. */
export const follows = (s: MySet): boolean => !!s.when || !!s.project || !!s.auto;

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
  const { on, back, place, placeBack, ...rest } = s;
  const stays = !!place && bringer(place) !== id;
  return {
    ...rest, sets: s.sets.filter((x) => x.id !== id), ...(on && on !== id ? { on } : {}), ...(back && back !== id ? { back } : {}),
    ...(stays ? { place, ...(placeBack && placeBack !== id ? { placeBack } : {}) } : {}),
  };
}
/** The Undo of a removal: the set, where it was, with what it was to come back for. */
export function putBackSet(s: MySets, set: MySet, index: number, was: Omit<MySets, "sets" | "turn">): MySets {
  if (byId(s, set.id) || (set.auto ? s.sets.some((x) => x.auto) : setsFull(s))) return s;
  const sets = s.sets.slice();
  sets.splice(index, 0, set);
  const place = !s.place && bringer(was.place) === set.id ? { place: was.place, ...(was.placeBack && (was.placeBack === EMPTY || byId(s, was.placeBack)) ? { placeBack: was.placeBack } : {}) }
    : s.place && s.place === was.place && !s.placeBack && was.placeBack === set.id ? { placeBack: set.id } : {};
  return { ...s, sets, ...(!s.on && was.on === set.id ? { on: set.id } : {}), ...(!s.back && was.back === set.id ? { back: set.id } : {}), ...place };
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
const noPlace = ({ place: _p, placeBack: _b, ...rest }: MySets): MySets => rest;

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
  // The time and the project are where they are now: the person said no to what they brought, so nothing is waiting to come back.
  const turn = {
    ...(now.turn ? { turn: now.turn } : {}), ...(now.place ? { place: now.place } : {}),
    ...(now.place && now.placeBack && before.place === now.place ? { placeBack: now.placeBack } : {}),
  };
  if (JSON.stringify(after.sets) === JSON.stringify(now.sets)) { const { turn: _t, ...rest } = noPlace(before); return { ...rest, ...turn }; }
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
const withTurn = (s: MySets, turn: string): MySets => { const { turn: _t, ...rest } = s; return turn ? { ...rest, turn } : rest; };

/** Set or take away a set's time. What shows now stays until the next change of time. */
export function setWhen(s: MySets, id: string, when: SetWhen | null, now: number): MySets {
  const sets = s.sets.map((x) => { if (x.id !== id || x.auto) return x; const { when: _w, ...rest } = x; return when ? { ...rest, when } : rest; });
  return withTurn({ ...s, sets }, turnAt(sets, now));
}

/** Show a set while the person is in a project, or not any more. One set to a project: another that had it gives it up. What shows now stays. */
export function setProject(s: MySets, id: string, project: string | null): MySets {
  const cur = byId(s, id);
  if (!cur || cur.auto || (project !== null && !PROJECT.test(project)) || (cur.project ?? null) === project) return s;
  const sets = s.sets.map((x) => { if (x.id !== id && (!project || x.project !== project)) return x; const { project: _p, ...rest } = x; return x.id === id && project ? { ...rest, project } : rest; });
  return bringer(s.place) === id ? { ...noPlace(s), sets } : { ...s, sets };
}
/** The set a project has. */
export const projectSet = (s: MySets, project: string | null): MySet | undefined => (project ? s.sets.find((x) => x.project === project) : undefined);

export interface Turned {
  state: MySets; /** Null: the choice of the moment stays, and only the time or the project is noted. */ show: Shown | null; /** The set that came, or came back. */ set?: MySet; ended?: boolean;
  /** `set` came because of the project the person is in. */ place?: true;
  /** The project's set did not come: what is there is kept nowhere, and there is no room to keep it. */ waits?: MySet;
}
/**
 * What the clock asks for. Null while nothing changed since the last time it was asked. A change of time brings the set whose time it
 * is, or takes the one that came back to what was there before it; it leaves alone a set the person chose meanwhile, and never
 * pushes out Mini's kept copy of something else.
 */
export function turnSets(s: MySets, shown: Shown, now: number): Turned | null {
  const turn = turnAt(s.sets, now);
  if (turn === (s.turn ?? "")) return null;
  const came = bringer(s.turn) === s.on && !!s.on;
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

/** The person came into the project of `P`, or it was given that set while they were in it. */
function comeIn(s: MySets, shown: Shown, P: MySet, place: string): Turned {
  // From one project to another, what comes back is from before both, unless the person chose something in between.
  const back = bringer(s.place) === s.on ? s.placeBack : undefined;
  const noted = (x: MySets, b: string | undefined): MySets => ({ ...noPlace(x), place, ...(b ? { placeBack: b } : {}) });
  if (sameShown(P, shown) || (s.on === P.id && shown.items.length)) return { state: noted(withOn(s, P.id), back), show: null };
  const l = leave(s, shown, P);
  if (l.lost) return { state: noted(s, undefined), show: null, waits: P };
  return { state: noted(withOn(l.state, P.id), back ?? l.id ?? EMPTY), show: { items: P.items, one: P.one }, set: P, place: true };
}
/** The person left the project whose set was there: what was there before it comes back, and then the clock is asked. */
function goOut(s: MySets, shown: Shown, now: number): Turned {
  const rest = noPlace(s), to = byId(s, s.placeBack);
  const l = bringer(s.place) === s.on && (to || s.placeBack === EMPTY) ? leave(rest, shown, to ?? null) : null;
  if (!l || l.lost) return turnSets(rest, shown, now) ?? { state: rest, show: null };
  const state = withOn(l.state, to?.id), show: Shown = to ? { items: to.items, one: to.one } : { items: [], one: shown.one };
  const t = turnSets(state, show, now);
  // Its own time began meanwhile: what is there is what the clock asks for, so there is nothing to say.
  if (t?.show) return sameShown(t.show, shown) ? { state: t.state, show: null } : t;
  return { state: t?.state ?? state, show, ...(to ? { set: to } : {}), ended: true };
}
/** What the project the person is in (null: none) and the clock ask for, the project first. Null while neither changed. */
export function turnWidgets(s: MySets, shown: Shown, now: number, project: string | null): Turned | null {
  const P = projectSet(s, project), place = P ? `${P.id}@${project}` : undefined;
  if (place === s.place) return place ? null : turnSets(s, shown, now);
  return P && place ? comeIn(s, shown, P, place) : goOut(s, shown, now);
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
