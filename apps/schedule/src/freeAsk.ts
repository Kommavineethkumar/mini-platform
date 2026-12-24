// "Am I free next Thursday afternoon?", typed in the search box: a day, with a part of it or a time, is answered with what is open
// then and what is not. Pure: FreeAnswer.tsx draws it. A line that says anything else ("Friday drinks") is a search and nothing more.
// It reads English only, with the reader of a typed event (typeEvent.ts), and goes by this person's own events alone.
import { quarterFrom } from "./freeTime";
import { MINUTE, addDays, atMinute, clock, rangeLabel, type Span, type WeekStart } from "./model";
import { readLine } from "./typeEvent";
import { isWholeDays } from "./wholeDays";

/** What was asked about. `exact`: a time was named, so the answer is yes or no. */
export interface FreeAsk extends Span { day: number; part: Part | null; exact: boolean }
type Part = "morning" | "lunchtime" | "afternoon" | "evening";

/** From and until when each part of a day is, in minutes; a day without one is looked at while people are up. */
const PARTS: Record<Part, [number, number]> = { morning: [8 * 60, 12 * 60], lunchtime: [12 * 60, 14 * 60], afternoon: [12 * 60, 18 * 60], evening: [18 * 60, 22 * 60] };
const UP: [number, number] = [8 * 60, 22 * 60];
const PART_WORDS: Record<string, Part> = { morning: "morning", lunch: "lunchtime", lunchtime: "lunchtime", afternoon: "afternoon", evening: "evening", night: "evening" };
/** The words that may stand round the day in a question. Any other word makes the line a search. */
const ASKING = new Set("am i i'm im are we is it what what's whats when do does did have has got anything something nothing any free busy open available time on the for at in my me there planned".split(" "));
/** An open time shorter than this is no time to offer. */
const SHORTEST = 15;
/** "sun" and "mon" are the first letters of other words too. */
const LEAST_LETTERS = 5;

export function readAsk(line: string, { now, weekStart }: { now: number; weekStart: WeekStart }): FreeAsk | null {
  let said = line.trim().toLowerCase().replace(/[?!.]+$/, "").replace(/’/g, "'");
  if (said.length < LEAST_LETTERS || said.length > 80) return null;
  let part: Part | null = null;
  said = said.replace(/\btonight\b/, () => { part = "evening"; return "today"; })
    .replace(/\b(?:(this)\s+|(?:in|at|for|over)\s+(?:the\s+)?)?(morning|lunch(?:time)?|afternoon|evening|night)\b/, (_, now_: string | undefined, word: string) => { part = PART_WORDS[word] ?? null; return now_ ? "today" : " "; });
  const t = readLine(said, { now, weekStart, names: [] });
  if (t.day === null || !t.dayNamed || t.repeat !== "none" || t.people.length > 0) return null;
  if (t.title.split(/[\s,]+/).some((w) => w && !ASKING.has(w))) return null;
  const chosen = part as Part | null;
  if (t.start !== null) {
    // "tomorrow evening at 7" is seven in the evening.
    const start = chosen !== null && chosen !== "morning" && t.start < 12 * 60 ? t.start + 12 * 60 : t.start;
    const from = atMinute(t.day, start);
    return { day: t.day, part: null, exact: true, start: from, end: from + (t.length ?? 60) * MINUTE };
  }
  const [from, to] = chosen ? PARTS[chosen] : UP;
  // "Thursday morning", asked on a Thursday afternoon, is the next one.
  const day = atMinute(t.day, to) <= now && !/\btoday\b|\d/.test(said) ? addDays(t.day, 7) : t.day;
  return { day, part: chosen, exact: false, start: atMinute(day, from), end: atMinute(day, to) };
}

export interface Taken extends Span { title: string }
export interface Answer {
  /** The time asked about has gone by. */
  over: boolean;
  /** Nothing at all is in the way of it. */
  all: boolean;
  open: Span[];
  taken: Taken[];
  /** Whole days, such as a trip or a birthday: they take no hours, so they are said beside the answer. */
  days: string[];
}

export function answerOf(ask: FreeAsk, mine: readonly Taken[], now: number): Answer {
  const near = mine.filter((e) => e.start < ask.end && e.end > ask.start).sort((a, b) => a.start - b.start || a.end - b.end);
  const taken = near.filter((e) => !isWholeDays(e)), days = [...new Set(near.filter(isWholeDays).map((e) => e.title))];
  if (ask.end <= now || (ask.exact && ask.start < now)) return { over: true, all: false, open: [], taken, days };
  const open: Span[] = [];
  let at = ask.start < now ? quarterFrom(now) : ask.start;
  const push = (end: number) => { if (end - at >= SHORTEST * MINUTE) open.push({ start: at, end }); };
  for (const e of taken) {
    if (e.start > at) push(e.start);
    at = Math.max(at, quarterFrom(e.end));
  }
  push(ask.end);
  const ahead = taken.filter((e) => e.end > now);
  return { over: false, all: ahead.length === 0, open: ask.exact && ahead.length > 0 ? [] : open, taken: ahead, days };
}

/** "Thu, Dec 31, afternoon", "Thu, Dec 31, 3 – 4 PM", with the year when it is not this one. */
export function askSaid(ask: FreeAsk, now: number, hour12: boolean): string {
  const d = new Date(ask.day), year = d.getFullYear() !== new Date(now).getFullYear();
  const day = d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", ...(year ? { year: "numeric" } : {}) });
  return ask.exact ? `${day}, ${rangeLabel(ask.start, ask.end, hour12)}` : ask.part ? `${day}, ${ask.part}` : day;
}

/** The answer in a few words, before the open times themselves. A whole day of something comes first: on a trip an open hour is not simply free. */
export function answerSaid(ask: FreeAsk, a: Answer): string {
  if (a.over) return "That time has passed.";
  const days = a.days.length > 0 ? `${a.days.join(" and ")}, all day. ` : "";
  if (!a.all && a.open.length === 0) return `${days}You are not free.`;
  if (!a.all) return days ? `${days}Otherwise free:` : "You are free:";
  if (days) return `${days}Nothing else ${ask.exact || ask.part ? "then" : "is planned"}.`;
  return ask.exact ? "You are free." : ask.part ? `You are free all ${ask.part}.` : "Nothing planned.";
}

/** One open time: "2 – 6 PM", or "from 6:30 PM" where nothing comes after it that day. */
export const openSaid = (s: Span, ask: FreeAsk, hour12: boolean): string =>
  (!ask.exact && ask.part === null && s.end === ask.end && s.start > ask.start ? `from ${clock(s.start, hour12)}` : rangeLabel(s.start, s.end, hour12));

/** An hour of an open time, or what there is of it; a time that was named is taken as it is. */
export const toAdd = (s: Span, ask: FreeAsk): Span => (ask.exact ? { start: ask.start, end: ask.end } : { start: s.start, end: Math.min(s.end, s.start + 60 * MINUTE) });

/** The days the question is about, for whoever has to look the events up. */
export const daysOfAsk = (ask: FreeAsk): Span => ({ start: ask.day, end: Math.max(addDays(ask.day, 1), ask.end) });
