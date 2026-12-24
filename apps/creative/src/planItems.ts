// An event on the Schedule that a session or one of its cards led to (plans.ts): what the session's room keeps of it, for teammates
// whose own Schedule does not know where it was made from. Only an event others can see is ever kept here. Kept apart from plans.ts
// so the model can check these items without importing the rest, as cardTaskItems.ts is.
import type { Person } from "./model";

/** One such event, at `planId`, so two devices that hear of it at once keep it once. `card`: the card it was made from; without one
 *  it is the session's follow-up. The title and times are what the Schedule of the person who wrote it said last. */
export interface PlanItem { t: "planned"; event: string; card?: string; title: string; start: number; end: number; by: Person; at: number }

export const PLAN_PREFIX = "planned:";
export const planId = (event: string): string => `${PLAN_PREFIX}${event}`;
/** The longest title the Schedule takes. */
export const PLAN_TITLE_MAX = 120;
/** The longest id a room takes, less the prefix. */
export const PLAN_EVENT_MAX = 256 - PLAN_PREFIX.length;

const KEYS: readonly string[] = ["t", "event", "card", "title", "start", "end", "by", "at"];
const isText = (x: unknown, max: number): boolean => typeof x === "string" && x.trim() !== "" && x.length <= max;
const isTime = (x: unknown): x is number => typeof x === "number" && Number.isSafeInteger(x) && x >= 0;

/** Why a value cannot be stored as such an event; null when it can. (`by` and `at` are checked by the model.) Strict: nothing else rides along. */
export function plannedProblem(x: Record<string, unknown>): string | null {
  if (!Object.keys(x).every((k) => KEYS.includes(k)) || !isText(x.title, PLAN_TITLE_MAX)) return "The planned event cannot be read.";
  if (!isText(x.event, PLAN_EVENT_MAX)) return "The planned event does not say which one it is.";
  if (x.card !== undefined && !isText(x.card, 256)) return "The planned event does not say which card it is from.";
  return isTime(x.start) && isTime(x.end) && x.end > x.start ? null : "The planned event does not say when it is.";
}
