// The limits and the fixed words of a board.
import type { CheckState, StepState, ThoughtKind } from "./types";

/** Most characters of a text, and most of each kind of card. `why` and below are one card's extras. */
export const MAX = {
  boardTitle: 60, goal: 110, title: 40, note: 110, value: 32, parts: 14, links: 24, checks: 5, steps: 8, thinking: 6,
  why: 80, when: 24, facts: 5, fact: 18, factValue: 16, answer: 110, source: 40, tag: 16, by: 30, group: 24, link: 24,
} as const;
export const STEP_WORDS: Readonly<Record<StepState, string>> = { todo: "Not started", doing: "In progress", done: "Done", wait: "Needs your OK", hold: "Holding" };
export const CHECK_WORDS: Readonly<Record<CheckState, string>> = { todo: "Not run yet", run: "Running", pass: "Passed", fail: "Did not pass", hold: "Would not pass" };
export const THOUGHTS: readonly ThoughtKind[] = ["thought", "idea", "noticed", "question"];
/** What a link may say in a change: `remove` takes it away and is never stored. */
export const LINK_WORDS = ["flow", "new", "side", "stop", "suggest", "remove"] as const;
