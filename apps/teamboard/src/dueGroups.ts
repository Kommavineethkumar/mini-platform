// A list of open tasks under Overdue, Today, Upcoming and No date, as both kinds of My tasks show it. Pure.
import { dueInfo } from "./core";

export interface DueGroup<T> { key: "overdue" | "today" | "soon" | "none"; label: string; items: T[] }

/** Only the groups that hold something, soonest due first in each. Tasks without a date keep the order they came in. */
export function dueGroups<T extends { due: string | null }>(tasks: readonly T[], today: string): DueGroup<T>[] {
  const overdue: T[] = [], now: T[] = [], soon: T[] = [], none: T[] = [];
  for (const t of tasks) {
    const tone = dueInfo(t.due, today)?.tone;
    (!tone ? none : tone === "overdue" ? overdue : tone === "today" ? now : soon).push(t);
  }
  for (const list of [overdue, now, soon]) list.sort((a, b) => (a.due ?? "").localeCompare(b.due ?? ""));
  const groups: DueGroup<T>[] = [
    { key: "overdue", label: "Overdue", items: overdue }, { key: "today", label: "Today", items: now },
    { key: "soon", label: "Upcoming", items: soon }, { key: "none", label: "No date", items: none },
  ];
  return groups.filter((g) => g.items.length > 0);
}
