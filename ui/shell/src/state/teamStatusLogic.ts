// "How things are with you", as pure functions (docs/design/collaboration-framework.md, "Status"): what an entry in the core room
// `status` may say, whose it is, until when it counts, and the words for it. `teamStatus.ts` feeds these.
//
// A status is what a person says of themselves, so an entry counts only when the Portal's stamp of who wrote it (`by`) is the person
// its id names. Nothing in the value says whose it is. Text and dates came from a teammate's computer and are checked here.
import type { CoreEntry } from "@mini/types/coreRoom";
import { ID, time } from "@mini/types/discussionIndex";
import { parseSharedItem } from "@mini/types/sharedItem";
import { coverValue, parseCover, type Cover } from "./cover";
import { dateWords } from "./dateWords";

/** The most a status may hold, in characters. */
export const STATUS_MAX = 60;
const HOUR = 3_600_000, DAY = 24 * HOUR;
/** An end further away than this is brought nearer: nobody plans past it, and a wrong clock can write anything. */
export const FAR_MS = 366 * DAY;

/** When a status ends. `day` stands beside `until` when it ends as that day begins, so that it reads "until Monday" everywhere. Neither: until it is cleared. */
export interface End { until?: number; day?: string }
export interface TeamStatus extends End {
  /** The person it is about, who is also the one that wrote it. */
  who: string;
  text: string;
  /** Who looks after their work until then, when they named somebody. */
  cover?: Cover;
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
export const inAnHour = (now: number): End => ({ until: now + HOUR });
const onDay = (day: string): End => ({ until: dayStart(day) ?? undefined, day });
export const tomorrow = (now: number): End => onDay(dayAfter(now, 1));
/** The next Monday that is not today. */
export const monday = (now: number): End => onDay(dayAfter(now, ((8 - new Date(now).getDay()) % 7) || 7));

/** Ready ones, each with the end that goes with it. */
export const READY: readonly { text: string; end: (now: number) => End; ends: string }[] = [
  { text: "In a meeting", end: inAnHour, ends: "for an hour" },
  { text: "Heads down", end: inAnHour, ends: "for an hour" },
  { text: "Out today", end: tomorrow, ends: "until tomorrow" },
  { text: "Back on Monday", end: monday, ends: "until Monday" },
];

/** The value as it is written. */
export const statusValue = (s: { text: string; at: number; cover?: Cover } & End): Record<string, unknown> =>
  ({ v: 1, text: s.text, at: s.at, ...(s.until !== undefined ? { until: s.until, ...(s.day ? { day: s.day } : {}) } : {}), ...(s.cover ? { cover: coverValue(s.cover) } : {}) });

// ------------------------------------------------------------------ reading one

/** An entry as a status, or null when it is not one the person it is about wrote. One that is over is still given: its owner's Mini takes it away. */
export function parseStatus(e: Pick<CoreEntry, "id" | "value" | "seq" | "by">, now: number): TeamStatus | null {
  const v = e.value;
  if (!ID.test(e.by) || e.id !== statusEntryId(e.by) || !isObj(v) || v.v !== 1) return null;
  const text = cleanStatus(v.text), said = v.until === undefined ? undefined : time(v.until);
  if (!text || said === null) return null;
  const until = said === undefined ? undefined : Math.min(said, now + FAR_MS);
  // The day is only how the end is written: one that is somewhere else than the end is dropped. A day begins up to 26 hours apart around the world.
  const day = dayStart(v.day), cover = parseCover(v.cover, e.by), same = day !== null && until !== undefined && until === said && Math.abs(day - until) <= 27 * HOUR;
  return { id: e.id, who: e.by, text, at: time(v.at) ?? 0, seq: e.seq, ...(until !== undefined ? { until } : {}), ...(same ? { day: v.day as string } : {}), ...(cover ? { cover } : {}) };
}

export const isOver = (s: End, now: number): boolean => s.until !== undefined && s.until <= now;

// ------------------------------------------------------------------ words

const clock = dateWords({ hour: "numeric", minute: "2-digit" }, true);
const weekday = dateWords({ weekday: "long" });
const date = dateWords({ day: "numeric", month: "long" });
const dateAndYear = dateWords({ day: "numeric", month: "long", year: "numeric" });

const dayWords = (start: number, now: number): string => {
  const day = dayOf(start);
  if (day === dayAfter(now, 1)) return "tomorrow";
  if (day <= dayAfter(now, 6)) return weekday(start);
  return new Date(start).getFullYear() === new Date(now).getFullYear() ? date(start) : dateAndYear(start);
};

/** "until 15:00", "until tomorrow", "until Monday", "until 4 January"; "" with no end, or when the text says that day itself. */
export function untilWords(s: { text: string } & End, now: number): string {
  if (s.until === undefined) return "";
  const start = dayStart(s.day);
  // A day that has begun here ends later today, where the person is: then the hour says it.
  if (start !== null && dayOf(start) > dayOf(now)) {
    const words = dayWords(start, now), text = s.text.toLowerCase();
    if ([words, weekday(start), ...(words === "tomorrow" ? ["today"] : [])].some((w) => text.includes(w.toLowerCase()))) return "";
    return `until ${words}`;
  }
  return s.until - now < DAY / 2 || dayOf(s.until) === dayOf(now) ? `until ${clock(s.until)}` : `until ${dayWords(s.until, now)}`;
}

/** "In a meeting, until 15:00", "Away, until Monday. Ben covers". */
export const statusWords = (s: { text: string; cover?: Pick<Cover, "name"> } & End, now: number): string => { const until = untilWords(s, now), said = until ? `${s.text}, ${until}` : s.text; return s.cover ? `${said}. ${s.cover.name} covers` : said; };
/** Beside a choice that is about a teammate: "Leo says: Back on Monday". Their words, marked as theirs. */
export const statusSays = (name: string, s: Parameters<typeof statusWords>[0], now: number): string => `${name} says: ${statusWords(s, now)}`;

/** Who hears a status, as a sentence. `others`: the names of the other workspaces it goes to. */
export function whoSees(place: string, others: readonly string[], org: string | undefined): string {
  const also = others.length === 0 ? "" : others.length === 1 ? ` and ${others[0]}` : ` and ${others.length} other workspaces${org ? ` of ${org}` : ""}`;
  return `Everyone in ${place}${also} sees this, also while you are away.`;
}
