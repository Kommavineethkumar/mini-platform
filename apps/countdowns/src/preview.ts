import { newCountdown, rowOf, type Fields } from "./core";
import { localDay } from "./days";

/** What a countdown with these fields will say, in a line. Empty while it is not one yet. */
export function preview(fields: Fields): string {
  try {
    const now = Date.now(), r = rowOf(newCountdown("new", fields, localDay(now)), now);
    return `${r.unit ? `${r.count} ${r.unit}` : r.count} · ${r.when}`;
  } catch { return ""; }
}
