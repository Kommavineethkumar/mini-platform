// When a PDF was last read, for its row on the start screen: the day, not the hour, as a list of thirty is looked through by "that was on Tuesday".
import { daysBetween, localDay, sayDate, SHORT_MONTHS, dayParts, weekdayOf } from "@mini/sdk/days";

/** "Today", "Yesterday", "Tuesday" within the week, then "25 Nov" in the order used where the person is, with the year when it is another one. "" for no time. */
export function readWhen(at: number, now = Date.now()): string {
  if (!(at > 0) || !Number.isFinite(at)) return "";
  const day = localDay(at), today = localDay(now), ago = daysBetween(day, today);
  if (ago <= 0) return "Today";
  if (ago === 1) return "Yesterday";
  if (ago < 7) return weekdayOf(day);
  const [year, month, date] = dayParts(day);
  return sayDate(date, SHORT_MONTHS[month - 1] ?? "", year === dayParts(today)[0] ? undefined : year);
}
