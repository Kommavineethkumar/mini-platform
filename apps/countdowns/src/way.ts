// The way to a day, or on from one: how far along it is, the moments on it, the person's own steps, and the same length in other words. Pure.
import { madeOn, type Row, type Step } from "./core";
import { standingOf } from "./runs";
import { addDays, addMonths, dateText, dayInYear, daysBetween, momentOf, parts, plural, spanText, workingDays } from "./days";

export interface Along { from: string; to: string; /** From 0 to 1. */ part: number; /** What it goes to, when that is not the day itself: "1,000 days". */ next?: string }
export interface Mark { key: string; day?: string; text: string; past: boolean; /** The person's own. */ step?: Step; /** The day itself. */ goal?: true }

const thousands = (n: number): string => String(n).replace(/\B(?=(\d{3})+$)/g, ",");
const at = (day: string, time = "00:00"): number => momentOf(day, time);
const partOf = (from: number, to: number, now: number): number => Math.min(1, Math.max(0, (now - from) / (to - from)));

/** Round numbers after a day, in the order they come. */
function rounds(day: string): { day: string; text: string }[] {
  const years = [1, 2, 3, 4, 5, 10, 15, 20, 25, 30, 40, 50, 60, 70, 75, 80, 90, 100].map((n) => ({ day: addMonths(day, n * 12), text: plural(n, "year") }));
  const months = [1, 3, 6].map((n) => ({ day: addMonths(day, n), text: plural(n, "month") })), days = [100, 500, 1000, 2000, 5000, 10_000, 20_000].map((n) => ({ day: addDays(day, n), text: `${thousands(n)} days` }));
  return [{ day: addDays(day, 7), text: "1 week" }, ...months, ...days, ...years].sort((a, b) => a.day.localeCompare(b.day));
}

/** The day that the way begins: the one before, when it comes round; else the one chosen, or when it was added. */
export function startOf(r: Row, today: string): string {
  // Counted from its own day: the time before 28 February may have been the 29th, and before 30 April the 31st.
  if (r.yearly) { const before = dayInYear(r.date, parts(r.day)[0] - 1); return before <= today ? before : madeOn(r, today); }
  if (r.every && r.day !== r.date) { const [y1, m1] = parts(r.date), [y2, m2] = parts(r.day); return r.every === "week" ? addDays(r.day, -7) : addMonths(r.date, (y2 - y1) * 12 + (m2 - m1) - 1); }
  return r.start ?? madeOn(r, today);
}

/** How far along it is. Null where there is no way to speak of: it has passed, or it was added a day before. */
export function alongOf(r: Row, today: string, now: number): Along | null {
  if (r.group === "passed") return null;
  if (r.group === "since") {
    const all = rounds(r.date), next = all.find((m) => m.day > today), last = all.filter((m) => m.day <= today).at(-1);
    return next ? { from: last?.day ?? r.date, to: next.day, part: partOf(at(last?.day ?? r.date), at(next.day), now), next: next.text } : null;
  }
  const from = startOf(r, today);
  return from <= today && daysBetween(from, r.day) >= 2 ? { from, to: r.day, part: partOf(at(from), at(r.day, r.time), now) } : null;
}

const PAST_SHOWN = 2, NEXT_SHOWN = 3;
/** Everything on the way in the order it comes: round numbers, the person's own steps, and the day itself. What has no day comes last. */
export function marksOf(r: Row, today: string): Mark[] {
  const own = (r.steps ?? []).map((step): Mark => ({ key: step.id, ...(step.date ? { day: step.date } : {}), text: step.text, past: !!step.done, step }));
  const auto = (all: { day: string; text: string }[]) => all.map((m): Mark => ({ key: `~${m.text}`, ...m, past: m.day <= today }));
  let round: Mark[] = [];
  if (r.group === "since") { const all = auto(rounds(r.date)), next = all.findIndex((m) => !m.past); round = all.slice(Math.max(0, (next < 0 ? all.length : next) - PAST_SHOWN), next < 0 ? undefined : next + NEXT_SHOWN); const best = standingOf(r, today); if (best?.day && best.day > today) round.push({ key: "~best", day: best.day, text: `Your longest, ${plural(best.best, "day")}`, past: false }); }
  // Working days are counted another way, so "100 days to go" would not agree with the number above it.
  else if (r.group === "coming" && !r.weekdays) {
    const from = startOf(r, today);
    round = auto([[12, "1 year to go"], [6, "6 months to go"], [1, "1 month to go"]].map(([n, text]) => ({ day: addMonths(r.day, -Number(n)), text: String(text) })).concat([[100, "100 days to go"], [7, "1 week to go"], [1, "The day before"]].map(([n, text]) => ({ day: addDays(r.day, -Number(n)), text: String(text) })))
      .filter((m) => m.day > from));
  }
  const goal: Mark = r.group === "since" ? { key: "~goal", day: r.date, text: r.name, past: true, goal: true } : { key: "~goal", day: r.day, text: r.name, past: r.group === "passed" || r.day < today, goal: true };
  // On one day the person's own come first, and the day itself last.
  const rank = (m: Mark) => (m.goal ? (r.group === "since" ? 0 : 3) : m.step ? 1 : 2);
  return [...own, ...round, goal].sort((a, b) => (a.day ?? "9").localeCompare(b.day ?? "9") || rank(a) - rank(b));
}

/** The first of the person's own steps that is not done, for the list. */
export function nextStep(r: Row, today: string): string {
  const step = r.group === "passed" ? undefined : r.steps?.find((s) => !s.done);
  return step ? `Next: ${step.text}${step.date ? `, ${step.date === today ? "today" : dateText(step.date, today)}` : ""}` : "";
}

/** The same length by the calendar, in weeks and in working days. */
export function inOtherWords(r: Row, today: string): string[] {
  const n = Math.abs(r.days), [a, b] = r.days > 0 ? [today, r.day] : [r.day, today];
  if (n < 7) return [];
  const span = spanText(a, b), weeks = n >= 14 ? [plural(Math.floor(n / 7), "week"), n % 7 ? plural(n % 7, "day") : ""].filter(Boolean).join(", ") : "";
  return [span === plural(n, "day") ? "" : span, weeks, r.weekdays ? plural(n, "day") : r.group === "coming" ? plural(workingDays(today, r.day), "working day") : ""].filter(Boolean);
}

/** The moment it counts to or from by the second. Null without a time, and where only working days count. */
export function momentFor(r: Row): number | null { return r.time && !r.weekdays && r.group !== "passed" ? at(r.group === "since" ? r.date : r.day, r.time) : null; }
export const clockParts = (ms: number): { days: number; hours: number; minutes: number; seconds: number } => {
  const s = Math.floor(Math.abs(ms) / 1000);
  return { days: Math.floor(s / 86_400), hours: Math.floor(s / 3600) % 24, minutes: Math.floor(s / 60) % 60, seconds: s % 60 };
};
