// The show's entry (Present a board, Labs; present.ts): kept apart so model.ts can check it without importing the stage.
import type { Entry, Item, Person } from "./model";

/** The one place in a session that holds its show. */
export const SHOW_ID = "show";
/** The most stops one show can have: a path longer than this is a tour, not a show. */
export const MAX_STOPS = 40;

export const STOP_KINDS = ["card", "stack", "lane"] as const;
export type StopKind = (typeof STOP_KINDS)[number];
/** One stop on the path: a card, the stack whose top card is `id`, or the lane `id`. */
export interface Stop { k: StopKind; id: string }

/**
 * A session's show: its path, the stop that is on (`step`, from 0), whether it is playing, when it started, and who wrote
 * it last. Moving on writes it again whole; ending it keeps the path, so the host can present it again.
 */
export interface Show { t: "show"; stops: Stop[]; step: number; on: boolean; starts: number; by: Person; at: number }

const ID_MAX = 256;
const isTime = (x: unknown): x is number => typeof x === "number" && Number.isSafeInteger(x) && x >= 0;
const isId = (x: unknown): x is string => typeof x === "string" && x.trim() !== "" && x.length <= ID_MAX;
const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

function isStop(x: unknown): x is Stop {
  return isRecord(x) && Object.keys(x).length === 2 && (STOP_KINDS as readonly unknown[]).includes(x.k) && isId(x.id);
}

/** Why a value cannot be stored as the show; null when it can. Only its own keys: nothing else rides along. */
export function showProblem(x: Record<string, unknown>): string | null {
  const keys = ["t", "stops", "step", "on", "starts", "by", "at"];
  if (Object.keys(x).some((k) => !keys.includes(k))) return "The show cannot be read.";
  if (!Array.isArray(x.stops) || x.stops.length === 0 || x.stops.length > MAX_STOPS || !x.stops.every(isStop)) return `A show has between 1 and ${MAX_STOPS} stops.`;
  if (!Number.isSafeInteger(x.step) || (x.step as number) < 0 || (x.step as number) >= x.stops.length) return "The show does not say which stop is on.";
  if (typeof x.on !== "boolean" || !isTime(x.starts)) return "The show does not say whether it is on.";
  return null;
}


export const startShow = (stops: readonly Stop[], by: Person, now: number): Show =>
  ({ t: "show", stops: stops.slice(0, MAX_STOPS).map((s) => ({ k: s.k, id: s.id })), step: 0, on: true, starts: now, by, at: now });

/** The same show on stop `step` (kept on the path). */
export const moveTo = (s: Show, step: number, by: Person, now: number): Show =>
  ({ ...s, step: Math.max(0, Math.min(s.stops.length - 1, Math.trunc(step))), by, at: now });

/** The same show, over: the path is kept for next time. */
export const endShow = (s: Show, by: Person, now: number): Show => ({ ...s, on: false, by, at: now });

/** The session's show, read from its room: null when there is none or it cannot be read. */
export function showOf(entries: Iterable<Entry<Item>>): Show | null {
  for (const e of entries) if (e.id === SHOW_ID && e.value.t === "show") return e.value;
  return null;
}
