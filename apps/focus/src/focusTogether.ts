// "Focus together at a time": a block someone proposed for later today or tomorrow, and who said "I'm in". The rules, without a
// page or a room.
//
// The team room is "focus-plans". A plan has no entry of its own and no owner: it is what the people who are in say, each in an
// entry only they write, with the same tag, time, length and words. Proposing is being the first one in. So nobody's press can
// take a time away from the others: whoever proposed it can be out again like anyone else, those who are left keep it and read
// that they do, and it is gone when nobody is in. No two people ever write the same entry either.
//
// So a plan is moved like that too: whoever was in it first says another time, length or words in their own entry, and what it was
// before (`was`). The others are still in for the time they said, read on that line that it was moved, and go along with one press,
// which writes their own entry. An older Focus does not know `was`, and shows two plans.
//
// Being in shares that one plan, and says so by the button. It does not turn on "Let others see when I'm focusing" (inFocus.ts):
// this room never says that a timer runs. Whose an entry is comes from the `by` the Portal recorded.
//
// Nothing starts by itself. A person's own Focus takes their entries away once the plan is over (KEEP_MS).
import { cleanName } from "./inFocus";
import { BLOCK_MAX, BLOCK_MIN } from "./moreTime";
import type { News } from "./planCare";

export const PLANS_ROOM = "focus-plans";
const MINUTE = 60_000;
/** The lengths a plan may have. */
export const PLAN_SHORTEST = 15;
export const WORDS_MAX = 60;
/** The most plans one person can have proposed at once, and the most a place has coming up. */
export const PLANS_EACH = 3;
export const PLANS_ALL = 12;
/** The proposed time when the form opens is at least this far off. */
const LEAD_MIN = 10;
/** Later than the proposer's tomorrow, wherever they are, is no plan. */
const FARTHEST = 50 * 60 * MINUTE;
/** An hour after its end, for a computer whose clock is off. */
const KEEP_MS = 60 * MINUTE;
const NAME_MAX = 200;
const TAG = /^[a-z0-9]{1,24}$/;

/** What each person who is in writes. `start` is a time everywhere, in ms, so each reader sees it in their own zone. */
export interface InValue extends Terms { name: string; /** What they moved it from, the last few, newest last. */ was?: readonly Terms[] }
export interface Terms { start: number; minutes: number; words: string }
/** How many times somebody may still be in for that a plan was moved from. */
const WAS_FEW = 3;
export interface InEntry { id: string; by: string; at: number; value: InValue; pending?: true }

export interface PlanRow {
  /** The tag, the time, the length and the words together: a person who says something else is not in this plan. */
  key: string;
  tag: string;
  start: number;
  end: number;
  minutes: number;
  words: string;
  /** The person looking is in. */
  me: boolean;
  /** They were in before anybody else who still is. Of a plan that repeats: they plan it. */
  first: boolean;
  /** Their being in has not reached the workspace yet. */
  waiting: boolean;
  others: { id: string; name: string }[];
  names: string[];
  /** Somebody who was in this one moved it: where to, and what that plan is called here. */
  moved?: Terms & { by: string; name: string; key: string };
  /** This is one time of a plan that repeats (repeatPlans.ts). */
  series?: PlanSeries;
}

/** What the person looking said of a repeating plan: in every time, in this once, in every time but this one, or nothing. */
export type MyPart = "every" | "once" | "skipped" | "none";
export interface PlanSeries {
  /** Its entry. */
  id: string;
  /** Who planned it first. */
  of: string;
  /** The name of who plans it now. */
  planner: string;
  /** The day this time is named by, where it was planned. */
  date: string;
  /** Its days of the week as the person looking has them. */
  days: number[];
  my: MyPart;
  /** Nobody else is in it, this time or any other. */
  alone: boolean;
  /** The times before the next one that are left out for everyone. */
  skipped: { date: string; start: number }[];
  /** No more days can be left out now. */
  full: boolean;
  /** How many changes it has had. */
  turn: number;
  /** Everyone else who is in, this time or another. */
  people: { id: string; name: string }[];
  /** The person looking may have the plan: whoever plans it is not in it any more, or was given it by them. */
  take?: "out" | "back";
  /** What changed since they last said something of it. `may`: they can say that they have read it. `out`: they were in on a day that it no longer has. */
  news?: News & { may: boolean; out: boolean };
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
/** Never ends in half a character. */
const cut = (s: string, max: number) => s.slice(0, max).replace(/[\uD800-\uDBFF]$/, "");
// Control characters, and the ones that turn the text after them about.
const UNSAFE = /[\p{Cc}\u202A-\u202E\u2066-\u2069]/gu;
/** One line, as it is sent and as it is shown. */
export const cleanWords = (text: string, max = WORDS_MAX): string => cut(text.replace(UNSAFE, " ").replace(/\s+/g, " ").trim(), max).trimEnd();

/** For the room: why a value is not someone being in, or null. */
export function planProblem(id: string, value: unknown): string | null {
  if (!TAG.test(id.split(":", 1)[0] ?? "")) return "id";
  if (!isObj(value)) return "not a plan";
  const terms = termsProblem(value);
  if (terms) return terms;
  if (value.was !== undefined && !(Array.isArray(value.was) && value.was.length <= WAS_FEW && value.was.every((w) => isObj(w) && !termsProblem(w)))) return "was";
  return typeof value.name === "string" && value.name.length <= NAME_MAX ? null : "name";
}
function termsProblem(value: Record<string, unknown>): string | null {
  if (typeof value.start !== "number" || !Number.isSafeInteger(value.start) || value.start <= 0 || value.start % MINUTE !== 0) return "start";
  if (typeof value.minutes !== "number" || !Number.isInteger(value.minutes) || value.minutes < PLAN_SHORTEST || value.minutes > BLOCK_MAX) return "minutes";
  // Sent as they are shown, so that two people who are in the same plan say the same.
  return typeof value.words !== "string" || cleanWords(value.words) !== value.words ? "words" : null;
}

export const entryId = (tag: string, me: string): string => `${tag}:${me}`;
const termsOf = (p: Terms): Terms => ({ start: p.start, minutes: p.minutes, words: p.words });
export const planKey = (tag: string, p: Terms): string => JSON.stringify([tag, p.start, p.minutes, p.words]);
export const inValue = (p: Terms, name: string): InValue => ({ start: p.start, minutes: p.minutes, words: p.words, name: cut(name, NAME_MAX) });

/** This person's entry with other terms. What it was is kept while others may still be in for it, and not once it is that again. */
export function movedValue(mine: InValue, to: Terms, name: string, others: boolean): InValue {
  const key = planKey("", to), was = [...(mine.was ?? []), ...(others ? [termsOf(mine)] : [])];
  const kept = was.filter((w, i) => planKey("", w) !== key && was.findIndex((x) => planKey("", x) === planKey("", w)) === i).slice(-WAS_FEW);
  return { ...inValue(to, name), ...(kept.length ? { was: kept } : {}) };
}

const endOf = (v: Terms) => v.start + v.minutes * MINUTE;

/** Every plan for one time that is not over, soonest first. People are in the order they said they are in. */
export function planRows(entries: readonly InEntry[], me: string | undefined, now: number): PlanRow[] {
  const rows = new Map<string, PlanRow>(), movedAt = new Map<string, number>();
  const good = entries.filter((e) => e.id.slice(e.id.indexOf(":") + 1) === e.by && endOf(e.value) > now && e.value.start - now <= FARTHEST);
  for (const e of [...good].sort((a, b) => a.at - b.at || a.id.localeCompare(b.id))) {
    const { start, minutes, words, name } = e.value, tag = e.id.split(":", 1)[0] ?? "", key = planKey(tag, e.value);
    const row = rows.get(key) ?? { key, tag, start, end: endOf(e.value), minutes, words, me: false, first: e.by === me, waiting: false, others: [], names: [] };
    if (e.by === me) { row.me = true; row.waiting = e.pending === true; }
    else { row.others.push({ id: e.by, name: cleanName(name) }); row.names.push(cleanName(name)); }
    rows.set(key, row);
  }
  // The latest one to move it is the one that is told.
  for (const e of good) for (const w of e.by !== me && e.value.start > now ? e.value.was ?? [] : []) {
    const tag = e.id.split(":", 1)[0] ?? "", key = planKey(tag, e.value), row = rows.get(planKey(tag, w));
    if (row && row.key !== key && (row.moved === undefined || e.at >= (movedAt.get(row.key) ?? 0))) { row.moved = { ...termsOf(e.value), by: e.by, name: cleanName(e.value.name), key }; movedAt.set(row.key, e.at); }
  }
  return [...rows.values()].sort((a, b) => a.start - b.start || a.key.localeCompare(b.key));
}

export const comingRows = (rows: readonly PlanRow[], now: number): PlanRow[] => rows.filter((r) => r.start > now);

const minuteOf = (ms: number) => Math.floor(ms / MINUTE);
/** How long a block started now runs to end in the same minute as everyone's. */
export const minutesLeft = (row: Pick<PlanRow, "end">, now: number): number => minuteOf(row.end) - minuteOf(now);

/**
 * The plan whose time has come for someone who is in, while enough of it is left for a block. `began`: when the last block of
 * their own began. One that began since the plan did is the answer to it, however it ended, so they are not asked again.
 */
export function dueRow(rows: readonly PlanRow[], now: number, began: number | null): PlanRow | undefined {
  return rows.filter((r) => r.me && r.start <= now && minutesLeft(r, now) >= BLOCK_MIN && !(began !== null && began >= r.start)).at(-1);
}

/** In the first minute of it. */
export const justNow = (row: Pick<PlanRow, "start">, now: number): boolean => now - row.start < MINUTE;

const midnight = (now: number, days = 1) => { const d = new Date(now); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days).getTime(); };

/** When the lines next change by themselves; null when there are none. */
export function nextPlanChange(rows: readonly PlanRow[], now: number): number | null {
  const due = rows.flatMap((r) => [r.start, r.start + MINUTE, (minuteOf(r.end) - BLOCK_MIN + 1) * MINUTE, r.end, ...(r.series?.skipped.map((t) => t.start) ?? [])]).filter((t) => t > now);
  // "Tomorrow at 9:00" is "9:00" from midnight on.
  return due.length ? Math.min(...due, midnight(now)) : null;
}

/** Entries of this person's own that their Focus takes away: the plan is over. */
export const overOf = (entries: readonly InEntry[], me: string, now: number): string[] =>
  entries.filter((e) => e.by === me && !e.pending && now - endOf(e.value) >= KEEP_MS).map((e) => e.id);

/** Why no more can be proposed now: this person has proposed enough, or the place has. */
export function noMorePlans(coming: readonly PlanRow[]): "mine" | "all" | null {
  if (coming.filter((r) => r.first).length >= PLANS_EACH) return "mine";
  return coming.length >= PLANS_ALL ? "all" : null;
}

// ------------------------------------------------------------------ proposing one

export interface PlanDraft {
  /** `HH:MM`, as a time field gives it. */
  time: string;
  /** What the person chose. A time that has passed today is tomorrow's all the same (`draftTime`). */
  tomorrow: boolean;
  minutes: number;
  words: string;
}

const two = (n: number) => String(n).padStart(2, "0");

/** The next round half hour that is not just about to come, and the person's own length. */
export function newDraft(now: number, usual: number): PlanDraft {
  const d = new Date(now + LEAD_MIN * MINUTE), half = Math.ceil((d.getMinutes() + (d.getSeconds() || d.getMilliseconds() ? 1 : 0)) / 30) * 30;
  const at = new Date(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), half);
  return { time: `${two(at.getHours())}:${two(at.getMinutes())}`, tomorrow: at.getTime() >= midnight(now), minutes: Math.min(BLOCK_MAX, Math.max(PLAN_SHORTEST, usual)), words: "" };
}

/** When the draft would begin; null while the field holds no time. `passed`: that time is over for today. */
export function draftTime(draft: Pick<PlanDraft, "time" | "tomorrow">, now: number): { start: number; tomorrow: boolean; passed: boolean } | null {
  const m = /^(\d{2}):(\d{2})/.exec(draft.time), h = Number(m?.[1]), min = Number(m?.[2]);
  if (!m || h > 23 || min > 59) return null;
  const d = new Date(now), on = (day: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + day, h, min).getTime();
  const passed = on(0) <= now, tomorrow = draft.tomorrow || passed;
  return { start: on(tomorrow ? 1 : 0), tomorrow, passed };
}

/** The lengths to choose from: the person's own among a few round ones. */
export const planLengths = (own: readonly number[]): number[] =>
  [...new Set([15, 25, 45, 60, 90, ...own])].filter((n) => Number.isInteger(n) && n >= PLAN_SHORTEST && n <= BLOCK_MAX).sort((a, b) => a - b);

// ------------------------------------------------------------------ the words

/** "today", "tomorrow", the weekday for a day after that, and its date too once a week is over. */
export function dayInLine(start: number, now: number): string {
  if (start < midnight(now)) return "today";
  if (start < midnight(now, 2)) return "tomorrow";
  return new Date(start).toLocaleDateString([], { weekday: "long", ...(start < midnight(now, 7) ? {} : { month: "long", day: "numeric" }) });
}
/** "3:00 PM", "Tomorrow at 9:00 AM", or the day for one after that: someone else's tomorrow can be further off than one's own. */
export function whenWords(start: number, now: number, timeOf: (ms: number) => string): string {
  const day = dayInLine(start, now);
  return day === "today" ? timeOf(start) : `${day.replace(/^tomorrow$/, "Tomorrow")} at ${timeOf(start)}`;
}
/** What somebody did to a plan when they moved it, after their name: "moved it to 4:00 PM", "made it 60 min". */
export function movedWords(row: Terms, to: Terms, now: number, timeOf: (ms: number) => string): string {
  if (to.start !== row.start) return `moved it to ${whenInLine(to.start, now, timeOf)}${to.minutes !== row.minutes ? `, for ${to.minutes} min` : ""}`;
  return to.minutes !== row.minutes ? `made it ${to.minutes} min` : "changed what it is for";
}
/** The same inside a sentence. */
export const whenInLine = (start: number, now: number, timeOf: (ms: number) => string): string => whenWords(start, now, timeOf).replace(/^Tomorrow/, "tomorrow");
