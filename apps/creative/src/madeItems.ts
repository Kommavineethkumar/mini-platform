// An app made in Builder from a session or one of its cards (appsMade.ts): what the session's room keeps of it, for teammates whose own
// Builder does not have it. Kept apart from appsMade.ts so the model can check these items without importing the rest, as planItems.ts is.
import { CARD_ID } from "./landing";
import type { Person } from "./model";

/** One such app, at `madeId`. `project`: which one it is in the Builder of `by`, who made it. `app`: its id in Mini, once it is
 *  published. `card`: the card it was made from; without one it is the whole session's. `name`: what it was called last. */
export interface MadeItem { t: "made"; project: string; app?: string; card?: string; name: string; by: Person; at: number }

export const MADE_PREFIX = "made:";
export const madeId = (project: string): string => `${MADE_PREFIX}${project}`;
export const MADE_NAME_MAX = 120;

/** A project as Builder opens one (`projectParam` in its handoff.ts), and an app's id in Mini. */
export const PROJECT_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/;
export const MINI_APP_ID = /^[a-z0-9][a-z0-9.-]{2,99}$/;

const KEYS: readonly string[] = ["t", "project", "app", "card", "name", "by", "at"];
const is = (x: unknown, form: RegExp): boolean => typeof x === "string" && form.test(x);

/** Why a value cannot be stored as such an app; null when it can. (`by` and `at` are checked by the model.) Strict: nothing else rides along. */
export function madeProblem(x: Record<string, unknown>): string | null {
  if (!Object.keys(x).every((k) => KEYS.includes(k)) || typeof x.name !== "string" || !x.name.trim() || x.name.length > MADE_NAME_MAX) return "The app that was made cannot be read.";
  if (!is(x.project, PROJECT_ID) || (x.app !== undefined && !is(x.app, MINI_APP_ID))) return "The app that was made does not say which one it is.";
  return x.card === undefined || is(x.card, CARD_ID) ? null : "The app that was made does not say which card it is from.";
}
