// A month's spending in words, to keep in a note or to read out: the total, how it compares, and each category. Never the single
// entries. Pure.
import { type Book, type Entry, sum } from "./book";
import { monthName } from "./days";
import { entriesWord } from "./importPlan";
import { byCategory, type Say } from "./month";

export function monthText(month: string, entries: readonly Entry[], book: Book, today: string, notes: readonly (string | null)[], say: Say): string {
  if (!entries.length) return "";
  const first = [`${say(sum(entries))} in ${monthName(month, today)}, in ${entriesWord(entries.length)}`, ...notes].filter(Boolean).map((s) => `${s}.`).join(" ");
  return [first, byCategory(entries, book).map((c) => `- ${c.name}: ${say(c.total)}`).join("\n")].join("\n\n");
}
