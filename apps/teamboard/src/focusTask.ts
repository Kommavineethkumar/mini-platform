// "Focus on this" on a task: a focus block for it, set up from the task itself. Pure: what Focus is opened with, what Board
// asks it, and the words. FocusOnTask.tsx draws it.
//
// Focus is opened with the task and only gets ready; nothing starts until the person presses there. Board asks it for one thing,
// the time focused on this task (`focus.task.time.v1`, answered to Board and the person): a total, never the blocks.
import { homeDates } from "@mini/types/region";
import { dayString, daysUntil } from "./core";

export const FOCUS_APP = "dev.mini.focus";
/** Also how Board knows that this Focus takes a task: an older one has neither. */
export const FOCUS_TIME = "focus.task.time.v1";

const rec = (x: unknown): Record<string, unknown> => (typeof x === "object" && x !== null && !Array.isArray(x) ? x as Record<string, unknown> : {});

/** Whether Focus is here, from the host's list of actions. */
export function focusHere(listing: unknown): boolean {
  const { actions } = rec(listing);
  return Array.isArray(actions) && actions.some((a) => rec(a).id === FOCUS_TIME);
}

export interface FocusPlace { account?: string | undefined; org?: string | undefined; workspace: string; project?: string | undefined }

/** Focus, with this task ready and nothing started. `at` keeps a restored window from asking again. */
export const focusOpen = (task: { id: string; title: string }, place: FocusPlace, now: number) => ({
  app: FOCUS_APP, view: "main",
  params: {
    task: {
      id: task.id, title: task.title.replace(/\s+/g, " ").trim(),
      place: { ...(place.account ? { account: place.account } : {}), ...(place.org ? { org: place.org } : {}), workspace: place.workspace, ...(place.project ? { project: place.project } : {}) },
    },
    at: now,
  },
});

/** Time focused on one task. `since`: Focus keeps a limited number of blocks, and earlier ones are no longer counted. */
export interface Focused { minutes: number; last: number; since?: number }

export function readFocused(out: unknown, now: number): Focused | null {
  const { minutes, last, since } = rec(out);
  const when = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x) && x > 0 && x <= now + 60_000;
  if (typeof minutes !== "number" || !Number.isInteger(minutes) || minutes < 1 || !when(last)) return null;
  return { minutes, last, ...(when(since) ? { since } : {}) };
}

/** "45 min" under an hour, else "1 h 40 min". */
function lengthWords(minutes: number): string {
  const h = Math.floor(minutes / 60), m = minutes % 60;
  return [h ? `${h} h` : "", m ? `${m} min` : ""].filter(Boolean).join(" ");
}
const dateWords = (at: number, now: number): string =>
  new Date(at).toLocaleDateString(homeDates() ?? "en-US", { month: "short", day: "numeric", ...(new Date(at).getFullYear() === new Date(now).getFullYear() ? {} : { year: "numeric" }) });

/** "1 h 40 min focused, last on Tuesday". */
export function focusedWords(f: Focused, now: number): string {
  const ago = -(daysUntil(dayString(new Date(f.last)), dayString(new Date(now))) ?? 0);
  const day = ago <= 0 ? "today" : ago === 1 ? "yesterday" : `on ${ago < 7 ? new Date(f.last).toLocaleDateString(homeDates() ?? "en-US", { weekday: "long" }) : dateWords(f.last, now)}`;
  return `${lengthWords(f.minutes)} focused${f.since === undefined ? "" : ` since ${dateWords(f.since, now)}`}, last ${day}`;
}
