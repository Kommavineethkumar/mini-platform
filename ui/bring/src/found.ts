// What a file would bring, in words, before anything is added. An app's worker answers with this and the import window shows it.
// Pure.

export interface LeftRow { line?: number; text: string; reason: string }

export interface Found {
  adds: number;
  /** One line in bold: "12 bills to add." */
  message: string;
  /** The first of them, the name in the first cell. */
  sample: string[][];
  /** What is already here, and what does not come along. One sentence each. */
  notes: string[];
  leftOut: number;
  /** "2 rows have no amount." */
  leftReasons: string[];
  leftRows: LeftRow[];
  /** What `line` counts: rows of a table, unless this says "Line". */
  counted?: "Line";
}

/** Each reason in words that go on from "1 row" and from "3 rows": ["has no amount", "have no amount"]. */
export type Reasons<K extends string> = Record<K, readonly [one: string, many: string]>;

const ROWS_SHOWN = 50, TEXT_SHOWN = 80;

/** The rows that are left out, counted by reason with the most first, and the first of them one by one. */
export function leftParts<K extends string>(left: readonly { line?: number; text: string; reason: K }[], reasons: Reasons<K>, unit: readonly [one: string, many: string] = ["row", "rows"]): Pick<Found, "leftOut" | "leftReasons" | "leftRows"> {
  const counts = new Map<K, number>();
  for (const l of left) counts.set(l.reason, (counts.get(l.reason) ?? 0) + 1);
  return {
    leftOut: left.length,
    leftReasons: [...counts].sort((a, b) => b[1] - a[1]).map(([reason, n]) => (n === 1 ? `1 ${unit[0]} ${reasons[reason][0]}.` : `${n} ${unit[1]} ${reasons[reason][1]}.`)),
    leftRows: left.slice(0, ROWS_SHOWN).map(({ line, text, reason }) => ({ ...(line === undefined ? {} : { line }), text: short(text), reason: reasons[reason][0] })),
  };
}

/** A note for a table that stops at a quotation mark that never closes (`unclosedAt` in csv.ts), as in a file cut off while it was downloaded. */
export const cutShort = (line: number): string => `The file could be read only up to row ${line}: a quotation mark there never closes, so nothing from that row on is here. Get the file again, or take that mark out, and choose it once more.`;

export function short(text: string, max = TEXT_SHOWN): string {
  const t = text.replace(/\s+/g, " ").trim(), letters = Array.from(t.slice(0, max * 4));
  return letters.length > max ? `${letters.slice(0, max - 1).join("")}…` : letters.join("");
}
