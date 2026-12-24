// Where you want your hours to go (Labs, Capital's own `labsHourTargets` setting, off by default). A rough number of hours a week
// for the categories a person cares about, what this week gave each of them, and what would get there, in words. Pure:
// WantedHours.tsx draws it, and planning offers the one that is furthest from it. It describes and never grades: being under is
// not an error, so nothing here warns.
import { NO_WORKING_DAYS, type WorkingDays } from "@mini/kit";
import { categories, categoryLabel, type Row } from "./core";
import { DAY, HOUR, minutesOf, workOn } from "./dayTime";
import { backlogIdeas, type Idea, notYetToday, openStarts, rec, title } from "./planDay";
import { addDays } from "./planTimes";
import { topIntentions } from "./todayGlanceModel";
import { weekOf } from "./weekPlan";

export const TARGETS_LAB = "labsHourTargets";
export const targetsOn = (settings: Record<string, unknown> | null | undefined): boolean => settings?.[TARGETS_LAB] === true;

export const TARGETS_KEY = "capital.targets";
/** The most hours a week one category can ask for. */
export const TARGET_MAX = 60;
/** What an hour is called whose category Capital does not have. */
const OTHER = "Something else";
/** Weeks looked back on for a first suggestion. */
const LOOK_BACK = 4;

/** Hours a week by category; one that is not in it is not followed. */
export type Targets = Readonly<Record<string, number>>;
const whole = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? Math.min(TARGET_MAX, Math.max(0, Math.round(v))) : 0);
/** Only categories Capital has, and only those with hours. */
export const cleanTargets = (from: Record<string, unknown> | null): Targets =>
  Object.fromEntries(categories.flatMap(c => { const n = whole(from?.[c]); return n > 0 ? [[c, n]] : []; }));
export const readTargets = (stored: unknown): Targets => cleanTargets(rec(rec(stored)?.targets));
export const packTargets = (targets: Targets) => ({ targets });
export const totalOf = (targets: Targets): number => Object.values(targets).reduce((a, b) => a + b, 0);

const weekday = (day: string): number => new Date(`${day}T12:00:00`).getDay();
/** The seven days of the week `today` is in, as Today's week shows them. */
const daysOf = (today: string, firstDay: number): string[] => weekOf([], today, firstDay).map(d => d.date);

const closedIn = (hours: readonly Row[], from: string, to: string) => hours.filter(h => h.status === "completed" && typeof h.date === "string" && h.date >= from && h.date <= to);
const countOf = (hours: readonly Row[], category: string) => hours.filter(h => h.category === category).length;

/** What a week looked like lately: the usual hours of each category over the last weeks that had any. Empty with nothing to go by. */
export function usualHours(hours: readonly Row[], today: string, firstDay: number): Targets {
  const first = daysOf(today, firstDay)[0] ?? today;
  const weeks = Array.from({ length: LOOK_BACK }, (_, i) => closedIn(hours, addDays(first, -7 * (i + 1)), addDays(first, -7 * i - 1))).filter(w => w.length > 0);
  if (!weeks.length) return {};
  return cleanTargets(Object.fromEntries(categories.map(c => [c, weeks.reduce((n, w) => n + countOf(w, c), 0) / weeks.length])));
}

/** One category of the week: hours closed, hours still planned from now on, and hours wanted. */
export interface WeekRow { category: string; went: number; planned: number; wanted: number; need: number }
export interface Week {
  days: string[]; rows: WeekRow[];
  /** Hours of the week in categories nobody asked to follow, most first; what Capital has no name for comes last. */
  rest: { name: string; hours: number }[];
  /** Days from today on that still have a free working hour, each with how many. */
  free: { day: string; hours: number }[];
  today: string;
}

export function weekNow(targets: Targets, hours: readonly Row[], today: string, now: Date, firstDay: number, known: WorkingDays = NO_WORKING_DAYS): Week {
  const days = daysOf(today, firstDay), last = days[6] ?? today, at = minutesOf(now);
  const closed = closedIn(hours, days[0] ?? today, last);
  const clock = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  // An hour that went by without being closed is a question for Today, not one still to come.
  const ahead = hours.filter(h => h.status === "planned" && typeof h.date === "string" && h.date <= last && (h.date > today || (h.date === today && endOf(h) > clock)));
  const rows = categories.flatMap(category => {
    const wanted = targets[category] ?? 0;
    if (!wanted) return [];
    const went = countOf(closed, category), planned = countOf(ahead, category);
    return [{ category, went, planned, wanted, need: Math.max(0, wanted - went - planned) }];
  });
  const others = new Map<string, number>();
  for (const h of closed) {
    const c = typeof h.category === "string" ? h.category : "";
    if (Object.hasOwn(targets, c)) continue;
    const name = (categories as readonly string[]).includes(c) ? c : OTHER;
    others.set(name, (others.get(name) ?? 0) + 1);
  }
  // The person's own working hours, when Schedule says them; else the common ones, where a weekend counts only once the working days are over.
  const free = days.filter(d => d >= today).map(day => ({ day, hours: openStarts(hours, day, day === today ? at : 0, [], workOn(known, day)).length })).filter(d => d.hours > 0);
  const workdays = known.size ? free : free.filter(d => ![0, 6].includes(weekday(d.day)));
  return { days, rows, rest: [...others].map(([name, n]) => ({ name, hours: n })).sort((a, b) => Number(a.name === OTHER) - Number(b.name === OTHER) || b.hours - a.hours), free: workdays.length ? workdays : free, today };
}
/** When a planned hour ends, as "HH:mm"; one that runs past midnight, or has no time, counts until the day is over. */
function endOf(h: Row): string {
  const m = /^(\d{2}):(\d{2})$/.exec(typeof h.startTime === "string" ? h.startTime : ""), min = m ? Number(m[1]) * HOUR + Number(m[2]) + HOUR : DAY;
  return min >= DAY ? "24:00" : `${String(Math.floor(min / HOUR)).padStart(2, "0")}:${String(min % HOUR).padStart(2, "0")}`;
}

const dayName = (day: string) => new Date(`${day}T12:00:00`).toLocaleDateString(undefined, { weekday: "long" });
/** "today", "tomorrow", "on Friday". */
const onDay = (day: string, today: string) => (day === today ? "today" : day === addDays(today, 1) ? "tomorrow" : `on ${dayName(day)}`);
/** When there is still room: "today or tomorrow", "on Thursday or Friday", "by Friday". */
function when(week: Week, several: boolean): string {
  const [a, b, c] = week.free, last = week.free[week.free.length - 1];
  if (!a || !last) return "";
  if (!b) return onDay(a.day, week.today);
  if (several || c) return `by ${onDay(last.day, week.today).replace(/^on /, "")}`;
  const [one, two] = [onDay(a.day, week.today), onDay(b.day, week.today)];
  return `${one} or ${one.startsWith("on ") ? two.replace(/^on /, "") : two}`;
}

const hoursWord = (n: number) => `${n} ${n === 1 ? "hour" : "hours"}`;
/** "2 of 4 hours". */
export const wentWords = (r: WeekRow): string => `${r.went} of ${hoursWord(r.wanted)}`;
/** The difference in words: what would get there, or that it is there. */
export function differenceWords(r: WeekRow, week: Week): string {
  if (r.went > r.wanted) return `${r.went - r.wanted} more than you wanted.`;
  if (r.went === r.wanted) return "That is what you wanted.";
  if (r.need === 0) return r.planned === 1 ? "The one already planned gets there." : `The ${r.planned} already planned get there.`;
  if (r.went === 0 && r.planned === 0 && week.today === week.days[0]) return "The week has just begun.";
  const room = week.free.reduce((n, d) => n + d.hours, 0), and = r.planned ? `With the ${r.planned} planned, ` : "";
  if (room === 0) return "No free hour is left this week.";
  if (r.need > room) return `There is room for ${room} more this week.`;
  if (r.need > 1) return `${and}${r.need} more ${when(week, true)} get there.`;
  return `${and ? `${and}one` : "One"} more ${when(week, false)} gets there.`;
}

/** The category furthest from what was wanted, counting what is planned; the larger share of it first when two are as far. */
export const furthest = (week: Week): WeekRow | null =>
  [...week.rows].filter(r => r.need > 0).sort((a, b) => b.need - a.need || b.need / b.wanted - a.need / a.wanted)[0] ?? null;

export interface Suggestion extends Idea { category: string; note: string; /** Nothing to name yet: only the category is suggested. */ unnamed?: boolean }
/** What to plan next to get there: an open backlog item of that category, else what the person did for it before, else the category itself. */
export function suggestion(week: Week, hours: readonly Row[], backlog: readonly Row[]): Suggestion | null {
  const row = furthest(week);
  if (!row) return null;
  const { category } = row, note = `${categoryLabel(category)}, ${wentWords(row)} this week${row.planned ? `, ${row.planned} planned` : ""}`;
  const open = notYetToday(backlogIdeas(backlog.filter(b => b.category === category)), hours, week.today)[0];
  if (open) return { ...open, category, note };
  const again = topIntentions(hours.filter(h => h.category === category), 20).map(t => title(t.intention)).filter(Boolean).map(name => ({ key: `want:${category}`, title: name }));
  const before = notYetToday(again, hours, week.today)[0];
  return before ? { ...before, category, note } : { key: `want:${category}`, title: `An hour for ${categoryLabel(category).toLowerCase()}`, category, note, unnamed: true };
}
