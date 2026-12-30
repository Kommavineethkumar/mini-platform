// What came in late: a card, a vote or an answer written while its writer was offline says when it was written, and that can be
// before this person last looked although they never saw it. The portal numbers a room's changes as it takes them, so what they had
// before them when they left is kept beside the time, as that number, and what was made after it is new to them.
import { onDevice } from "./kept";
import type { Entry, Item } from "./model";

/** An entry with the number of the change that made it (`made`): a later edit leaves that alone. */
export type Numbered = Entry<Item> & { made?: number };
type Numbers = { versions?: (id: string) => Readonly<Record<string, number>> };

/** Nothing came in late. */
export const NOT_LATE: ReadonlySet<string> = new Set();

const KEY = (scope: string, session: string) => `creative.lookedTo.${scope}.${session}`;
/** The last change this person had before them when they left the session, on this device; null when that is not known. */
export function lookedTo(scope: string, session: string): number | null {
  const n = Number(onDevice.getItem(KEY(scope, session)));
  return Number.isFinite(n) && n > 0 ? n : null;
}
/** Keeps it as they leave. While the session is open it is not known (`null`): an app that ends without a word must not leave an old one. */
export function markLookedTo(scope: string, session: string, to: number | null): void {
  if (to) onDevice.setItem(KEY(scope, session), String(to)); else onDevice.removeItem(KEY(scope, session));
}
/** The newest change among these. One still waiting to be sent has no number of its own yet. */
export const newestOf = (entries: readonly { seq?: number }[]): number => entries.reduce((n, e) => Math.max(n, Math.floor(e.seq ?? 0)), 0);

/** The entries with the change that made each: its own time is written once, but for an ask to look, whose answer comes into it. */
export function numbered(entries: readonly Entry<Item>[], room: Numbers): Numbered[] {
  return entries.map((e) => {
    const v = room.versions?.(e.id), made = e.value.t === "asklook" ? v?.answer : v?.at;
    return { id: e.id, value: e.value, ...(made ? { made } : {}) };
  });
}

/** What was made after `to` and after the last thing this person wrote here themselves, on whichever device. */
export function lateIn(entries: readonly Numbered[], to: number | null, me: string): ReadonlySet<string> {
  if (to === null) return NOT_LATE;
  let seen = to;
  for (const { value, made = 0 } of entries) if (value.t !== "asklook" && "by" in value && value.by?.id === me) seen = Math.max(seen, made);
  return new Set(entries.flatMap((e) => ((e.made ?? 0) > seen ? [e.id] : [])));
}
