// Ask for a look (askLook.ts): what one ask is in a session's room, and where it is kept. Kept apart from looks.ts so the model can
// check these items without importing the rest, as answerItems.ts is.
import type { Person } from "./model";

/**
 * One person asked to look at a card, or at the whole session when `card` is absent, by `by`. `note`: what to look at. Each is an
 * entry of its own at `lookId`, one for each card and person, so two people answering at once never write over each other.
 * `answer`: what the one who was asked said; without `change` it looks good to them.
 */
export interface AskLook { t: "asklook"; card?: string; to: Person; note?: string; by: Person; at: number; answer?: LookAnswer }
export interface LookAnswer { at: number; change?: string }

export const ASK_LOOK_PREFIX = "asklook:";
export const lookId = (card: string | null, person: string): string => `${ASK_LOOK_PREFIX}${card ?? ""}:${person}`;
/** The longest line of what to look at, and the longest answer (as long as a card). */
export const LOOK_NOTE_MAX = 200;
export const LOOK_CHANGE_MAX = 500;

const KEYS: readonly string[] = ["t", "card", "to", "note", "by", "at", "answer"];
const BAD = "This ask cannot be read.";
const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const isText = (x: unknown, max: number): boolean => typeof x === "string" && x.trim() !== "" && x.length <= max;
const only = (x: Record<string, unknown>, keys: readonly string[]): boolean => Object.keys(x).every((k) => keys.includes(k));

/** Why a value cannot be stored as an ask; null when it can. (`by` and `at` are checked by the model.) Strict: nothing else rides along. */
export function askLookProblem(x: Record<string, unknown>): string | null {
  if (!only(x, KEYS)) return BAD;
  if (x.card !== undefined && !isText(x.card, 256)) return "The ask does not say which card it is about.";
  if (!isRecord(x.to) || !only(x.to, ["id", "name"]) || !isText(x.to.id, 256) || !isText(x.to.name, 120)) return "The ask does not say who is asked.";
  if (x.note !== undefined && !isText(x.note, LOOK_NOTE_MAX)) return `Keep what to look at under ${LOOK_NOTE_MAX} characters.`;
  if (x.answer === undefined) return null;
  const a = x.answer;
  if (!isRecord(a) || !only(a, ["at", "change"]) || !Number.isSafeInteger(a.at) || (a.at as number) < 0) return BAD;
  return a.change === undefined || isText(a.change, LOOK_CHANGE_MAX) ? null : `Keep an answer under ${LOOK_CHANGE_MAX} characters.`;
}

/** Whether an ask stands under its own id: one place for each card and person asked. */
export const lookInPlace = (id: string, x: { card?: unknown; to?: unknown }): boolean =>
  id === lookId(typeof x.card === "string" ? x.card : null, String((x.to as Person | undefined)?.id));
