// The week ahead in the "Cards to review" widget: what is ready now, and the reviews planned on the 6 days after it. Only counts. Pure.
import type { WidgetDays } from "@mini/types";
import { counted, dateText, onDay } from "./days";
import type { Deck } from "./decks";

/** Today and the 6 days after it: what is ready now, then the planned ones. Nothing until one of the days ahead has some, and two in all. */
export function weekAhead(decks: readonly Deck[], today: number, ready: number): WidgetDays | undefined {
  const ahead = Array.from({ length: 6 }, (_, i) => decks.reduce((n, d) => n + (d.days[today + 1 + i] ?? 0), 0)), bars = [ready, ...ahead], all = ahead.reduce((n, c) => n + c, 0);
  if (!all || bars.filter((n) => n > 0).length < 2) return undefined;
  const most = Math.max(...ahead), top = onDay(today + 1 + ahead.indexOf(most), today), tied = ahead.filter((n) => n === most).length > 1;
  // New cards are not in it: they come when the person takes them.
  const text = most === all ? `${counted(all, "review")} planned ${top}` : `${counted(all, ready ? "more review" : "review")} in the next 6 days${tied ? "" : `, most ${top}`}`;
  return { text, from: dateText(today), bars, today: 0, values: bars.map((n) => (n ? counted(n, "review") : "nothing planned")) };
}
