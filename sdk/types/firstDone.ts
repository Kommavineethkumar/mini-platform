// "What this can lead to": an app says that the person just finished their first real thing there (a trip with dates, a third bill),
// and Mini may offer the one step that follows from it, in another app. Shared by `@mini/sdk/firstDone` and the shell, which checks
// every message with `parseFirstDone` and decides alone whether anything shows (ui/shell/src/frame/nextSteps.ts).

import * as MINI from "./appIds.ts";

/** App → shell message type. */
export const FIRST_DONE = "first.done";

/** What can be finished, and the one app that may say so. */
export const FIRST_THINGS = {
  "trip.dates": MINI.trips,
  "bills.few": MINI.bills,
  "project.made": MINI.teamboard,
  "todos.typed": MINI.notes,
  "dinners.planned": MINI.cookbook,
  "habit.made": MINI.habits,
} as const;
export type FirstThing = keyof typeof FIRST_THINGS;

export interface FirstDone {
  what: FirstThing;
  /** The app's own id for the thing, when the next step needs to open it. */
  id?: string;
  /** Its name, when the next step writes it down elsewhere (an hour for a project). Held in memory until then, never kept. */
  name?: string;
  /** The day it is about, 2027-05-03: the next step opens there. */
  day?: string;
}
/** `gone`: it is not so any more (it was undone or deleted), so nothing is offered for it. */
export type FirstDoneMessage = FirstDone & { gone?: true };

const ID = /^[A-Za-z0-9_\-:.]{1,120}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
export const FIRST_NAME_MAX = 60;

/** The message, or null when it is not one. Fields that are not what they say are left out. */
export function parseFirstDone(raw: unknown): FirstDoneMessage | null {
  if (!raw || typeof raw !== "object") return null;
  const m = raw as Record<string, unknown>;
  if (typeof m.what !== "string" || !Object.hasOwn(FIRST_THINGS, m.what)) return null;
  const name = typeof m.name === "string" ? [...m.name.replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]+/gu, " ").trim()].slice(0, FIRST_NAME_MAX).join("") : "";
  return {
    what: m.what as FirstThing,
    ...(typeof m.id === "string" && ID.test(m.id) ? { id: m.id } : {}),
    ...(name ? { name } : {}),
    ...(typeof m.day === "string" && DAY.test(m.day) ? { day: m.day } : {}),
    ...(m.gone === true ? { gone: true as const } : {}),
  };
}
