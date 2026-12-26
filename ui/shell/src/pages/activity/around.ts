// What the details sheet says besides the event itself: its neighbours in time, how the same thing went before, and the words to
// copy (pure; EventMore.tsx reads the log and draws).
import type { ActivityEvent } from "@mini/types";
import { isLookUp, isNewer } from "./logic";
import { toneOf, type StepTone } from "./stories";

/** How many neighbours on each side. */
export const EACH_SIDE = 3;
/** Something longer ago than this did not happen "around" it. */
export const AROUND_MS = 60 * 60_000;

export interface Around { before: ActivityEvent[]; after: ActivityEvent[] }
/**
 * The nearest events to `e` on both sides, oldest first, out of `events` (newest first). Look-ups are left out, as in the list.
 * `whole` says that nothing nearer can be missing, so the log need not be asked.
 */
export function aroundOf(e: ActivityEvent, events: readonly ActivityEvent[]): Around & { whole: boolean } {
  const near = events.filter((x) => x.id !== e.id && !isLookUp(x) && Math.abs(x.at - e.at) <= AROUND_MS);
  const older = near.filter((x) => isNewer(e, x)), newer = near.filter((x) => isNewer(x, e));
  const last = events[events.length - 1], first = events[0];
  const reaches = !!first && !!last && !isNewer(e, first) && !isNewer(last, e);
  const wholeBefore = older.length >= EACH_SIDE || (!!last && e.at - last.at > AROUND_MS);
  return { before: older.slice(0, EACH_SIDE).reverse(), after: newer.slice(-EACH_SIDE).reverse(), whole: reaches && wholeBefore };
}

/** "2 min before", "at the same time": how far a neighbour is. */
export function apart(e: Pick<ActivityEvent, "at">, x: Pick<ActivityEvent, "at">): string {
  const s = Math.round(Math.abs(x.at - e.at) / 1000), side = x.at < e.at ? "before" : "after";
  if (s < 1) return "Same moment";
  return s < 60 ? `${s} sec ${side}` : `${Math.round(s / 60)} min ${side}`;
}

export interface Lately { times: number; failed: number; denied: number; strip: ActivityEvent[]; lastBad?: ActivityEvent; tone: StepTone }
/** The same action of the same app, however it went; nothing to say of one that was done only this once. */
export function latelyOf(e: ActivityEvent, events: readonly ActivityEvent[]): Lately | undefined {
  const same = events.filter((x) => x.appId === e.appId && x.action === e.action && x.kind === e.kind);
  if (same.length < 2) return undefined;
  const bad = same.filter((x) => { const t = toneOf(x); return t === "failed" || t === "denied"; });
  const failed = bad.filter((x) => toneOf(x) === "failed").length;
  return { times: same.length, failed, denied: bad.length - failed, strip: same, tone: toneOf(e), ...(bad[0] ? { lastBad: bad[0] } : {}) };
}

/** The event as lines of text, for a message or a report of a problem: the words the sheet shows, so a number masked there is masked here. */
export function copyWords(rows: readonly (readonly [string, string | undefined])[]): string {
  return rows.filter((r): r is readonly [string, string] => !!r[1]).map(([k, v]) => (k ? `${k}: ${v}` : v)).join("\n");
}

/** Where the sheet stands among `ids`, and what a step either way opens. */
export function placeIn(ids: readonly string[], id: string): { at: number; prev?: string; next?: string } {
  const at = ids.indexOf(id);
  return at < 0 ? { at } : { at, prev: ids[at - 1], next: ids[at + 1] };
}
