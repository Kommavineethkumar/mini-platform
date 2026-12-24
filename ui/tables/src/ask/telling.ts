// Which cells tell a person what a row is, for a row that stands on its own outside the table: "Speakers' dinner", and under it
// "19 Jan 2026 · Food and drink". A note is too long for it, an order number says little, and a column that is mostly empty nothing.
import type { Sheet } from "../types";
import { once, wordsOf } from "./cells";
import { isId, isWho, splitName, spread } from "./names";

export interface Telling {
  /** The column that names the row best. Null for a table of nothing but figures. */
  name: number | null;
  /** Up to three more, the most telling first. */
  more: number[];
}
const LONG = 60;
/** Headings of what a row is about, rather than whose or what kind it is. */
const names = (heading: string): boolean => splitName(heading).some((w) => /^(name|title|item|what|description|task|job|subject)$/.test(w));

export function telling(sheet: Sheet, not: number): Telling {
  return once(sheet, `telling:${not}`, () => {
    const list = sheet.columns.flatMap((c, i) => {
      if (i === not || c.kind === "number" || c.kind === "yesno") return [];
      const { different, filled } = spread(sheet, i);
      if (filled < sheet.rows * 0.3 || different < 2) return [];
      if (c.kind === "date") return [{ i, name: 0, more: 6 }];
      const { labels } = wordsOf(sheet, i), some = labels.slice(1, 200), length = some.reduce((n, l) => n + l.length, 0) / some.length;
      if (length > LONG || splitName(c.name).some((w) => /^(note|notes|comment|comments|remarks|email|mail|phone|url|link|address)$/.test(w))) return [];
      const id = isId(sheet, i);
      // Something different in nearly every row names it; a kind of thing says more about it.
      return [{ i, name: (id ? 1 : 4) + (different / filled) * 4 + (names(c.name) ? 2 : isWho(sheet, i) ? 1 : 0), more: id ? 1 : different <= 12 ? 5 : 4 }];
    });
    const best = list.filter((c) => c.name > 0).sort((a, b) => b.name - a.name || a.i - b.i)[0];
    return { name: best?.i ?? null, more: list.filter((c) => c !== best).sort((a, b) => b.more - a.more || a.i - b.i).slice(0, 3).map((c) => c.i) };
  });
}
