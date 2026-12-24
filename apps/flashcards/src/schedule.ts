// When a card comes back: a small spaced repetition scheme of the SM-2 family. Pure, and the one place that decides it.
//
// A card is in one of three states:
//   new      never answered.
//   learn    being learned, or learned again after it was forgotten. It comes back within minutes, on two short steps: 1 minute
//            and 10 minutes. `due` is a time in milliseconds.
//   review   known. It comes back after a number of whole days (`ivl`). `due` is a calendar day (days.ts).
//
// What each answer does:
//              new, or on the 1 minute step   on the 10 minute step      in review, `ivl` days after the last time
//   Again      1 minute step                  1 minute step              forgotten: 10 minute step, then a fifth of `ivl` (1 to 7 days)
//   Hard       the same step, in 6 minutes    the same step, 10 minutes  ivl × 1.2
//   Good       10 minute step                 1 day                      ivl × ease
//   Easy       4 days                         4 days                     ivl × ease × 1.3
//
// `ease` starts at 2.5 and is the card's own: Again takes .2 off, Hard .15, Easy adds .15, and it stays within 1.3 and 3.
// A card answered late and still known has shown that it lasts longer than `ivl`: Good counts half of the days it waited, Easy
// all of them. So after a month away a known card moves on, one that was forgotten starts again, and none is due twice.
// Good is always later than Hard, and Easy later than Good; Hard is never sooner than `ivl`. Nothing waits longer than MAX_DAYS.
// Intervals of 3 days and more are moved a little (up to 5 %, at least up to a day) so that cards learned together do not all
// return together. The move comes from the card's id and its count of answers, so the button can say the day before it is pressed.
import { inDays, inMinutes } from "./days";

export type Answer = "again" | "hard" | "good" | "easy";
export const ANSWERS: readonly Answer[] = ["again", "hard", "good", "easy"];
export const ANSWER_WORDS: Record<Answer, string> = { again: "Again", hard: "Hard", good: "Good", easy: "Easy" };

export interface Plan {
  k: "new" | "learn" | "review";
  /** `learn`: which short step it is on. 0: 1 minute. 1: 10 minutes. */
  step: 0 | 1;
  /** `learn`: milliseconds. `review`: a calendar day. `new`: 0. */
  due: number;
  /** Days between the last two times in review. While a forgotten card is learned again: the days it goes back to. */
  ivl: number;
  ease: number;
  /** Answers so far. */
  reps: number;
  /** Times it was forgotten in review. */
  lapses: number;
}

export interface At { ms: number; day: number }

export const MINUTE = 60_000;
export const STEP_MIN = [1, 10] as const;
export const HARD_FIRST_MIN = 6;
export const EASY_FIRST_DAYS = 4;
export const EASE_START = 2.5;
export const EASE_MIN = 1.3;
export const EASE_MAX = 3;
/** Five years. */
export const MAX_DAYS = 1825;
const LAPSE_KEEP = 0.2;
const LAPSE_MAX_DAYS = 7;

export const NEW_PLAN: Readonly<Plan> = Object.freeze({ k: "new", step: 0, due: 0, ivl: 0, ease: EASE_START, reps: 0, lapses: 0 });

const clamp = (n: number, low: number, high: number) => Math.min(high, Math.max(low, n));
const ease = (n: number) => Math.round(clamp(n, EASE_MIN, EASE_MAX) * 100) / 100;

/** A steady number from -1 to 1 for this text (FNV-1a, with a last stir so that ids that differ by one character differ widely). */
export function wobble(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return ((h ^ (h >>> 15)) >>> 0) / 0x7fffffff - 1;
}

/** The same `lean` for every answer of one card, so spreading never changes which of two answers comes first. */
const spread = (days: number, lean: number) => Math.round(days < 3 ? days : days + lean * Math.max(1, days * 0.05));

const learn = (p: Plan, step: 0 | 1, minutes: number, at: At): Plan => ({ ...p, k: "learn", step, due: at.ms + minutes * MINUTE });
const review = (p: Plan, days: number, at: At): Plan => {
  const ivl = clamp(days, 1, MAX_DAYS);
  return { ...p, k: "review", step: 0, ivl, due: at.day + ivl };
};

/** The card after an answer. `id` is the card's own, for the spread. */
export function answered(plan: Plan, answer: Answer, id: string, at: At): Plan {
  const p: Plan = { ...plan, reps: plan.reps + 1 };
  const lean = wobble(`${id}:${plan.reps}`);
  if (p.k !== "review") {
    const step = p.k === "new" ? 0 : p.step;
    if (answer === "again") return learn(p, 0, STEP_MIN[0], at);
    if (answer === "hard") return learn(p, step, step === 0 ? HARD_FIRST_MIN : STEP_MIN[1], at);
    if (answer === "good" && step === 0) return learn(p, 1, STEP_MIN[1], at);
    const good = Math.max(1, p.ivl);
    return review(p, answer === "good" ? good : Math.max(good + 1, spread(Math.max(EASY_FIRST_DAYS, p.ivl + 1), lean)), at);
  }
  if (answer === "again") {
    const back = clamp(Math.round(p.ivl * LAPSE_KEEP), 1, LAPSE_MAX_DAYS);
    return learn({ ...p, ivl: back, ease: ease(p.ease - 0.2), lapses: p.lapses + 1 }, 1, STEP_MIN[1], at);
  }
  const late = Math.max(0, at.day - p.due);
  const hard = Math.max(p.ivl, spread(p.ivl * 1.2, lean));
  if (answer === "hard") return review({ ...p, ease: ease(p.ease - 0.15) }, hard, at);
  const good = Math.max(hard + 1, spread((p.ivl + late / 2) * p.ease, lean));
  if (answer === "good") return review(p, good, at);
  return review({ ...p, ease: ease(p.ease + 0.15) }, Math.max(good + 1, spread((p.ivl + late) * p.ease * 1.3, lean)), at);
}

/** A learning card waits a few minutes at most: one that seems to wait longer was put there before the clock was set back. */
const LONGEST_STEP_MS = 15 * MINUTE;
export const learnReady = (due: number, ms: number): boolean => due <= ms || due > ms + LONGEST_STEP_MS;

/** Whether it is this card's turn. A new card always could be; how many are shown in a day is the deck's business (decks.ts). */
export function isReady(p: Plan, at: At): boolean {
  if (p.k === "review") return p.due <= at.day;
  return p.k === "new" || learnReady(p.due, at.ms);
}

/** When it comes back, in words: "new", "now", "in 6 min", "tomorrow", "in 12 days". */
export function comesBack(p: Plan, at: At): string {
  if (p.k === "new") return "new";
  if (isReady(p, at)) return "now";
  return p.k === "learn" ? inMinutes((p.due - at.ms) / MINUTE) : inDays(p.due - at.day);
}

const count = (v: unknown, max = Number.MAX_SAFE_INTEGER): number => (typeof v === "number" && Number.isFinite(v) ? clamp(Math.round(v), 0, max) : 0);

/** A stored or handed-in plan, made safe: anything that is not one is a new card's. */
export function cleanPlan(v: unknown): Plan {
  if (!v || typeof v !== "object" || Array.isArray(v)) return { ...NEW_PLAN };
  const o = v as Record<string, unknown>;
  if (o.k !== "learn" && o.k !== "review") return { ...NEW_PLAN };
  return {
    k: o.k, step: o.step === 1 ? 1 : 0, due: count(o.due), ivl: o.k === "review" ? Math.max(1, count(o.ivl, MAX_DAYS)) : count(o.ivl, MAX_DAYS),
    ease: typeof o.ease === "number" && Number.isFinite(o.ease) ? ease(o.ease) : EASE_START, reps: count(o.reps), lapses: count(o.lapses),
  };
}

export const samePlan = (a: Plan, b: Plan): boolean =>
  a.k === b.k && a.step === b.step && a.due === b.due && a.ivl === b.ivl && a.ease === b.ease && a.reps === b.reps && a.lapses === b.lapses;
