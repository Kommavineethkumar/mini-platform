// The chat list's headings by when a chat was last used, in words: a list of 200 chats is looked through by "yesterday" or
// "some weeks ago", not by a date on each row.
import { daysBetween } from "../core/stream/days";

export const TODAY = "Today";
export const YESTERDAY = "Yesterday";
const SPANS: readonly [title: string, days: number][] = [[TODAY, 1], [YESTERDAY, 2], ["Last 7 days", 8], ["Last 30 days", 31], ["Older", Number.POSITIVE_INFINITY]];

/** Every heading, newest first. */
export const DAY_TITLES: readonly string[] = SPANS.map(([title]) => title);

/** The chats under their headings, newest heading first and each heading's chats in the order given. A heading with none is left out. */
export function chatDays<T extends { updatedAt: number }>(chats: readonly T[], now = Date.now()): { title: string; list: T[] }[] {
  const out = SPANS.map(([title, days]) => ({ title, days, list: [] as T[] }));
  for (const x of chats) out.find((g) => daysBetween(x.updatedAt, now) < g.days)?.list.push(x);
  return out.filter((g) => g.list.length).map(({ title, list }) => ({ title, list }));
}
