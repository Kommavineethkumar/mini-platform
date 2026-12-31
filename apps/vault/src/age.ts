// When an item was last changed, and what follows from it: the words on its details, the order of the list and the
// "Old passwords" filter. `updatedAt` moves with any change, a new name included. `passwordChangedAt` is when the password itself
// changed; for a login saved before Mini kept that date, the last change of anything stands in for it.
import type { Item } from "./core";

const DAY = 86_400_000;
const YEAR = 365 * DAY;
export type Sort = "name" | "recent" | "oldest";
export const SORTS: [Sort, string][] = [["name", "Name"], ["recent", "Recently changed"], ["oldest", "Oldest first"]];

/** The time as Mini sent it, or undefined for anything that is not a moment in time. */
export const changedAt = (value: unknown): number | undefined => typeof value === "number" && Number.isFinite(value) && value > 0 && value < 8.64e15 ? value : undefined;

/** Midnight of its day on this computer's own calendar. */
const dayStart = (at: number): number => { const d = new Date(at); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); };
/** "today", "1 day ago", "3 weeks ago", "14 months ago", by the calendar: last night is not today. A clock that was set back reads as today, never as a time to come. */
export function changedAgo(at: number, now = Date.now()): string {
  // Rounded, as a day on which the clocks change has 23 or 25 hours.
  const days = Math.round((dayStart(now) - dayStart(at)) / DAY);
  if (days < 1) return "today";
  const say = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"} ago`;
  if (days < 14) return say(days, "day");
  if (days < 60) return say(Math.floor(days / 7), "week");
  const months = Math.floor(days / 30.44);
  return months < 24 ? say(months, "month") : say(Math.floor(days / 365.25), "year");
}

/** Since when a login has had its password, as far as is known. */
export const passwordAt = (item: Item): number | undefined => item.passwordChangedAt ?? item.updatedAt;
/** A login whose password is over a year old. An item with no time is not called old. */
export const isOldLogin = (item: Item, now = Date.now()): boolean => { const at = passwordAt(item); return item.kind === "login" && at !== undefined && now - at > YEAR; };

/** The order Mini sends the list in, for one that a new item was put into here. */
export function byName(items: Item[]): Item[] {
  const key = (item: Item) => item.name.toLowerCase();
  return [...items].sort((a, b) => key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : a.id < b.id ? -1 : 1);
}

/** Mini sends the list by name; the other two orders keep that order between equals and put items with no time last. */
export function sortItems(items: Item[], sort: Sort): Item[] {
  if (sort === "name") return items;
  const way = sort === "recent" ? -1 : 1;
  return [...items].sort((a, b) => a.updatedAt === undefined || b.updatedAt === undefined
    ? Number(a.updatedAt === undefined) - Number(b.updatedAt === undefined)
    : way * (a.updatedAt - b.updatedAt));
}
