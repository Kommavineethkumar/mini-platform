// "How things are with you", as every reader reads it (docs/design/collaboration-framework.md, "Status"): what an entry in the core
// room `status` may say, whose it is and until when it counts. The shell shows and sets it (ui/shell/src/state/teamStatusLogic.ts
// has its words), Platform tools does for an agent.
//
// A status is what a person says of themselves, so an entry counts only when the Portal's stamp of who wrote it (`by`) is the person
// its id names. Nothing in the value says whose it is. Text and dates came from a teammate's computer and are checked here.
import type { CoreEntry } from "./coreRoom";
import { ID, time, viaName } from "./discussionIndex";
import { parseSharedItem } from "./sharedItem";

/** The most a status may hold, in characters. */
export const STATUS_MAX = 60;
const HOUR = 3_600_000;
/** An end further away than this is brought nearer: nobody plans past it, and a wrong clock can write anything. */
export const FAR_MS = 366 * 24 * HOUR;

/** When a status ends. `day` stands beside `until` when it ends as that day begins, so that it reads "until Monday" everywhere. Neither: until it is cleared. */
export interface End { until?: number; day?: string }
export interface TeamStatus extends End {
  /** The person it is about, who is also the one that wrote it. */
  who: string;
  text: string;
  /** The agent that said it for them, when one did. */
  via?: string;
  /** When they said it, by their own clock: which of two of theirs is the newer. */
  at: number;
  id: string;
  seq: number;
}

/** A person's one entry. */
export const statusEntryId = (userId: string): string => `status:${userId}`;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** One line without hidden characters, or "" when nothing is left of it. */
export const cleanStatus = (v: unknown): string => [...(parseSharedItem({ key: "s", title: v })?.title ?? "")].slice(0, STATUS_MAX).join("").trim();

// ------------------------------------------------------------------ days, in this computer's time zone

const two = (n: number): string => String(n).padStart(2, "0");
/** "2026-12-28", of a moment. */
export const dayOf = (ms: number): string => { const d = new Date(ms); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; };
/** When a day begins, or null when it is not a day. */
export function dayStart(day: unknown): number | null {
  const m = typeof day === "string" ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(day) : null;
  if (!m) return null;
  const at = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime();
  return dayOf(at) === day ? at : null;
}
/** The day `n` days after the one `now` is in. Counted in days, not hours: a day can have 23 of them. */
export const dayAfter = (now: number, n: number): string => { const d = new Date(now); return dayOf(new Date(d.getFullYear(), d.getMonth(), d.getDate() + n).getTime()); };

// ------------------------------------------------------------------ setting one

/** Ends as `day` begins; null when that is not a day after today, or too far away. */
export function endOn(day: string, now: number): End | null {
  const until = dayStart(day);
  return until !== null && until > now && until - now <= FAR_MS ? { until, day } : null;
}

/** The value as it is written. */
export const statusValue = (s: { text: string; at: number; via?: string } & End): Record<string, unknown> =>
  ({ v: 1, text: s.text, at: s.at, ...(s.until !== undefined ? { until: s.until, ...(s.day ? { day: s.day } : {}) } : {}), ...(s.via ? { via: s.via } : {}) });

// ------------------------------------------------------------------ reading one

/** An entry as a status, or null when it is not one the person it is about wrote. One that is over is still given: its owner's Mini takes it away. */
export function parseStatus(e: Pick<CoreEntry, "id" | "value" | "seq" | "by">, now: number): TeamStatus | null {
  const v = e.value;
  if (!ID.test(e.by) || e.id !== statusEntryId(e.by) || !isObj(v) || v.v !== 1) return null;
  const text = cleanStatus(v.text), said = v.until === undefined ? undefined : time(v.until);
  if (!text || said === null) return null;
  const until = said === undefined ? undefined : Math.min(said, now + FAR_MS);
  // The day is only how the end is written: one that is somewhere else than the end is dropped. A day begins up to 26 hours apart around the world.
  const day = dayStart(v.day), same = day !== null && until !== undefined && until === said && Math.abs(day - until) <= 27 * HOUR;
  const via = viaName(v.via);
  return { id: e.id, who: e.by, text, ...(via ? { via } : {}), at: time(v.at) ?? 0, seq: e.seq, ...(until !== undefined ? { until } : {}), ...(same ? { day: v.day as string } : {}) };
}

export const isOver = (s: End, now: number): boolean => s.until !== undefined && s.until <= now;
