// The launcher's answer to a question about the days ahead ("today", "what's next", "free tomorrow"), in words and rows: one
// line that sums it up, then the things themselves as ordinary found rows, so Return opens them, the side previews them and the
// Actions menu works as after any search. What the question is and which things answer it: state/dayGlance.ts. Pure.
import { headOf } from "../../state/headOf";
import type { WorkingDays } from "@mini/kit";
import type { ActionInfo } from "@mini/types";
import type { CrossHit } from "../../state/crossSearch";
import { DUE_DAYS, WORK, dayKey, lookAt, worksOn, type Gap, type Glance, type Look, type Thing, type ThingKind } from "../../state/dayGlance";
import { glanceSources, type GlanceAnswer } from "../../state/dayGlanceAsk";
import { addDays, atMinute, clockSaid, startOfDay } from "../../state/quickAdd";
import type { PaletteItem, PaletteKind } from "../../state/rank";
import { readReminders, type Reminder } from "../../pages/reminders/logic";
import type { PaletteGroup } from "./bar";
import { hiddenWords } from "./onlyYours";
import { lengthSaid, rangeSaid } from "./quickAdd";

export const GLANCE_GROUP_KEY = "launcher:glance";
const PREFIX = "glance:";
export const GLANCE_ID = `${PREFIX}sum`;
/** At most this many things have a row; the side lists them all. */
export const GLANCE_ROWS = 10;
const LATE_ROWS = 3;
/** An agenda longer than this is one to open in Schedule. */
const AGENDA_LINES = 40;
const MINUTE = 60_000, SOON = 3 * 60 * MINUTE, DAY = 24 * 60 * MINUTE;

export interface AgendaLine { when: string; what: string; more?: string; is?: "over" | "late" | "now" | "free" }
export interface Agenda { parts: { heading?: string; lines: AgendaLine[] }[]; says: string[] }

export type GlanceData =
  | { glance: "sum"; agenda: Agenda; /** Where Return goes. */ open: { appId: string; name: string; day: number | null } | null; join: CrossHit | null }
  | { glance: "gap"; open: { appId: string; name: string; day: number } }
  | { glance: "join"; join: CrossHit }
  | { glance: "date"; open: { appId: string; name: string; params: Record<string, unknown> } }
  /** What is done with it: reminders.ts. */
  | { glance: "reminder"; reminder: Reminder };
export const glanceOf = (it: PaletteItem | undefined): GlanceData | null => (it?.kind === "view" && it.id.startsWith(PREFIX) ? (it.data as GlanceData) : null);

/** What Return does, for the foot and the button. */
export function glanceVerb(d: GlanceData): string {
  return d.glance === "join" ? "join" : d.glance === "sum" && !d.open ? "do nothing" : "open";
}

// ---------------------------------------------------------------- days and times in words

const words = (o: Intl.DateTimeFormatOptions) => {
  const f = new Intl.DateTimeFormat(undefined, o);
  // "Friday, Jan 2" stands beside other commas and colons.
  return (t: number): string => f.formatToParts(t).map((p, i, all) => (p.type === "literal" && all[i - 1]?.type === "weekday" ? " " : p.value)).join("");
};
const weekday = words({ weekday: "long" }), shortDate = words({ day: "numeric", month: "short" }), date = words({ weekday: "long", day: "numeric", month: "short" }), dateYear = words({ weekday: "long", day: "numeric", month: "short", year: "numeric" });

/** "today", "tomorrow", "Friday 2 Jan"; `short`: only "Friday" for the days that follow. */
export function dayName(day: number, now: number, short = false): string {
  const today = startOfDay(now);
  if (day === today) return "today";
  if (day === addDays(today, 1)) return "tomorrow";
  if (short && day > today && day < addDays(today, 7)) return weekday(day);
  return (new Date(day).getFullYear() === new Date(now).getFullYear() ? date : dateYear)(day);
}
/** "on Friday 2 Jan", but "today". */
const onDay = (day: number, now: number): string => { const d = dayName(day, now); return d === "today" || d === "tomorrow" ? d : `on ${d}`; };
const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
const many = (n: number, one: string, more = `${one}s`): string => `${n} ${n === 1 ? one : more}`;
const clip = (s: string, max = 48): string => (s.length > max ? `${headOf(s, max - 1).trimEnd()}…` : s);
const listed = (parts: readonly string[]): string => (parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`);
const isDue = (t: Thing): boolean => t.kind === "task" || t.kind === "todo";
const onNow = (t: Thing, now: number): boolean => t.kind === "event" && !t.over && t.at !== null && t.at <= now;

/** "in 25 minutes", "tomorrow at 10:00 AM", "due Friday". */
function whenSaid(t: Thing, now: number): string {
  if (t.late) return `overdue since ${dayName(t.day, now)}`;
  const day = dayName(t.day, now, true);
  if (t.at === null) return isDue(t) ? `due ${day}` : day;
  return t.at > now && (t.day === startOfDay(now) || t.at - now < SOON) ? `in ${lengthSaid(Math.ceil((t.at - now) / MINUTE))}` : `${day} at ${clockSaid(t.at)}`;
}

/** When what is on now is over: a time today or in the night, else the day too. */
const untilSaid = (end: number, now: number): string => (end - now > DAY ? `${dayName(startOfDay(end), now, true)} at ${clockSaid(end)}` : clockSaid(end));

/** The second line of a thing's row. `day`: more than one day is listed, so each says its own. */
function lineOf(t: Thing, now: number, day: boolean): string {
  if (t.kind === "date") return [[day ? capital(dayName(t.day, now, true)) : "", t.at !== null && t.end !== null ? rangeSaid(t.at, t.end) : ""].filter(Boolean).join(", "), t.where].filter(Boolean).join(" · ");
  const time = t.kind === "event"
    ? onNow(t, now) ? `Now, until ${untilSaid(t.end ?? now, now)}` : t.at !== null && t.end !== null ? rangeSaid(t.at, t.end) : t.end !== null && t.end < addDays(t.day, 1) ? `Until ${clockSaid(t.end)}` : "All day"
    : t.kind === "reminder" ? `Reminder at ${clockSaid(t.at ?? now)}` : t.kind === "routine" ? `Runs at ${clockSaid(t.at ?? now)}`
      : t.late ? `Overdue, was due ${dayName(t.day, now)}` : `Due ${dayName(t.day, now, true)}`;
  const said = day && !isDue(t) && !onNow(t, now) ? `${capital(dayName(t.day, now, true))}, ${time.charAt(0).toLowerCase()}${time.slice(1)}` : time;
  return [said, t.kind === "todo" ? `To-do in ${t.where}` : t.where, t.who && (t.kind === "event" ? `With ${t.who}` : `For ${t.who}`)].filter(Boolean).join(" · ");
}

// ---------------------------------------------------------------- the agenda beside the list

function agendaLine(t: Thing, now: number): AgendaLine {
  const more = [t.kind === "todo" || t.kind === "date" ? t.where : "", t.kind === "event" ? t.who && `With ${t.who}` : t.who && `For ${t.who}`, t.kind === "reminder" ? "Reminder" : t.kind === "routine" ? "Routine" : ""].filter(Boolean).join(" · ");
  const base = { what: t.title, ...(more ? { more } : {}) };
  if (t.late) return { when: shortDate(t.day), ...base, is: "late" };
  if (t.at === null) return { when: isDue(t) ? "Due" : "All day", ...base, ...(t.over ? { is: "over" as const } : {}) };
  return { when: clockSaid(t.at), ...base, ...(t.over ? { is: "over" as const } : onNow(t, now) ? { is: "now" as const } : {}) };
}

function agendaOf(g: Glance, look: Look, now: number): Agenda["parts"] {
  const free: { day: number; at: number; line: AgendaLine }[] = look.gaps.map((x) => ({ day: x.day, at: x.start, line: { when: clockSaid(x.start), what: `Free until ${clockSaid(x.end)}`, more: lengthSaid((x.end - x.start) / MINUTE), is: "free" } }));
  const rows = [...look.things.map((t) => ({ day: t.day, at: t.at ?? 0, line: agendaLine(t, now) })), ...free].sort((a, b) => a.day - b.day || a.at - b.at);
  const days = [...new Set(rows.map((r) => r.day))];
  const plain = days.length < 2 && !look.late.length && (g.ask === "day" || (g.ask === "free" && !g.loose));
  let room = AGENDA_LINES;
  const parts = [
    ...(look.late.length ? [{ heading: "Overdue", lines: look.late.map((t) => agendaLine(t, now)) }] : []),
    ...days.map((d) => ({ ...(plain ? {} : { heading: capital(dayName(d, now)) }), lines: rows.filter((r) => r.day === d).map((r) => r.line) })),
  ];
  return parts.map((p) => { const lines = p.lines.slice(0, Math.max(0, room)); room -= lines.length; return { ...p, lines }; }).filter((p) => p.lines.length);
}

// ---------------------------------------------------------------- the line that sums it up

interface Sum { title: string; sub?: string }
const COUNTS: readonly [ThingKind, string, string][] = [["event", "event", "events"], ["date", "from your apps", "from your apps"], ["task", "task due", "tasks due"], ["todo", "to-do", "to-dos"], ["reminder", "reminder", "reminders"], ["routine", "routine", "routines"]];

function daysSum(g: Extract<Glance, { ask: "day" | "week" }>, look: Look, unsure: boolean, calendar: boolean, now: number): Sum {
  const left = look.things.filter((t) => !t.over), over = left.length < look.things.length;
  const name = g.ask === "week" ? (g.next ? "next week" : "this week") : dayName(g.from, now);
  const counts = COUNTS.flatMap(([kind, one, more]) => { const n = left.filter((t) => t.kind === kind).length; return n ? [kind === "event" && over ? `${many(n, "more event")}` : many(n, one, more)] : []; });
  if (look.late.length) counts.splice(Math.min(2, counts.length), 0, `${look.late.length} overdue`);
  const next = left.find((t) => t.at !== null && t.at > now);
  if (counts.length) {
    const rest = counts.slice(3);
    return { title: `${capital(name)}: ${counts.slice(0, 3).join(", ")}`, ...(rest.length ? { sub: `Also ${listed(rest)}` } : next?.at ? { sub: g.from <= startOfDay(now) ? `Next: ${clip(next.title)} ${whenSaid(next, now)}` : `First: ${clip(next.title)} ${g.ask === "week" ? whenSaid(next, now) : `at ${clockSaid(next.at)}`}` } : {}) };
  }
  if (unsure) return { title: capital(name) };
  // Without a calendar, an empty day only means that nothing is due.
  return { title: over ? `Nothing more ${name}` : `Nothing ${calendar ? "" : "due "}${g.ask === "week" ? name : onDay(g.from, now)}`, sub: look.after ? `Next: ${clip(look.after.title)}, ${whenSaid(look.after, now)}` : "Nothing in the 30 days after it either." };
}

function nextSum(look: Look, unsure: boolean, calendar: boolean, now: number): Sum {
  const on = look.things.find((t) => onNow(t, now)), first = look.things.find((t) => !onNow(t, now));
  const then = first ? `${clip(first.title)}${first.at !== null && whenSaid(first, now).startsWith("in ") ? " " : ", "}${whenSaid(first, now)}` : "";
  if (on) return { title: `On now: ${clip(on.title)}, until ${untilSaid(on.end ?? now, now)}`, sub: then ? `Then ${then}` : "Nothing after it in the next 30 days." };
  if (first && isDue(first)) return { title: `Next: ${then}` };
  if (first) return { title: `Next: ${then}`, sub: lineOf(first, now, first.day !== startOfDay(now)) };
  return unsure ? { title: "What's next" } : !calendar ? { title: "Nothing is due" } : { title: "Nothing is coming up", sub: "The next 30 days are clear." };
}

function dueSum(g: Extract<Glance, { ask: "due" }>, look: Look, unsure: boolean, now: number): Sum {
  const parts = [look.late.length ? `${look.late.length} overdue` : "", look.things.length ? `${look.things.length} due in the next ${DUE_DAYS} days` : ""].filter(Boolean);
  if (parts.length) return { title: parts.join(", ") };
  if (unsure) return { title: g.late ? "Overdue" : "What is due" };
  return g.late ? { title: "Nothing is overdue" } : { title: `Nothing is due in the next ${DUE_DAYS} days`, ...(look.after ? { sub: `Next: ${clip(look.after.title)}, ${whenSaid(look.after, now)}` } : {}) };
}

const gapSaid = (x: Gap): string => rangeSaid(x.start, x.end);
/** What free time goes by. `one`: the only day asked about. */
function hoursLine(day: number, one: boolean, working: WorkingDays | undefined): string {
  if (!working?.size) return `Working hours are Monday to Friday, ${rangeSaid(atMinute(day, WORK.from), atMinute(day, WORK.to))}.`;
  if (!one || !working.has(dayKey(day))) return "Goes by your working hours in Schedule.";
  const parts = worksOn(day, working);
  return parts.length ? `Your working hours are ${listed(parts.map((p) => rangeSaid(atMinute(day, p.from), atMinute(day, p.to))))}.` : "It is a day off in your working hours.";
}

function freeSum(g: Extract<Glance, { ask: "free" }>, look: Look, unsure: boolean, now: number, working?: WorkingDays): Sum {
  const one = g.loose || g.from === g.to, day = g.loose ? look.gaps[0]?.day ?? startOfDay(now) : g.from;
  const week = g.from <= startOfDay(now) ? "this week" : "next week";
  if (unsure) return { title: "Free time" };
  if (look.gaps.length) {
    const more = look.gaps.length - 2, shown = look.gaps.slice(0, 2).map(gapSaid);
    return one ? { title: `Free ${onDay(day, now)}: ${more > 0 ? `${shown.join(", ")} and ${more} more` : listed(shown)}` } : { title: `Free ${week}: ${many(look.gaps.length, "open time")}` };
  }
  const dayOff = one && worksOn(day, working).length === 0;
  const title = dayOff ? `No working hours ${onDay(day, now)}` : `No free hour ${one ? (day === startOfDay(now) ? "left today" : onDay(day, now)) : week}`;
  return { title, ...(look.afterGap ? { sub: `Next free time: ${dayName(look.afterGap.day, now, true)}, ${gapSaid(look.afterGap)}` } : {}) };
}

// ---------------------------------------------------------------- the rows

const KIND: Record<ThingKind, PaletteKind> = { event: "event", date: "view", task: "task", todo: "note", reminder: "view", routine: "routine" };
const ICON: Record<ThingKind, string> = { event: "cal", date: "cal", task: "kanban", todo: "note", reminder: "bell", routine: "clock" };
const TITLE: Record<Glance["ask"], string> = { day: "Your day", week: "Your week", next: "What's next", due: "Due", free: "Free time" };
export const glanceTitle = (g: Glance): string => TITLE[g.ask];

export const thingRow = (t: Thing, now: number, day: boolean): PaletteItem => ({
  id: `${PREFIX}${t.kind}:${t.appId}:${t.ref}:${t.day}`, kind: KIND[t.kind], title: t.title, sub: lineOf(t, now, day), icon: t.date?.icon ?? ICON[t.kind],
  data: t.date ? { glance: "date", open: { appId: t.appId, name: t.date.appName, params: t.date.params } } satisfies GlanceData : t.hit ?? { glance: "reminder", reminder: readReminders({ reminders: [t.row] })[0] ?? { id: t.ref, text: t.title, repeat: null, at: t.at } } satisfies GlanceData,
});

const canJoin = (t: Thing | undefined, now: number): CrossHit | null => { const c = t?.hit?.facts?.call; return t?.hit && c && now >= c.from && now < c.until ? t.hit : null; };

/** The question as it stands before anything has answered: the line keeps its place, so nothing moves under Return. */
function waiting(g: Glance, now: number): string {
  switch (g.ask) {
    case "day": return capital(dayName(g.from, now));
    case "week": return g.next ? "Next week" : "This week";
    case "next": return "What's next";
    case "due": return g.late ? "Overdue" : "What is due";
    case "free": return "Free time";
  }
}

const isPrivate = (t: Thing): boolean => t.hit?.facts?.private === true;
/** The rows for `g`, or none when no installed app can answer it. `answer`: null while the apps are being asked. `hide`: somebody else may see the screen. */
export function glanceItems(g: Glance, answer: GlanceAnswer | null, actions: readonly ActionInfo[], at: number, hide = false): PaletteItem[] {
  const sources = glanceSources(g, actions), now = answer?.now ?? at;
  if (!sources.size) return [];
  const app = (kind: ThingKind, day: number | null) => { const a = sources.get(kind); return a ? { appId: a.appId, name: a.appName || "its app", day } : null; };
  const summary = (s: Sum, agenda: Agenda, day: number | null, join: CrossHit | null = null): PaletteItem => ({
    id: GLANCE_ID, kind: "view", title: s.title, sub: s.sub, icon: g.ask === "due" ? "kanban" : g.ask === "free" ? "clock" : "cal",
    data: { glance: "sum", agenda, join, open: app("event", day) ?? app("task", null) ?? app("todo", null) } satisfies GlanceData,
  });
  const from = "from" in g ? g.from : startOfDay(now);
  if (!answer) return [summary({ title: waiting(g, now), sub: "Looking…" }, { parts: [], says: [] }, from)];
  const unsure = answer.missing.length > 0, days = g.ask !== "day", calendar = sources.has("event");
  const known = hide ? { ...answer.known, things: answer.known.things.filter((t) => !isPrivate(t)) } : answer.known, seen = lookAt(g, known, now);
  const kept = hide ? lookAt(g, answer.known, now).things.filter((t) => isPrivate(t) && !t.over).length : 0, keeps = kept ? `${hiddenWords(kept, "event")}.` : "";
  // Time nobody could check is not free.
  const look = unsure ? { ...seen, gaps: [], afterGap: null } : seen;
  // With something hidden a day is not called empty.
  const said = g.ask === "next" ? nextSum(look, unsure || !!keeps, calendar, now) : g.ask === "due" ? dueSum(g, look, unsure, now) : g.ask === "free" ? freeSum(g, look, unsure, now, answer.known.working) : daysSum(g, look, unsure || !!keeps, calendar, now);
  const sum = said.sub || !keeps || g.ask === "free" ? said : { ...said, sub: keeps };
  const left = look.things.filter((t) => !t.over);
  const events = left.filter((t) => t.kind === "event"), join = g.ask === "next" || g.ask === "day" ? canJoin(events.find((t) => canJoin(t, now)), now) : null;
  const says = [
    ...(keeps && sum.sub !== keeps ? [keeps] : []),
    ...(look.others ? [`${look.others} more ${look.others === 1 ? "is" : "are"} for other people.`] : []),
    ...(look.incomplete ? ["Schedule could not read all of its events, so some may be missing."] : []),
    ...(answer.failed.length ? [`${listed(answer.failed)} did not answer, so this may not be all of it.`] : []),
    ...(g.ask === "free" ? [hoursLine(from, !g.loose && g.from === g.to, answer.known.working)] : []),
    ...(g.ask === "next" && !join && events[0]?.hit?.facts?.call && events[0].at !== null ? [`${clip(events[0].title)} has a call. You can join from 10 minutes before it starts.`] : []),
  ];
  const agenda = { parts: agendaOf(g, look, now), says };
  // The Schedule opens on the day that is shown: the one with the free time, or the one of the next event.
  const openAt = g.ask === "free" ? look.gaps[0]?.day ?? look.afterGap?.day ?? from : g.ask === "next" ? events[0]?.day ?? from : from;
  const rows: PaletteItem[] = [summary(sum, agenda, openAt, join)];
  if (join) rows.push({ id: `${PREFIX}join`, kind: "view", title: `Join ${clip(join.title, 60)}`, sub: "Opens its call", icon: "present", data: { glance: "join", join } satisfies GlanceData });
  if (g.ask === "free") {
    const target = app("event", from);
    if (target) for (const x of (look.gaps.length ? look.gaps : look.afterGap ? [look.afterGap] : []).slice(0, GLANCE_ROWS - 1)) {
      rows.push({ id: `${PREFIX}gap:${x.start}`, kind: "view", title: gapSaid(x), sub: `${capital(dayName(x.day, now, true))} · ${lengthSaid((x.end - x.start) / MINUTE)} free`, icon: "clock", data: { glance: "gap", open: { ...target, day: x.day } } satisfies GlanceData });
    }
    return rows;
  }
  const none = !left.length && !look.late.length && look.after ? [look.after] : [];
  const late = g.ask === "due" && g.late ? look.late : look.late.slice(-LATE_ROWS);
  const things = [...late, ...left, ...none].slice(0, GLANCE_ROWS);
  return [...rows, ...things.map((t) => thingRow(t, now, days || none.length > 0))];
}

/** A question leads the list, after an answer, and an alias that is the same word (`keep` groups). What it lists is listed once: an event or a task the search also found stays only here; a note stays, since the to-do in it is another thing. */
export function placeGlance(groups: PaletteGroup[], g: Glance | null, items: readonly PaletteItem[], keep = 0): PaletteGroup[] {
  if (!g || !items.length) return groups;
  const shown = new Set(items.flatMap((i) => (i.kind === "event" || i.kind === "task" || i.kind === "routine" ? [`${i.kind} ${(i.data as CrossHit).ref}`] : [])));
  const rest = groups.map((x) => ({ ...x, items: x.items.filter((i) => !shown.has(`${i.kind} ${(i.data as CrossHit | undefined)?.ref}`)) })).filter((x) => x.items.length);
  let at = Math.min(keep, rest.length);
  while (rest[at] && (rest[at]?.kind === "calc" || rest[at]?.kind === "quicklink")) at++;
  return [...rest.slice(0, at), { kind: "view", key: GLANCE_GROUP_KEY, title: glanceTitle(g), items: [...items] }, ...rest.slice(at)];
}
