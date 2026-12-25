// "What is on my day?" asked in the launcher. This file reads the question ("today", "next friday", "what's next", "due",
// "free tomorrow"), turns what the apps answer into things with a day and maybe a time, and picks what the question is about.
// Pure: dayGlanceAsk.ts asks the apps, frame/palette/glance.ts says it in words and rows.
//
// Only a whole query is a question: "lunch tomorrow 1pm" makes something (quickAdd.ts) and "today's plan" is a search. Days are
// read by the same reader quick add uses, so "next friday" is the same Friday in both.
//
// Free time goes by the Schedule's own rule (apps/schedule/src/freeTime.ts and lengths.ts `workDay`): Monday to Friday, 8 AM to
// 6 PM on the clock, from the quarter hour on, or the person's own hours where they set them there ("My working hours", Labs). An event that Schedule says is not the person's takes none of their time; one it
// cannot tell takes it, so a busy time is never offered as free.
import * as MINI from "@mini/types/appIds";
import { headOf } from "./headOf";
import type { WorkingDays } from "@mini/kit";
import { hitsFromTasks, type CrossHit } from "./crossSearch";
import { callOf, eventsOf } from "./crossSources";
import { addDays, atMinute, dayAlone, startOfDay, type Reading } from "./quickAdd";

export type Glance =
  /** One day. */
  | { ask: "day"; from: number; to: number }
  | { ask: "week"; from: number; to: number; next: boolean }
  /** What comes next, whatever it is. */
  | { ask: "next" }
  | { ask: "due"; /** Only what is late. */ late: boolean }
  /** `loose`: no day was named, so the first day with free time answers. */
  | { ask: "free"; from: number; to: number; loose: boolean };

/** `date`: a day another app knows (a trip, a bill), of the apps the person picked in Schedule. */
export type ThingKind = "event" | "date" | "task" | "todo" | "reminder" | "routine";
export interface Thing {
  kind: ThingKind;
  /** The app's own id for it. */
  ref: string;
  title: string;
  appId: string;
  /** The start of the day it is on. */
  day: number;
  /** Null: it has a day and no time, or takes the whole day. */
  at: number | null;
  end: number | null;
  /** Its day is over and it is not done. */
  late: boolean;
  /** An event that has ended. */
  over: boolean;
  /** Who a task is for, or who is on an event. */
  who: string;
  /** A task's column, a to-do's note. */
  where: string;
  /** An event's call at a web address, when it has one. */
  link?: string;
  /** The found thing its row is, as a search would find it. A reminder has none: no app shows it. */
  hit?: CrossHit;
  /** A reminder as its app gave it, for what can be done with it. */
  row?: Record<string, unknown>;
  /** A date opens in the app that knows it, and is drawn with that app's icon. */
  date?: { appName: string; icon: string; params: Record<string, unknown> };
}
export interface Span { start: number; end: number }

/** What the apps answered, put together. */
export interface Known {
  things: Thing[];
  /** What takes the person's time. */
  busy: Span[];
  /** Things of a shared board or schedule that are for other people, by the day they are on. */
  others: number[];
  /** Schedule could not read all of its events. */
  incomplete: boolean;
  /** Events are known up to this day only: Schedule answers with so many at a time. */
  until: number;
  /** The person's own working hours, by day; left out when they set none, and for a question that is not about free time. */
  working?: WorkingDays;
}

const MINUTE = 60_000, HOUR = 60 * MINUTE;
export const SCHEDULE_APP = MINI.schedule;
export const DUE_DAYS = 7;
/** How far back a to-do in a note still counts as late: a date in an old note is more often history than a promise. */
export const TODO_BACK_DAYS = 30;
/** How far ahead the next thing is looked for, and the most days Schedule answers for at once. */
export const AHEAD_DAYS = 30;
const FREE_AHEAD_DAYS = 14;
export const FREE_LEAST_MS = HOUR;
export const WORK = { from: 8 * 60, to: 18 * 60 };
const STEP = 15;

// ---------------------------------------------------------------- the question

const NEXT = /^(?:what['’]?s\s+next|what\s+is\s+next|up\s+next|next\s+(?:up|event|meeting)|my\s+next\s+(?:event|meeting))$/i;
const DUE = /^(?:due|due\s+(?:soon|this\s+week|tasks)|tasks\s+due|what(?:['’]?s|\s+is)\s+due)$/i;
const LATE = /^(?:overdue(?:\s+tasks)?|what(?:['’]?s|\s+is)\s+overdue)$/i;
const FREE = /^(?:(?:when\s+)?am\s+i\s+)?free(?:\s+time)?(?:\s+(?:on\s+)?(\S.*))?$/i;
const MY_DAY = /^(?:my\s+day|(?:my\s+)?agenda|what(?:['’]?s|\s+is)\s+on)$/i;
/** Words that may stand before a day and add nothing to it. */
const LEAD = /^(?:my\s+day|(?:my\s+)?agenda|what(?:['’]?s|\s+is)\s+(?:on|due)|what\s+do\s+i\s+have|due)\s+(?:(?:for|on|by)\s+)?/i;
/** Three letters are as likely the start of another word ("sun", "mon"). */
const SHORT = /^(?:mon|tue|wed|thu|fri|sat|sun)$/i;

/** How a question is read. `weekStart`: the first day of this person's week, 0 for Sunday, as finding by time has it (byTime.ts `readingAt`); Monday when left out. */
export type GlanceReading = Reading & { weekStart?: number };

/** The days a phrase names: one day, or the rest of this week or all of the next. */
function daysOf(words: string, r: GlanceReading): { from: number; to: number; week: "this" | "next" | null } | null {
  const today = startOfDay(r.now), toEnd = ((r.weekStart ?? 1) + 13 - new Date(today).getDay()) % 7;
  if (/^this\s+week$/i.test(words)) return { from: today, to: addDays(today, toEnd), week: "this" };
  if (/^next\s+week$/i.test(words)) return { from: addDays(today, toEnd + 1), to: addDays(today, toEnd + 7), week: "next" };
  // "3/4" is as well a sum.
  if (SHORT.test(words) || /^\d+\/\d+$/.test(words)) return null;
  const day = dayAlone(words, r);
  return day === null ? null : { from: day, to: day, week: null };
}

/** What a typed line asks about the days ahead, or null when it is a search like any other. */
export function readGlance(typed: string, r: GlanceReading): Glance | null {
  const line = typed.trim().replace(/\s+/g, " ").replace(/\s?\?$/, "");
  if (line.length < 3 || line.length > 60) return null;
  if (NEXT.test(line)) return { ask: "next" };
  if (DUE.test(line)) return { ask: "due", late: false };
  if (LATE.test(line)) return { ask: "due", late: true };
  const today = startOfDay(r.now);
  const free = FREE.exec(line);
  if (free) {
    if (!free[1]) return { ask: "free", from: today, to: addDays(today, FREE_AHEAD_DAYS), loose: true };
    const d = daysOf(free[1], r);
    return d && { ask: "free", from: d.from, to: d.to, loose: false };
  }
  if (MY_DAY.test(line)) return { ask: "day", from: today, to: today };
  const d = daysOf(line.replace(LEAD, ""), r);
  return d && (d.week ? { ask: "week", from: d.from, to: d.to, next: d.week === "next" } : { ask: "day", from: d.from, to: d.to });
}

// ---------------------------------------------------------------- what to ask

const pad = (n: number): string => String(n).padStart(2, "0");
/** The start of a local day as YYYY-MM-DD. */
export const dayKey = (t: number): string => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const dayFrom = (key: unknown): number | null => {
  const m = typeof key === "string" ? /^(\d{4})-(\d{2})-(\d{2})/.exec(key) : null;
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime() : null;
};

/** The days the things are read for: the asked ones, and enough after them to say what comes next when they hold nothing. */
export function readDays(g: Glance, now: number): { from: number; to: number } {
  const from = "from" in g ? g.from : startOfDay(now);
  return { from, to: addDays(from, AHEAD_DAYS) };
}
/** Which kinds of thing answer this question. */
export function wantedKinds(g: Glance): ReadonlySet<ThingKind> {
  return new Set<ThingKind>(g.ask === "free" ? ["event"] : g.ask === "due" ? ["task", "todo"] : g.ask === "next" ? ["event", "task", "todo", "reminder"] : ["event", "date", "task", "todo", "reminder", "routine"]);
}

// ---------------------------------------------------------------- the answers

type Row = Record<string, unknown>;
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const oneLine = (v: unknown, n = 120): string => { const t = str(v).replace(/[\s\p{Cc}]+/gu, " ").trim(); return t.length > n ? `${headOf(t, n - 1)}…` : t; };
const rowsOf = (out: unknown, key: string): Row[] => {
  const list = (out as Row | null | undefined)?.[key];
  return Array.isArray(list) ? list.filter((x): x is Row => !!x && typeof x === "object" && (x as Row).private !== true) : [];
};
const nothing = (): Known => ({ things: [], busy: [], others: [], incomplete: false, until: Number.POSITIVE_INFINITY });

/** `schedule.events.list.v1` for the days from `from` on. What Schedule gives as busy only takes time and is never shown. */
export function readEvents(out: unknown, appId: string, from: number, now: number): Known {
  const known = nothing();
  const shown = new Set(eventsOf(out));
  known.incomplete = (out as Row).incomplete === true;
  const list = (out as Row).events;
  for (const e of Array.isArray(list) ? (list as (Row | null)[]) : []) {
    if (!e || typeof e !== "object") continue;
    const start = Date.parse(str(e.start)), end = Date.parse(str(e.end));
    if (!Number.isFinite(start) || !(end > start) || end <= from) continue;
    if ((out as Row).truncated === true) known.until = startOfDay(start);
    const mine = e.yours !== false, day = Math.max(startOfDay(start), from);
    if (mine) known.busy.push({ start, end });
    const ref = str(e.id), title = oneLine(e.title);
    if (!shown.has(e) || !ref || !title) continue;
    if (!mine) { known.others.push(day); continue; }
    const people = (Array.isArray(e.people) ? e.people : []).map((p) => oneLine(p, 40)).filter(Boolean);
    const call = callOf(e, start, end), begins = str(e.day) || dayKey(start);
    known.things.push({
      kind: "event", ref, title, appId, day, late: false, over: end <= now,
      at: start < day || end >= addDays(startOfDay(start), 1) && start === startOfDay(start) ? null : start, end,
      ...(/^https:\/\//i.test(str(e.link)) ? { link: str(e.link) } : {}), who: people.length > 3 ? `${people.slice(0, 2).join(", ")} and ${people.length - 2} more` : people.join(", "), where: "",
      hit: {
        id: `event:${appId}:${ref}`, kind: "event", title, appId, ref, params: { eventId: ref, day: begins },
        ...(e.private === true || call ? { facts: { ...(e.private === true ? { private: true as const } : {}), ...(call ? { call } : {}) } } : {}),
      },
    });
  }
  return known;
}

/** `teamboard.tasks.list.v1`: the open tasks with a day. `mine`: the same list asked for this person, which only a shared board needs. */
export function readTasks(out: unknown, mine: unknown, appId: string, now: number): Known {
  const known = nothing(), today = startOfDay(now);
  const own = mine === undefined ? null : new Set(rowsOf(mine, "tasks").map((t) => str(t.id)));
  const hits = new Map(hitsFromTasks(out, "", appId, 500).map((h) => [h.ref, h]));
  for (const t of rowsOf(out, "tasks")) {
    const day = dayFrom(t.due), hit = hits.get(str(t.id));
    if (day === null || !hit) continue;
    const columns = hit.facts?.columns ?? [];
    if (columns.length > 1 && hit.facts?.column === (hit.facts?.reviewed ?? columns[columns.length - 1]?.id)) continue;
    const who = oneLine(t.assignee, 40);
    if (own && who && !own.has(str(t.id))) { known.others.push(day); continue; }
    known.things.push({ kind: "task", ref: str(t.id), title: hit.title, appId, day, at: null, end: null, late: day < today, over: false, who: own?.has(str(t.id)) ? "" : who, where: oneLine(t.column, 40), hit });
  }
  return known;
}
/** A board that others share names its workspace; one on this device does not. */
export const sharedBoard = (out: unknown): boolean => !!str((out as { board?: Row } | null)?.board?.workspace);

/** `notes.todos.dated.v1`: open checkboxes with a date. Its row is its note, opened at that line. */
export function readTodos(out: unknown, appId: string, now: number): Known {
  const known = nothing(), today = startOfDay(now);
  for (const t of rowsOf(out, "todos")) {
    const day = dayFrom(t.due), noteId = str(t.noteId), title = oneLine(t.text), note = oneLine(t.note, 80) || "Untitled note", open = str(t.open);
    if (day === null || !noteId || !title) continue;
    known.things.push({
      kind: "todo", ref: str(t.id) || `${noteId}:${title}`, title, appId, day, at: null, end: null, late: day < today, over: false, who: "", where: note,
      hit: { id: `note:${appId}:${noteId}`, kind: "note", title: note, appId, ref: noteId, ...(open ? { params: { todo: open } } : {}) },
    });
  }
  return known;
}

/** `platform.reminder.list.v1`: when each next shows. */
export function readReminders(out: unknown, appId: string, now: number): Known {
  const known = nothing();
  for (const r of rowsOf(out, "reminders")) {
    const at = num(r.nextAt), title = oneLine(r.text);
    if (at !== null && at > now && str(r.id) && title) known.things.push({ kind: "reminder", ref: str(r.id), title, appId, day: startOfDay(at), at, end: null, late: false, over: false, who: "", where: "", row: r });
  }
  return known;
}

/**
 * `recipes.routines.list.v1`: the runs from now to `to`. The host says only the next one; the ones after it follow from a routine
 * that runs on days, at the same time on the clock. One that runs every few minutes or hours is no part of a day's plan.
 */
export function readRoutines(out: unknown, appId: string, to: number, now: number): Known {
  const known = nothing();
  for (const r of rowsOf(out, "routines")) {
    const host = (r.host && typeof r.host === "object" ? r.host : {}) as Row, next = num(host.nextAt) ?? num(r.nextSlot), ref = str(r.id);
    const form = (r.schedule && typeof r.schedule === "object" ? r.schedule : {}) as Row, kind = str(form.kind);
    if (r.enabled === false || next === null || next <= now || !ref || kind === "minutes" || kind === "hours") continue;
    const days = Array.isArray(form.days) ? form.days : [], d = new Date(next), minute = d.getHours() * 60 + d.getMinutes(), title = oneLine(r.label) || "Routine";
    for (let day = startOfDay(next); day <= to; day = addDays(day, 1)) {
      const first = day === startOfDay(next), week = new Date(day).getDay();
      if (!first && !(kind === "daily" || (kind === "weekdays" && week > 0 && week < 6) || (kind === "days" && days.includes(week)))) { if (kind === "cron" || !kind) break; continue; }
      known.things.push({
        kind: "routine", ref, title, appId, day, at: first ? next : atMinute(day, minute), end: null, late: false, over: false, who: "", where: "",
        hit: { id: `routine:${appId}:${ref}`, kind: "routine", title, appId, ref, params: { tab: "routines", routineId: ref } },
      });
    }
  }
  return known;
}

/** `schedule.dates.day.v1`: the days the picked apps know, from `from` on. One over several days is there from the first of them that is asked about. */
export function readDates(out: unknown, from: number, now: number): Known {
  const known = nothing();
  for (const d of rowsOf(out, "dates")) {
    const first = dayFrom(d.day), last = dayFrom(d.until) ?? first, ref = str(d.id), title = oneLine(d.title), appId = str(d.app), appName = oneLine(d.appName, 40);
    if (first === null || last === null || last < from || !ref || !title || !appId || !appName) continue;
    const time = /^(\d{2}):(\d{2})$/.exec(str(d.time)), at = time ? atMinute(first, Number(time[1]) * 60 + Number(time[2])) : null, end = at === null ? null : at + (num(d.minutes) ?? 30) * MINUTE;
    const open = (d.open && typeof d.open === "object" ? d.open : {}) as Row;
    known.things.push({
      kind: "date", ref, title, appId, day: Math.max(first, from), at, end, late: false, over: end !== null && end <= now, who: "", where: [appName, oneLine(d.detail)].filter(Boolean).join(" · "),
      // Params are for the app's first view, which is what the launcher opens.
      date: { appName, icon: str(d.icon) || "cal", params: open.view === "main" && open.params && typeof open.params === "object" ? open.params as Row : {} },
    });
  }
  return known;
}

export const together = (all: readonly Known[]): Known => ({
  things: all.flatMap((k) => k.things), busy: all.flatMap((k) => k.busy), others: all.flatMap((k) => k.others), incomplete: all.some((k) => k.incomplete),
  until: Math.min(Number.POSITIVE_INFINITY, ...all.map((k) => k.until)),
});

// ---------------------------------------------------------------- what the question is about

const ORDER: Record<ThingKind, number> = { event: 0, date: 1, task: 2, todo: 3, reminder: 4, routine: 5 };
/** Day by day; in a day what has no time first, then by the clock. */
const inOrder = (a: Thing, b: Thing): number =>
  a.day - b.day || Number(a.at !== null) - Number(b.at !== null) || (a.at ?? 0) - (b.at ?? 0) || ORDER[a.kind] - ORDER[b.kind] || a.title.localeCompare(b.title);

export interface Gap extends Span { day: number }
/** The stretches worked on a day, in minutes of its clock: the person's own, or the common hours. None on a day off. */
export function worksOn(day: number, working?: WorkingDays): readonly { from: number; to: number }[] {
  const own = working?.get(dayKey(day)), week = new Date(day).getDay();
  return own ? own.parts : week === 0 || week === 6 ? [] : [WORK];
}
/** The free stretches of a day's working hours, an hour or longer, from now on. */
export function gapsOn(day: number, busy: readonly Span[], now: number, working?: WorkingDays): Gap[] {
  const quarter = (t: number): number => {
    const d = new Date(t), over = d.getSeconds() > 0 || d.getMilliseconds() > 0 ? 1 : 0;
    return new Date(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), Math.ceil((d.getMinutes() + over) / STEP) * STEP).getTime();
  };
  const out: Gap[] = [];
  for (const part of worksOn(day, working)) {
    const to = atMinute(day, part.to);
    let at = Math.max(atMinute(day, part.from), now);
    const add = (end: number) => { const start = quarter(at); if (end - start >= FREE_LEAST_MS) out.push({ day, start, end }); };
    for (const b of busy.filter((s) => s.end > at && s.start < to).sort((a, c) => a.start - c.start)) {
      add(b.start);
      at = Math.max(at, b.end);
    }
    add(to);
  }
  return out;
}

export interface Look {
  /** Late things, the longest late first. */
  late: Thing[];
  /** What the days hold, in order, with what is over. For "what's next": the events on now, then the next of each kind. */
  things: Thing[];
  /** Free stretches, for a question about free time. */
  gaps: Gap[];
  /** The next one after days that hold nothing. */
  after: Thing | null;
  afterGap: Gap | null;
  /** Things on those days that are for other people. */
  others: number;
  incomplete: boolean;
}

export function lookAt(g: Glance, known: Known, now: number): Look {
  const today = startOfDay(now), kinds = wantedKinds(g), all = known.things.filter((t) => kinds.has(t.kind)).sort(inOrder), late = all.filter((t) => t.late);
  const look: Look = { late: [], things: [], gaps: [], after: null, afterGap: null, others: 0, incomplete: known.incomplete || ("to" in g && !("loose" in g && g.loose) && g.to >= known.until) };
  const between = (from: number, to: number) => all.filter((t) => !t.late && t.day >= from && t.day <= to);
  const others = (from: number, to: number) => known.others.filter((d) => d >= from && d <= to).length;
  if (g.ask === "next") {
    const events = all.filter((t) => t.kind === "event" && !t.over), on = events.filter((t) => t.at === null ? t.day <= today : t.at <= now);
    const due = all.find((t) => !t.late && (t.kind === "task" || t.kind === "todo")) ?? late.at(-1);
    const picked = [events.find((t) => !on.includes(t)), due, all.find((t) => t.kind === "reminder")].filter((t): t is Thing => !!t);
    return { ...look, things: [...on.filter((t) => t.at !== null).slice(0, 2), ...picked] };
  }
  if (g.ask === "due") {
    const to = addDays(today, DUE_DAYS), things = g.late ? [] : between(today, to);
    return { ...look, late, things, after: g.late ? null : all.find((t) => t.day > to) ?? null, others: g.late ? known.others.filter((d) => d < today).length : others(today, to) };
  }
  const after = all.find((t) => t.day > g.to && t.kind !== "routine") ?? null;
  if (g.ask !== "free") return { ...look, late: g.from <= today ? late : [], things: between(g.from, g.to), after, others: others(g.from, g.to) };
  const gaps: Gap[] = [];
  let afterGap: Gap | null = null;
  for (let day = g.from; day <= g.to && day < known.until && !(g.loose && gaps.length); day = addDays(day, 1)) gaps.push(...gapsOn(day, known.busy, now, known.working));
  for (let i = 1; !gaps.length && !g.loose && !afterGap && i <= FREE_AHEAD_DAYS; i++) {
    const day = addDays(g.to, i);
    if (day < known.until) afterGap = gapsOn(day, known.busy, now, known.working)[0] ?? null;
  }
  // No day was named: the events shown beside the free time are those of the day that has it.
  const day = g.loose ? gaps[0]?.day ?? today : null;
  return { ...look, gaps, afterGap, things: between(day ?? g.from, day ?? g.to).filter((t) => t.kind === "event") };
}
