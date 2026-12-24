// "Start focus" on a time set aside for a Board task (`about` in model.ts): whether it is offered now, and what Focus is
// opened with. Pure; StartFocus.tsx draws it. Focus only gets ready: nothing starts until the person presses there.
import { MINUTE, type EventAbout, type Span } from "./model";

export const FOCUS_APP = "dev.mini.focus";
/** An action only a Focus that also takes a task with the minutes left has, so an older one is not opened for nothing. */
const FOCUS_KNOWS = "focus.task.time.v1";
const BOARD_APP = "dev.mini.teamboard";
/** Offered from this long before the time starts. */
const EARLY = 15 * MINUTE;
/** The lengths a focus block may have. */
const MIN_MINUTES = 10, MAX_MINUTES = 180;

const rec = (x: unknown): Record<string, unknown> | null => (typeof x === "object" && x !== null && !Array.isArray(x) ? (x as Record<string, unknown>) : null);

/** Whether Focus is here and takes a task, from the host's list of actions. */
export function focusHere(listing: unknown): boolean {
  const list = rec(listing)?.actions;
  return Array.isArray(list) && list.some((a) => rec(a)?.id === FOCUS_KNOWS);
}

/** The whole minutes a block has from now to the end of the planned time (three hours at the most), or null when it is not offered. */
export function focusMinutes(about: EventAbout | undefined, planned: Span | null, now: number): number | null {
  if (about?.app !== BOARD_APP || !planned || planned.start - now > EARLY) return null;
  const n = Math.ceil((planned.end - now) / MINUTE);
  return n >= MIN_MINUTES ? Math.min(n, MAX_MINUTES) : null;
}

export interface Place { account?: string | undefined; org?: string | undefined; workspace: string; project?: string | undefined }

/** Focus with the task and the minutes left, exactly. `at` keeps a restored window from asking again. */
export const focusOpen = (about: EventAbout, minutes: number, place: Place, now: number) => ({
  app: FOCUS_APP, view: "main",
  params: {
    task: {
      id: about.task, title: about.title,
      place: { ...(place.account ? { account: place.account } : {}), ...(place.org ? { org: place.org } : {}), workspace: place.workspace, ...(place.project ? { project: place.project } : {}) },
    },
    minutes, at: now,
  },
});
