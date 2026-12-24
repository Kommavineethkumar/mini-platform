// A failed page check as a task: what it says, what is remembered of it, and what is said on it when the check passes again. Pure.
import { clip } from "../../markup/out";
import type { StepResult } from "./replay";
import { clean, cleanValue } from "./redact";
import { reportText, stepLines, type LastRun } from "./store";

export const TASK_PREFIX = "browser.pageChecks.task.";
export const BOARD_APP = "dev.mini.teamboard", BOARD_COMMENT = "teamboard.task.comment.v1";
/** What a board takes: a title, and notes (apps/teamboard/src/steps.ts NOTES_MAX). */
export const TITLE_MAX = 200, NOTES_MAX = 10_000;
/** The person's own words. With them, the report's head, the failing step and the page's errors always fit under `NOTES_MAX`. */
export const WORDS_MAX = 2000;

/** The task a failure became. Without `id` it went to another app, and only its title is known. `failedAt`: where it failed, as the run said it. */
export interface CheckTask { id?: string; title: string; at: number; failedAt: string }

const boardId = (v: unknown): string | undefined => (typeof v === "string" && /^tsk_[a-z0-9]{1,100}$/i.test(v) ? v : undefined);
export const placeOf = (r: { said: string }): string => clean(r.said, 300);
/** A remembered task, read from storage. */
export function parseTask(raw: unknown): CheckTask | null {
  if (!raw || typeof raw !== "object") return null;
  const t = raw as Record<string, unknown>, title = clean(t.title, TITLE_MAX), id = boardId(t.id);
  return title ? { ...(id ? { id } : {}), title, at: typeof t.at === "number" && Number.isFinite(t.at) && t.at >= 0 ? t.at : 0, failedAt: clean(t.failedAt, 300) } : null;
}
/** The task's id from the answer to `create.task`, when Board is the app that took it. */
export function boardTaskId(r: { handler?: unknown; output?: unknown }): string | undefined {
  if (typeof r.handler !== "string" || !r.handler.startsWith(`${BOARD_APP}/`)) return undefined;
  const task = (r.output as { task?: { id?: unknown } | null } | null | undefined)?.task;
  return boardId(task?.id);
}

/** A cut never leaves half of an emoji. */
const cut = (s: string, n: number) => clip(s, n).replace(/[\uD800-\uDBFF](?=…$)/, "");
/** "“Sign up” fails at step 4: could not find “Join now”" */
export function taskTitle(name: string, said: string): string {
  const at = /^Failed at step (\d+)(: .+)?$/.exec(clean(said, 300));
  return cut(`“${name}” fails${at ? ` at step ${at[1]}${at[2] ?? ""}` : ""}`, TITLE_MAX);
}
/** The title as it was typed, on one line, or "" when there is none. */
export const typedTitle = (v: string): string => clean(v, TITLE_MAX);

const leftOut = (steps: readonly StepResult[]): string => {
  const n = steps.length, one = n === 1, all = (state: StepResult["state"]) => steps.every((s) => s.state === state);
  return `… ${n} ${one ? "step" : "steps"}${all("passed") ? " that passed" : all("skipped") ? (one ? " that was not run" : " that were not run") : ""} ${one ? "is" : "are"} left out`;
};
/** The numbered steps in `most` characters: the failing one always, then the first ones and the ones right before it, then what came after. */
export function fitSteps(steps: readonly StepResult[], most: number): string[] {
  const lines = stepLines(steps), size = (i: number) => (lines[i]?.length ?? 0) + 1;
  if (lines.reduce((n, _, i) => n + size(i), 0) <= most) return lines;
  const found = steps.findIndex((s) => s.state === "failed"), at = found < 0 ? steps.length - 1 : found;
  // Room for two lines that say what is not there.
  let room = most - size(at) - 100, head = 0, tail = at, after = at + 1;
  const take = (i: number) => { if (size(i) > room) return false; room -= size(i); return true; };
  while (head < tail && take(head)) { head++; if (head < tail && take(tail - 1)) tail--; else break; }
  if (head === tail) while (after < lines.length && take(after)) after++;
  return [...lines.slice(0, head), ...(head < tail ? [leftOut(steps.slice(head, tail))] : []), ...lines.slice(tail, after), ...(after < lines.length ? [leftOut(steps.slice(after))] : [])];
}

/** A line of the report that a board would show as a step to tick ("- [ ] …") loses the box. */
const noBoxes = (text: string): string => text.replace(/^([ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+)\[([ xX])\]/gm, "$1($2)");
/**
 * What goes with the title: the person's words as they typed them, then the report. `picture` is where the picture is in Files, or
 * null when none goes.
 */
export function taskNotes(name: string, r: LastRun, when: string, words: string, picture: string | null): { words: string; report: string; notes: string } {
  const own = cleanValue(words, WORDS_MAX).trim(), other = { picture: picture ? `Picture: ${picture} in Files` : "" };
  const bare = reportText(name, r, when, { ...other, steps: [] }).length;
  const report = noBoxes(reportText(name, r, when, { ...other, steps: fitSteps(r.steps, NOTES_MAX - bare - (own ? own.length + 2 : 0)) })).trimEnd();
  return { words: own, report, notes: [own, report].filter(Boolean).join("\n\n").slice(0, NOTES_MAX) };
}

/** What is said on the task, on the person's press. */
export const passesAgain = (name: string, when: string): string => `The page check “${name}” passes again. It ran on ${when}.`;
