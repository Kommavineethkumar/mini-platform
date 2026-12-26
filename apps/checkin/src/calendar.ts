// "Calendar": the check-ins by person and day. Which days a page of it holds, and what one square says. Pure: CalendarPage.tsx
// reads what it needs, CalendarGrid.tsx draws it, and calendarStory.ts tells one person's own story from the same check-ins.
//
// A day is a calendar day as "YYYY-MM-DD". Where a project has agreed on check-in days (checkinDays.ts) it is a day on that
// agreement's clock, one and the same for everybody; else, and in a person's own workspace, it is the reader's own. A check-in
// stands on the day it was written. One that was early for the next check-in day counts for that day too, and the square says so.
//
// A day without a check-in is called one only where the project had agreed on the day, it is over, everything written since is
// loaded, and the person had begun to check in by then. Nobody is counted or ranked, and no square says that somebody missed one.
import type { DaysAway } from "./away";
import { authorId, isAutomatic, parseCheckin } from "./checkinBody";
import { awayId, dayNow, type CheckinDay, type DaysEntry, type Plan } from "./checkinDays";
import { healthLabel, type Health, type Update } from "./core";
import { plusDays } from "./days";
import { backWords } from "./handover";
import { matches } from "./recent";
import type { Member } from "./whosin";
import { wallClock, zonedInstant } from "./zone";

// ------------------------------------------------------------------ days
const pad = (n: number, to = 2): string => String(n).padStart(to, "0");
const utc = (day: string): Date => new Date(`${day}T00:00Z`);
/** The day a moment falls on, on the clock of a zone. */
export function dayIn(at: number, zone: string): string { const w = wallClock(at, zone); return `${pad(w.y, 4)}-${pad(w.m)}-${pad(w.d)}`; }
/** When a day begins there. Two of these are 23 or 25 hours apart when the clocks change. */
export function dayFrom(day: string, zone: string): number { const d = utc(day); return zonedInstant(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), 0, 0, zone); }
/** 0 = Sunday to 6 = Saturday. */
export const weekday = (day: string): number => utc(day).getUTCDay();
export const mondayOf = (day: string): string => plusDays(day, -((weekday(day) + 6) % 7));
/** A day somebody may have meant: a date box also gives the year 0002 on the way to 2026. */
export const isRealDay = (v: string): boolean => /^(19|20)\d{2}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(`${v}T00:00Z`));

export type Span = "week" | "fortnight" | "month";
/** `from` and `to` are both in it. A month also has the days that fill its first and last week. */
export interface Page { span: Span; from: string; to: string; days: string[] }
const daysFrom = (from: string, n: number): string[] => Array.from({ length: n }, (_, i) => plusDays(from, i));
/** The page a day is on. Two weeks end with the week of that day, so that today's page also shows the week before. */
export function pageOf(span: Span, day: string): Page {
  if (span === "month") {
    const from = `${day.slice(0, 7)}-01`, to = plusDays(monthOn(from, 1), -1), start = mondayOf(from);
    const weeks = Math.ceil((utc(to).getTime() - utc(start).getTime() + 86_400_000) / (7 * 86_400_000));
    return { span, from, to, days: daysFrom(start, weeks * 7) };
  }
  const n = span === "week" ? 7 : 14, from = plusDays(mondayOf(day), 7 - n);
  return { span, from, to: plusDays(from, n - 1), days: daysFrom(from, n) };
}
function monthOn(day: string, by: number): string { const d = utc(day); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + by, 1)).toISOString().slice(0, 10); }
/** A day on the page before or after. */
export const stepDay = (p: Page, by: 1 | -1): string => p.span === "month" ? monthOn(p.from, by) : plusDays(p.to, by * (p.span === "week" ? 7 : 14));

const say = (day: string, how: Intl.DateTimeFormatOptions): string => new Intl.DateTimeFormat(undefined, { timeZone: "UTC", ...how }).format(utc(day));
export const shortWeekday = (day: string): string => say(day, { weekday: "short" });
export const dayNumber = (day: string): string => say(day, { day: "numeric" });
export const dateOf = (day: string, today: string): string => say(day, { day: "numeric", month: "short", ...(day.slice(0, 4) === today.slice(0, 4) ? {} : { year: "numeric" }) });
/** "Monday, 21 December", and the year when it is another one. */
export const fullDay = (day: string, today: string): string => say(day, { weekday: "long", day: "numeric", month: "long", ...(day.slice(0, 4) === today.slice(0, 4) ? {} : { year: "numeric" }) });
/** What a page is called: "December 2026", or its first and last day as the reader's own language joins them. */
export function pageTitle(p: Page): string {
  if (p.span === "month") return say(p.from, { month: "long", year: "numeric" });
  return new Intl.DateTimeFormat(undefined, { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" }).formatRange(utc(p.from), utc(p.to));
}

// ------------------------------------------------------------------ people
/** Whoever wrote here without the Portal saying who: their check-ins stand in a row of their own, and nobody's name is guessed. */
export const NO_NAME = "\nnobody";
export interface Row { id: string; name: string; me: boolean }
/** What people wrote themselves, by who they are, oldest first. `alone`: a person's own workspace, where all of it is theirs. */
export function byPerson(feed: readonly Update[], alone: boolean): Map<string, Update[]> {
  const out = new Map<string, Update[]>();
  for (const u of [...feed].sort((a, b) => a.createdAt - b.createdAt)) {
    if (isAutomatic(u) || String((u.author as { id?: unknown } | undefined)?.id).startsWith("bot:")) continue;
    const who = alone ? "only-me" : authorId(u) ?? NO_NAME;
    out.set(who, [...(out.get(who) ?? []), u]);
  }
  return out;
}
/** Everyone who can add to the project, and whoever wrote on these days though they no longer can. Whoever runs the organisation is
 *  there only where they take part. The reader comes first, then the others by name. */
export function rowsOf({ posts, people, me, from, to, canWrite }: { posts: ReadonlyMap<string, Update[]>; people: readonly Member[] | null | undefined; me: string; from: number; to: number; canWrite: boolean }): Row[] {
  const names = new Map<string, string>();
  for (const [id, list] of posts) if (list.some(u => u.createdAt >= from && u.createdAt < to) || people?.some(p => p.id === id)) names.set(id, id === NO_NAME ? "Name not given" : list.at(-1)?.author?.name?.trim() || "Someone");
  for (const p of people ?? []) if (!p.admin || posts.has(p.id) || p.id === me) names.set(p.id, p.name);
  if (canWrite && me !== "me" && !names.has(me)) names.set(me, "You");
  return [...names].map(([id, name]) => ({ id, name, me: id === me }))
    .sort((a, b) => Number(b.me) - Number(a.me) || Number(a.id === NO_NAME) - Number(b.id === NO_NAME) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

// ------------------------------------------------------------------ one square
/**
 * `posted`: they wrote that day. `early`: what they wrote just before counts for it. `away`: they said so, here or in Schedule.
 * `open`: a check-in day that is not over. `none`: an agreed day that went by without one. `quiet`: no check-in, and none was agreed.
 * `ahead`: still to come. `older`: from before the check-ins that are loaded.
 */
export type Kind = "posted" | "early" | "away" | "open" | "none" | "quiet" | "ahead" | "older";
export interface Cell {
  day: string; kind: Kind;
  /** The newest first. */
  posts: Update[];
  /** By the last one, with how many things are in the way in it, and whether an earlier one that day said otherwise. */
  health?: Health; blockers: number; differed: boolean;
  /** The one that was early for this day. */
  early?: Update;
  /** The first day they are here again, when Schedule says so. */
  back?: string;
  /** There is a check-in that day, and the filter leaves it out. */
  left?: true;
  /** The project had agreed on this day. */
  agreed: boolean;
}
export interface Filter { health: Health | null; blocked: boolean; words: string }
export const NO_FILTER: Filter = { health: null, blocked: false, words: "" };
export const isFiltering = (f: Filter): boolean => !!f.health || f.blocked || !!f.words.trim();
export const blockersIn = (u: Update): number => parseCheckin(u.body)?.blockers.length ?? 0;
export const passes = (u: Update, f: Filter): boolean => (!f.health || u.health === f.health) && (!f.blocked || blockersIn(u) > 0) && matches(u, f.words);

/** What the squares go by. `since`: the oldest check-in that is loaded, when there are older ones. */
export interface Look {
  zone: string; now: number; today: string; since: number;
  /** The agreement, and since when it stands: what was agreed before nobody knows any more. */
  plan: (Plan & { at: number }) | null;
  entries: readonly DaysEntry[]; out: Pick<DaysAway, "on">; filter: Filter;
}
/** The agreed check-in days among some days. The agreement counts from the first day that was due after it was made. */
export function agreedDays(days: readonly string[], look: Pick<Look, "plan" | "zone">): Map<string, CheckinDay> {
  const { plan } = look, out = new Map<string, CheckinDay>();
  if (plan) for (const day of days) {
    if (!plan.days.includes(weekday(day))) continue;
    const d = dayNow(plan, dayFrom(day, plan.zone));
    if (d.day === day && d.by >= plan.at) out.set(day, d);
  }
  return out;
}

export function cellsOf(who: string, posts: readonly Update[], days: readonly string[], look: Look, agreed: ReadonlyMap<string, CheckinDay> = agreedDays(days, look)): Cell[] {
  const on = new Map<string, Update[]>();
  for (const u of posts) { const day = dayIn(u.createdAt, look.zone); on.set(day, [u, ...(on.get(day) ?? [])]); }
  const first = posts[0]?.createdAt ?? Infinity;
  return days.map((day): Cell => {
    const plan = agreed.get(day), all = on.get(day) ?? [], base = { day, posts: [], blockers: 0, differed: false, agreed: !!plan };
    if (all.length) {
      const list = all.filter(u => passes(u, look.filter)), [last] = list;
      if (!last) return { ...base, kind: "posted", left: true };
      return { ...base, kind: "posted", posts: list, health: last.health, blockers: blockersIn(last), differed: list.some(u => u.health !== last.health) };
    }
    const early = plan && posts.filter(u => u.createdAt >= plan.opens && u.createdAt < plan.from).at(-1);
    if (early) return { ...base, kind: "early", early };
    if (look.entries.some(e => e.value.kind === "away" && e.value.day === day && e.by === who && e.id === awayId(day, who))) return { ...base, kind: "away" };
    const off = who === NO_NAME ? undefined : look.out.on(who, day);
    if (off) return { ...base, kind: "away", back: off.back };
    if (day > look.today) return { ...base, kind: "ahead" };
    if (dayFrom(day, look.zone) < look.since) return { ...base, kind: "older" };
    if (plan && who !== NO_NAME) {
      if (plan.to > look.now) return { ...base, kind: "open" };
      if (first < plan.to) return { ...base, kind: "none" };
    }
    return { ...base, kind: "quiet" };
  });
}

const things = (n: number): string => `${n} ${n === 1 ? "thing" : "things"} in the way`;
/** The word in a square. Nothing where there is nothing to say. */
export function cellWord(c: Cell): string {
  if (c.left) return "";
  switch (c.kind) {
    case "posted": return healthLabel(c.health ?? "on_track");
    case "early": return "Early";
    case "away": return "Away";
    case "open": return "Not yet";
    case "none": return "None";
    case "older": return "Older";
    default: return "";
  }
}
/** The whole of what a square shows, in words. */
export function cellSays(c: Cell, today: string): string {
  if (c.left) return "A check-in that the filter leaves out";
  switch (c.kind) {
    case "posted": return [healthLabel(c.health ?? "on_track"), c.blockers ? things(c.blockers) : "", c.posts.length > 1 ? `${c.posts.length} check-ins${c.differed ? ", which differed" : ""}` : ""].filter(Boolean).join(", ");
    case "early": return "Checked in early, the day before";
    case "away": return c.back && c.back > today ? `Away until ${backWords(c.back, today)}` : "Away";
    case "open": return "No check-in yet";
    case "none": case "quiet": return "No check-in";
    case "ahead": return c.agreed ? "A check-in day to come" : "Still to come";
    case "older": return "Older than the check-ins loaded here";
  }
}

/** Saturday and Sunday are left out while nobody checks in on them, so that the other days have room. Today always shows. */
export function shownDays(days: readonly string[], posts: ReadonlyMap<string, Update[]>, look: Pick<Look, "zone" | "plan" | "today">): string[] {
  const used = new Set([...posts.values()].flat().map(u => dayIn(u.createdAt, look.zone)));
  const keep = [6, 0].filter(d => look.plan?.days.includes(d) || days.some(x => weekday(x) === d && (used.has(x) || x === look.today)));
  return days.filter(d => { const w = weekday(d); return (w !== 0 && w !== 6) || keep.includes(w); });
}

/** What the page holds, for the line under its title: "12 check-ins from 4 people. Something was in the way in 3 of them." */
export function pageLine(rows: readonly { cells: readonly Cell[] }[], alone: boolean): string {
  const posts = rows.map(r => r.cells.flatMap(c => c.posts)), all = posts.flat(), blocked = all.filter(u => blockersIn(u) > 0).length, from = posts.filter(p => p.length).length;
  if (!all.length) return "";
  const count = `${all.length} ${all.length === 1 ? "check-in" : "check-ins"}`;
  const way = !blocked ? "" : all.length === 1 ? " Something was in the way." : ` Something was in the way in ${blocked === all.length ? "all" : blocked} of them.`;
  return `${count}${alone ? "" : ` from ${from} ${from === 1 ? "person" : "people"}`}.${way}`;
}
