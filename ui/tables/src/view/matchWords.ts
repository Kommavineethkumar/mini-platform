// What is said about two tables held side by side: how many rows found one another, what was forgiven, and what was not. Every
// rule that was used is named here, so nobody has to guess why a row is empty. Nothing here draws.
import { type Compared, easedAll, type Match, type Older } from "../match";
import type { FileSheet, Sheet } from "../types";
import { many } from "./words";

const cut = (s: string, most = 32): string => (s.length > most ? `${s.slice(0, most - 1)}…` : s);
const quoted = (s: string): string => `“${cut(s)}”`;
const list = (names: readonly string[], most = 3): string => {
  const some = names.length > most + 1 ? [...names.slice(0, most), `${names.length - most} more`] : [...names];
  return some.length < 2 ? some[0] ?? "" : `${some.slice(0, -1).join(", ")} and ${some.at(-1)}`;
};
const nameOf = (sheet: Sheet, col: number): string => cut(sheet.columns[col]?.name ?? "", 40);

export function foundWords(m: Match, rows: number): string {
  if (!m.found) return "No row found a match.";
  return m.found === rows ? (rows === 1 ? "The row found a match." : `All ${rows.toLocaleString("en-US")} rows found a match.`) : `${m.found.toLocaleString("en-US")} of ${many(rows, "row")} found a match.`;
}
const partOnly = (sheet: Sheet, name: string): string[] => { const notes = (sheet as Partial<FileSheet>).notes?.filter((n) => /^Only the first/.test(n)) ?? []; return notes.map((n) => `${n.replace(/ (?:are|is) open\.$/, "")} of ${cut(name, 48)} were looked at.`); };

export function matchNotes(mine: Sheet, theirs: Sheet, m: Match, from: string): string[] {
  const out: string[] = [], eased = easedAll(m.eased), n = many(m.several.rows, "row");
  if (!m.found && !eased) out.push("Choose other columns to match by.");
  if (m.empty) out.push(`${many(m.empty, "row")} ${m.empty === 1 ? "has" : "have"} nothing in ${nameOf(mine, m.pair.mine)}.`);
  if (m.several.rows) out.push(`${n} ${m.several.rows === 1 ? "fits" : "fit"} more than one row of ${cut(from, 48)}, such as ${quoted(m.several.example)}. The first one is used.`);
  if (eased && m.eased.example) out.push(`${eased === 1 ? "One match is" : `${eased.toLocaleString("en-US")} matches are`} written differently, such as ${quoted(m.eased.example[0])} and ${quoted(m.eased.example[1])}, and ${eased === 1 ? "counts" : "count"} as the same.`);
  if (m.zeros.example) out.push(`${many(m.zeros.rows, "row")} ${m.zeros.rows === 1 ? "differs" : "differ"} only by zeros in front, such as ${quoted(m.zeros.example[0])} and ${quoted(m.zeros.example[1])}. ${m.zeros.rows === 1 ? "It is" : "They are"} not matched.`);
  return [...out, ...partOnly(theirs, from)];
}

export interface Two { mine: string; theirs: string }
export const different = (c: Compared): number => c.mine.length + c.theirs.length + c.changed.mine.length;

/** The columns that changed most: "Price 5, City 3". */
export function changedWhere(mine: Sheet, c: Compared): string {
  const by = c.shared.map((p, i) => ({ name: nameOf(mine, p.mine), n: c.counts[i] ?? 0 })).filter((x) => x.n).sort((a, b) => b.n - a.n);
  const some = by.length > 3 ? by.slice(0, 2) : by;
  return some.map((x) => `${x.name} ${x.n.toLocaleString("en-US")}`).join(", ") + (by.length > some.length ? ` and ${by.length - some.length} more` : "");
}

export function compareNotes(mine: Sheet, theirs: Sheet, c: Compared, names: Two): string[] {
  const out: string[] = [], key = c.key && nameOf(mine, c.key.mine);
  if (!c.shared.length) return ["These two tables have no column of the same name, so there is nothing to compare. Choose a column of each to match by."];
  if (!key) out.push("Whole rows are compared, so a row where anything changed counts as one gone and one new.");
  for (const [sheet, cols, name] of [[mine, c.onlyMine, names.mine], [theirs, c.onlyTheirs, names.theirs]] as const) {
    if (cols.length) out.push(`The ${cols.length === 1 ? "column" : "columns"} ${list(cols.map((x) => nameOf(sheet, x)))} ${cols.length === 1 ? "is" : "are"} only in ${cut(name, 48)}.`);
  }
  if (c.several) out.push(`${many(c.several, "row")} share their ${key} with another row. They are compared in the order they stand.`);
  if (c.empty) out.push(`${many(c.empty, "row")} ${c.empty === 1 ? "has" : "have"} nothing in ${key}, and ${c.empty === 1 ? "counts" : "count"} as the same only when all of the row is.`);
  if (c.eased) out.push(`${many(c.eased, "row")} ${c.eased === 1 ? "is" : "are"} written differently and ${c.eased === 1 ? "says" : "say"} the same: capital letters, spaces at the ends, and how a number or a date is written do not count.`);
  return [...out, ...partOnly(mine, names.mine), ...partOnly(theirs, names.theirs)];
}
/** Which side holds the later of the two tables. */
export const laterOf = (older: Older): "mine" | "theirs" => (older === "theirs" ? "mine" : "theirs");
