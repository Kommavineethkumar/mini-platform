// The person's time: what a question costs them, whether it still fits, and what became of what they gave. Mini holds the
// Agent to it, not the model. The seconds are judgement calls (docs/design/agent-harnesses.md), said to the person as "about".
// Pure.
import type { AskQuestion } from "../types";
import type { Fill, WorkSpec, WorkState } from "./types";

/** Choices the panel offers, in minutes; null is "as long as it takes". */
export const TIMES: readonly (number | null)[] = [0, 2, 5, 15, null];
const WORDS_A_SECOND = 200 / 60, CHOICE_READ = 1.5, PICK = 4, TYPE = 25;
/** One more question may go this far over: nobody counts seconds, and a last short one is worth it. */
const GRACE = 1.2;

const words = (s: string): number => s.split(/\s+/).filter(Boolean).length;
const partCost = (prompt: string, choices: number): number => words(prompt) / WORDS_A_SECOND + choices * CHOICE_READ + (choices ? PICK : TYPE);

/** About how many seconds a question takes to read and answer. */
export function questionCost(q: Pick<AskQuestion, "prompt" | "choices" | "questions">): number {
  if (q.questions?.length) return Math.round(words(q.prompt) / WORDS_A_SECOND + q.questions.reduce((n, p) => n + partCost(p.prompt, p.choices?.length ?? 0), 0));
  return Math.round(partCost(q.prompt, q.choices?.length ?? 0));
}

/** Seconds left of what they gave; undefined when they set no limit. */
export function secondsLeft(w: Pick<WorkState, "minutes" | "spentMs">): number | undefined {
  return typeof w.minutes === "number" ? Math.max(0, w.minutes * 60 - w.spentMs / 1000) : undefined;
}

export type Fits = "yes" | "none" | "over";
/** Whether a question fits. `none`: they said that they have no time for this at all. */
export function fits(w: Pick<WorkState, "minutes" | "spentMs">, seconds: number): Fits {
  if (typeof w.minutes !== "number") return "yes";
  if (w.minutes === 0) return "none";
  return w.spentMs / 1000 + seconds <= w.minutes * 60 * GRACE ? "yes" : "over";
}

/** What an answer took: the wait, but no more than twice what was expected, since Mini cannot see what else they did meanwhile. */
export const spentOn = (waitedMs: number, seconds: number): number => Math.max(1000, Math.min(waitedMs, seconds * 2000));

export const aboutMinutes = (seconds: number): string => {
  const m = seconds / 60;
  return m < 0.75 ? "under a minute" : m < 1.5 ? "about a minute" : `about ${Math.round(m)} minutes`;
};

/** The empty parts worth asking about, the most valuable first, and only as many as fit in the time that is left. */
export function openQuestions(spec: Pick<WorkSpec, "fill">, w: Pick<WorkState, "fill" | "minutes" | "spentMs">): Fill[] {
  const open = spec.fill.filter((f) => f.ask && !w.fill[f.id]?.trim()).sort((a, b) => b.ask!.worth - a.ask!.worth);
  if (typeof w.minutes !== "number") return open.filter((f) => f.ask!.worth >= 2).slice(0, 4);
  let left = secondsLeft(w)!;
  return open.filter((f) => {
    const c = partCost(f.ask!.text, f.ask!.choices?.length ?? 0);
    if (c > left) return false;
    left -= c;
    return true;
  }).slice(0, 4);
}

/** The line about time in the panel. */
export function timeWords(w: Pick<WorkState, "minutes" | "spentMs" | "asked">): string {
  const used = w.spentMs / 60_000, about = used < 0.75 ? (w.asked ? "under 1" : "0") : String(Math.round(used));
  if (w.minutes === 0) return "No questions. It decides and tells you what it assumed.";
  if (typeof w.minutes === "number") return w.asked ? `About ${about} of ${w.minutes} min used` : `${w.minutes} min for questions`;
  if (w.minutes === null) return w.asked ? `As long as it takes, about ${about} min so far` : "As long as it takes";
  return w.asked ? `About ${about} min so far` : "Not said";
}
