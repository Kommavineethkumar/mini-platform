// A weekly review: what a week holds, what the person wrote about it, and where the hours left open go. Pure: the page draws it, and
// the worker answers the Agent from the same sums, so both say the same. The week's own numbers come from `weeklyAnalytics` (core.ts).
import { categories, categoryName, type Row, USUAL_CATEGORY, type Weekly } from "../core";
import { DAY, HOUR, minutesOf, toMinutes, WORK_END } from "../dayTime";
import { categoryShares } from "../patternsMath";
import type { ShareLine } from "../projects/projectModel";
import { addDays, clockWord, dayInWords, type Span } from "../planTimes";
import { twoWeeks } from "../sentences";
import { dayOf } from "../todayGlanceModel";
import { slotOn, weekOf } from "../weekPlan";
import { cut } from "../words";

export const ANSWERS = ["well", "blocked", "change"] as const;
export type Answer = (typeof ANSWERS)[number];
export type Words = Record<Answer, string>;
/** The most letters one answer keeps. */
export const ANSWER_MAX = 4000;
/** The most carried hours one review names. */
export const CARRIED_MAX = 100;
export const QUESTIONS: Record<Answer, { ask: string; hint: string }> = {
  well: { ask: "What went well?", hint: "Something to keep doing" },
  blocked: { ask: "What got in the way?", hint: "What took longer, or stopped you" },
  change: { ask: "What will you change?", hint: "One small thing for the next week" },
};

/** An hour that was left open, and where the review sent it. */
export interface Carried { title: string; to: "week" | "backlog"; date?: string; startTime?: string }
/** One week's review. Its id is the first day of the week it is about. */
export interface Review extends Row, Words { carried: Carried[]; finishedAt: string }

const isDate = (v: unknown): v is string => {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T12:00:00Z`);
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === v;
};
export { isDate };
const text = (v: unknown): string => (typeof v === "string" ? v : "");
const rec = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** What was sent on, checked: an entry without a name or a place to go is left out. */
export function readCarried(v: unknown): Carried[] {
  return (Array.isArray(v) ? v : []).flatMap((one): Carried[] => {
    const { title, to, date, startTime } = rec(one), name = cut(text(title).replace(/\s+/g, " ").trim(), 120);
    if (!name || (to !== "week" && to !== "backlog")) return [];
    return [{ title: name, to, ...(to === "week" && isDate(date) ? { date } : {}), ...(to === "week" && toMinutes(startTime) !== null ? { startTime: String(startTime) } : {}) }];
  }).slice(0, CARRIED_MAX);
}
/** A stored review as the page reads it; null for a record that is not about a week. */
export function readReview(row: Row): Review | null {
  if (!isDate(row.id)) return null;
  return { ...row, well: text(row.well), blocked: text(row.blocked), change: text(row.change), carried: readCarried(row.carried), finishedAt: text(row.finishedAt) };
}
export const hasWords = (r: Words): boolean => ANSWERS.some(a => r[a].trim() !== "");
export const NO_WORDS: Words = { well: "", blocked: "", change: "" };

const DAY_MS = 86_400_000;
const at = (date: string) => Date.parse(`${date}T12:00:00Z`);
export const daysBetween = (from: string, to: string): number => Math.round((at(to) - at(from)) / DAY_MS);
/** The review about the week from `from`. One made when the week began on another day still counts for the week it mostly covers. */
export function reviewOf<T extends { id: string }>(reviews: readonly T[], from: string): T | undefined {
  return reviews.find(r => r.id === from) ?? reviews.find(r => isDate(r.id) && Math.abs(daysBetween(from, r.id)) <= 3);
}

/** The first day of the week `date` is in. */
export const weekStart = (date: string, firstDay: number): string => weekOf([], date, firstDay)[0]?.date ?? date;
/** The earlier of two days. */
export const earlierOf = (a: string, b: string): string => (a.localeCompare(b) < 0 ? a : b);
export const daysOf = (from: string): string[] => Array.from({ length: 7 }, (_, i) => addDays(from, i));

export interface CategoryLine { category: string; hours: number; share: number; before: number }
export interface WeekFacts {
  from: string; to: string;
  now: Weekly; before: Weekly;
  /** Hours still planned, in clock order. */
  open: Row[];
  /** Each day's hours, closed ones first. */
  days: { date: string; hours: Row[] }[];
  /** Where the time went, most first, with the week before beside it. */
  went: CategoryLine[];
}
/** What an hour is called whose category Capital does not have. */
export const OTHER = "Something else";

const inWeek = (h: Row, from: string, to: string) => typeof h.date === "string" && h.date >= from && h.date <= to;
const when = (h: Row) => `${text(h.date)} ${text(h.startTime)}`;

export function weekFacts(hours: readonly Row[], from: string): WeekFacts {
  const to = addDays(from, 6), mine = hours.filter(h => inWeek(h, from, to)).sort((a, b) => when(a).localeCompare(when(b)));
  const { now, before } = twoWeeks([...hours], to);
  const named = (w: Weekly) => Object.values(w.categoryCounts).reduce((a, b) => a + b, 0);
  const counts = { ...now.categoryCounts, ...(now.count > named(now) ? { [OTHER]: now.count - named(now) } : {}) };
  const earlier: Record<string, number> = { ...before.categoryCounts, [OTHER]: before.count - named(before) };
  return {
    from, to, now, before, open: mine.filter(h => h.status === "planned"),
    days: daysOf(from).map(date => { const on = mine.filter(h => h.date === date); return { date, hours: [...on.filter(h => h.status === "completed"), ...on.filter(h => h.status === "planned")] }; }),
    went: categoryShares(counts).map(({ name, hours: n, share }) => ({ category: name, hours: n, share, before: earlier[name] ?? 0 })).filter(c => c.hours > 0 || c.before > 0),
  };
}
/** The category of an hour as `went` names it. */
export const lineOf = (h: Row): string => ((categories as readonly unknown[]).includes(h.category) ? String(h.category) : OTHER);
export const isEmptyWeek = (f: WeekFacts): boolean => f.now.count === 0 && f.open.length === 0;

const hrs = (n: number) => `${n} ${n === 1 ? "hour" : "hours"}`;
export { hrs as hoursWord };
/** "3 more than the week before." */
export function versusWords(now: number, before: number): string {
  const d = now - before;
  if (d === 0) return now === 0 ? "None in the week before either" : "The same as the week before";
  return before === 0 ? "None in the week before" : `${Math.abs(d)} ${d > 0 ? "more" : "fewer"} than the week before`;
}
/** The average value beside the week before, to one decimal; "" when either week has none. */
export function valueWords(now: number | null, before: number | null): string {
  if (now === null || before === null) return "";
  const d = Math.round(now * 10) / 10 - Math.round(before * 10) / 10, by = Math.abs(d).toFixed(1);
  return by === "0.0" ? "The same as the week before" : `${by} ${d > 0 ? "higher" : "lower"} than the week before`;
}
/** The week in one sentence, for the top of the page. */
export function headline(f: WeekFacts, over: boolean): string {
  if (isEmptyWeek(f)) return "Nothing planned or closed";
  return `${hrs(f.now.count)} closed${over ? "" : " so far"}${f.open.length ? `, ${f.open.length} still open` : ""}`;
}

/** Lines from the week itself that may help to begin an answer: one press puts them there. */
export function starters(f: WeekFacts): Record<Answer, string[]> {
  const closed = f.days.flatMap(d => d.hours).filter(h => h.status === "completed");
  const line = (v: unknown) => cut(text(v).replace(/\s+/g, " ").trim(), 140);
  const name = (h: Row) => line(h.intention) || line(h.actualActivity);
  const some = (all: string[]) => [...new Set(all.filter(Boolean))].slice(0, 3);
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
  const stops = new Map<string, number>();
  for (const h of closed) if (num(h.interruptions) > 0 && name(h)) stops.set(name(h), (stops.get(name(h)) ?? 0) + num(h.interruptions));
  return {
    well: some(closed.filter(h => num(h.score) >= 4).sort((a, b) => num(b.score) - num(a.score)).map(h => line(h.output) || name(h))),
    blocked: some([
      ...[...stops].sort((a, b) => b[1] - a[1]).map(([what, n]) => `Interrupted ${n === 1 ? "once" : `${n} times`} during ${what}`),
      ...closed.filter(h => num(h.score) === 1 || num(h.score) === 2).map(h => `${name(h)}, value ${num(h.score)} of 5`),
    ]),
    change: some(closed.map(h => line(h.followUp))),
  };
}
/** `words` with `add` on a line of its own after it. */
export const withLine = (words: string, add: string): string => cut(words.trim() ? `${words.trimEnd()}\n${add}` : add, ANSWER_MAX);

/** The change the person wanted, from the last review before this week that named one. Older than five weeks says nothing any more. */
export function lastChange(reviews: readonly Review[], from: string): string {
  const [last] = reviews.filter(r => r.finishedAt && r.change.trim() && r.id < from && daysBetween(r.id, from) >= 4 && daysBetween(r.id, from) <= 35).sort((a, b) => b.id.localeCompare(a.id));
  return last?.change.trim() ?? "";
}

// ---- Where hours left open go

export type Pick = "leave" | "week" | "backlog";
/** The week that open hours of the week from `from` go to: the one after it, or this week when that one is over too. */
export function nextWeek(from: string, today: string): string {
  const next = addDays(from, 7);
  return addDays(next, 6) >= today ? next : addDays(from, 7 * Math.floor(daysBetween(from, today) / 7));
}
export const nextWeekName = (target: string, today: string): string => (today >= target && today <= addDays(target, 6) ? "This week" : "Next week");

const weekday = (date: string): number => new Date(`${date}T12:00:00`).getDay() || 7;
export interface Place { date: string; startTime: string }
/**
 * Where each hour picked for the week from `target` lands: on its own weekday at its own time when that is free and still to come,
 * else the next day of that week with room. A day off (`off`, 1 for Monday) takes one only when nothing else can, or when it stood
 * on a day off before. Each lands clear of the ones before it and of `events`. Null where the week has no room left.
 */
export function placesIn(hours: readonly Row[], moving: readonly Row[], target: string, now: Date, off: readonly number[] = [6, 7], events: readonly Span[] = []): Map<string, Place | null> {
  const today = dayOf(now), days = daysOf(target), out = new Map<string, Place | null>();
  let plan = hours.filter(h => !moving.some(m => m.id === h.id));
  for (const h of moving) {
    const own = days.findIndex(d => weekday(d) === weekday(text(h.date))), rested = off.includes(weekday(text(h.date)));
    const turn = own < 0 ? days : [...days.slice(own), ...days.slice(0, own)];
    const free = turn.filter(d => d >= today), work = free.filter(d => rested || !off.includes(weekday(d)));
    // Its own time or one in the working day first; a late evening only when the week has nothing better.
    const found = [...work, ...free.filter(d => !work.includes(d))].flatMap(date => { const startTime = slotOn(plan, h, date, now, events); return startTime ? [{ date, startTime }] : []; });
    const place: Place | null = found.find(p => p.startTime === h.startTime || (toMinutes(p.startTime) ?? DAY) < WORK_END) ?? found[0] ?? null;
    out.set(h.id, place);
    if (place) plan = [...plan, { ...h, ...place }];
  }
  return out;
}

/** The hour of that week, from `target`, with the same words as one left open: a usual day or a repeat may have put it there already. */
export function plannedThere(hours: readonly Row[], h: Row, target: string): Row | undefined {
  const words = text(h.intention).trim().toLowerCase(), last = addDays(target, 6);
  return hours.filter(o => o.id !== h.id && o.status === "planned" && text(o.date) >= target && text(o.date) <= last && text(o.date) > text(h.date) && text(o.intention).trim().toLowerCase() === words)
    .sort((a, b) => `${text(a.date)}${text(a.startTime)}`.localeCompare(`${text(b.date)}${text(b.startTime)}`))[0];
}

export interface Step { action: string; input: object }
/** Every change that finishing makes, in order. The review comes last, so it is only finished once the hours are where it says. */
export function carrySteps(open: readonly Row[], picks: ReadonlyMap<string, Pick>, places: ReadonlyMap<string, Place | null>, /** The project an hour is in, which goes with it to the backlog. */ projectOf: (h: Row) => string | undefined = () => undefined, /** Whether the backlog item an hour was planned from still waits there. */ waits: (h: Row) => boolean = () => false): { steps: Step[]; carried: Carried[] } {
  const steps: Step[] = [], carried: Carried[] = [];
  for (const h of open) {
    const pick = picks.get(h.id) ?? "leave", title = text(h.intention).trim() || "Untitled", stamp = typeof h.updatedAt === "string" ? { expectedUpdatedAt: h.updatedAt } : {};
    const place = places.get(h.id), project = projectOf(h);
    if (pick === "week" && place && typeof h.updatedAt === "string") {
      steps.push({ action: "hour.restore", input: { hour: { ...h, ...place }, ...stamp } });
      carried.push({ title, to: "week", ...place });
    } else if (pick === "backlog") {
      steps.push(
        // One planned from an item that is still open only leaves the plan: the item then has that hour to plan again.
        ...(waits(h) ? [] : [{ action: "backlog.add", input: { title, category: (categories as readonly unknown[]).includes(h.category) ? h.category : USUAL_CATEGORY, energy: "Medium", minutes: 60, expectedOutput: text(h.expectedOutput), ...(project ? { project } : {}) } }]),
        { action: "hour.delete", input: { id: h.id, ...stamp } },
      );
      carried.push({ title, to: "backlog" });
    }
  }
  return { steps, carried };
}
/** "Moved 2 hours to next week and 1 to the backlog." */
export function carriedWords(carried: readonly Carried[], week: string): string {
  const w = carried.filter(c => c.to === "week").length, b = carried.length - w;
  if (!carried.length) return "";
  return `Moved ${w ? `${hrs(w)} to ${week.toLowerCase()}` : ""}${w && b ? ` and ${b} to the backlog` : b ? `${hrs(b)} to the backlog` : ""}`;
}
export const wentWhere = (c: Carried, today: string): string => (c.to === "backlog" ? "In the backlog" : c.date ? `${dayInWords(c.date, today).replace(/^./, l => l.toUpperCase())}${c.startTime ? ` at ${clockWord(c.startTime)}` : ""}` : "Moved to the week after");

// ---- When it is offered

/** The hour of the last working day from which the week counts as nearly over. */
const LATE = 15 * HOUR;
/**
 * The week worth looking back on now: this one from the afternoon of its last working day, else the one before on the first two days
 * of a new week. Null in between, for a week with nothing in it, and once it was reviewed or the person said no to it.
 */
export function weekToOffer(o: { hours: readonly Row[]; reviews: readonly Review[]; declined: readonly string[]; now: Date; firstDay: number; off: readonly number[] }): string | null {
  const today = dayOf(o.now), days = daysOf(weekStart(today, o.firstDay)), from = days[0] ?? today, i = days.indexOf(today);
  const lastWork = [...days].reverse().find(d => !o.off.includes(weekday(d))) ?? days[6] ?? today;
  const week = today > lastWork || (today === lastWork && minutesOf(o.now) >= LATE) ? from : i <= 1 ? addDays(from, -7) : null;
  if (!week || reviewOf(o.reviews, week)?.finishedAt || reviewOf(o.declined.map(id => ({ id })), week)) return null;
  const to = addDays(week, 6);
  return o.hours.some(h => inWeek(h, week, to) && (h.status === "completed" || (text(h.date) < today))) ? week : null;
}

// ---- As text

/** The dates of a week as this device writes them: "Dec 21 – 27", with the year when it is not this one. */
export function rangeWords(from: string, today: string): string {
  const to = addDays(from, 6), a = new Date(`${from}T12:00:00`), b = new Date(`${to}T12:00:00`);
  if (!Number.isFinite(a.getTime())) return from;
  return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", ...(from.slice(0, 4) === today.slice(0, 4) ? {} : { year: "numeric" }) }).formatRange(a, b).replace(/\s/g, " ");
}
/** The review as plain text, to paste into a note or a message. */
export function reviewText(f: WeekFacts, r: Words & { carried?: readonly Carried[] }, today: string, projects: readonly ShareLine[] = []): string {
  const parts: string[][] = [[
    `Week review, ${rangeWords(f.from, today)}`,
    isEmptyWeek(f) ? "Nothing was planned or closed." : `${hrs(f.now.count)} closed${f.open.length ? `, ${f.open.length} still open` : ""}. ${versusWords(f.now.count, f.before.count)}.`,
    ...(f.now.averageValue === null ? [] : [`Average value ${f.now.averageValue.toFixed(1)} of 5.`]),
  ]];
  const went = f.went.filter(c => c.hours > 0);
  if (went.length) parts.push(["Where the time went", ...went.map(c => `- ${categoryName(c.category)}: ${hrs(c.hours)}`)]);
  const worked = projects.filter(l => l.project && l.hours > 0);
  if (worked.length) parts.push(["Projects", ...worked.map(l => `- ${l.project?.name}: ${hrs(l.hours)}`)]);
  for (const a of ANSWERS) if (r[a].trim()) parts.push([QUESTIONS[a].ask, r[a].trim()]);
  if (r.carried?.length) parts.push(["Carried over", ...r.carried.map(c => `- ${c.title}: ${wentWhere(c, today)}`)]);
  if (f.open.length) parts.push(["Still open", ...f.open.map(h => `- ${text(h.intention)}`)]);
  return parts.map(p => p.join("\n")).join("\n\n");
}

/** `{ review: "2026-12-21" }` opens that week's review, `{ review: true }` the week worth looking back on. */
export function reviewFromParams(params: unknown): string | true | undefined {
  const { review } = rec(params);
  return review === true || isDate(review) ? review : undefined;
}
/** Whether an hour's time is over: a planned one that is not may still happen. */
export const isPast = (h: Row, now: Date): boolean => {
  const today = dayOf(now), start = toMinutes(h.startTime);
  return text(h.date) < today || (h.date === today && Math.min(DAY, (start ?? DAY) + HOUR) <= minutesOf(now));
};
