// A list that was pasted into the one line: a countdown to a line, as a list of birthdays or term dates is kept. Pure.
import { readLine } from "./read";
import type { Fields } from "./core";

export const LINES_MAX = 100;
/** A line of the list. Without `fields` no day was found in it. */
export interface Line { text: string; fields?: Fields & { name: string; date: string } }

/** "- Mum 3 Feb", "2. Dad 9 May": the mark before it is not part of its name. */
const MARK = /^\s*(?:[-*•–·]|\d{1,3}[.)])\s+/;

/** The lines of a pasted text, or null when it is not a list of days: it then goes into the line as any other text does. */
export function pastedLines(text: string, today: string): Line[] | null {
  const lines = text.split(/\r\n|\r|\n/).map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean);
  if (lines.length < 2 || lines.length > LINES_MAX) return null;
  const all = lines.map((line): Line => {
    for (const said of new Set([line.replace(MARK, ""), line])) {
      const read = readLine(said, today);
      if (!read?.date || !read.name) continue;
      const { other: _o, usual: _u, ...fields } = read;
      return { text: read.name, fields: { ...fields, up: !!fields.up || (!fields.yearly && !fields.every && fields.date < today) } };
    }
    return { text: line };
  });
  return all.filter((l) => l.fields).length > 1 ? all : null;
}
