// What "Tidy up" says, in plain words: what was found, what a press does and what it did. Pure.
import type { Sheet } from "../types";
import type { Apart, Unadded } from "./apart";
import { type Chosen, size } from "./fix";
import { rowsOf } from "./look";
import type { Finding } from "./types";

const many = (n: number, one: string, more = `${one}s`): string => `${n.toLocaleString("en-US")} ${n === 1 ? one : more}`;
const cut = (s: string, most = 40): string => { const t = s.replace(/\s+/g, " ").trim(); return t.length > most ? `${t.slice(0, most - 1).trimEnd()}…` : t; };
const quoted = (s: string): string => `“${cut(s, 30)}”`;
const nameOf = (sheet: Sheet, col: number): string => sheet.columns[col]?.name ?? "";
const list = (names: readonly string[]): string => (names.length < 2 ? names.join("") : names.length <= 3 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : `${names.slice(0, 2).join(", ")} and ${names.length - 2} more`);
const columnsOf = (sheet: Sheet, f: Finding): string => list([...new Set(f.parts.map((p) => p.column))].map((c) => cut(nameOf(sheet, c))));

/** What is untidy, as a short sentence. */
export function title(f: Finding): string {
  const n = rowsOf(f), one = n === 1;
  switch (f.what) {
    case "numbers":
      if (!f.parts.length) return `${many(f.unclear?.rows.length ?? 0, "number")} can be read in two ways`;
      if (f.uncounted === n) return `${many(n, "number")} ${one ? "is" : "are"} read as words`;
      return f.asNumbers ? `${many(n, "number")} ${one ? "is" : "are"} kept as text` : `${many(n, "number")} ${one ? "is" : "are"} written differently`;
    case "repeated": return `${many(n, "row")} ${one ? "is" : "are"} there twice`.replace("twice", f.parts.some((p) => p.rows.length > 1) ? "more than once" : "twice");
    case "spelling": {
      const slips = f.parts.filter((p) => p.from !== p.to), sure = slips.some((p) => p.sure), ways = f.ways;
      if (!ways) { const words = new Set(slips.map((p) => p.to)).size; return sure ? `${many(words, "value")} ${words === 1 ? "is" : "are"} written in more than one way` : `${many(slips.length, "value")} ${slips.length === 1 ? "looks" : "look"} misspelled`; }
      if (!sure && slips.length === 1) return `${quoted(slips[0]?.from ?? "")} may be ${quoted(ways[0]?.text ?? "")}`;
      return `${quoted(ways[0]?.text ?? "")} is written ${ways.length} ways`;
    }
    case "dates": return f.parts.length ? `${many(n, "date")} ${one ? "is" : "are"} written differently` : `${many(f.unclear?.rows.length ?? 0, "date")} can be read in two ways`;
    case "spaces": return `${many(n, "cell")} ${one ? "has" : "have"} extra spaces`;
    case "empty-rows": return `${many(n, "row")} ${one ? "is" : "are"} empty`;
    default: return f.parts.length === 1 ? `${quoted(f.parts[0]?.from ?? "")} is empty` : `${many(f.parts.length, "column")} are empty`;
  }
}

/** Where it is, for the quiet line under it. */
export function where(sheet: Sheet, f: Finding): string {
  switch (f.what) {
    case "repeated": case "empty-rows": return "Whole rows";
    case "empty-columns": return f.parts.length === 1 ? "Column" : list(f.parts.map((p) => cut(p.from)));
    case "spelling": { const rows = f.ways ? f.ways.reduce((n, w) => n + w.rows, 0) : rowsOf(f); return `${cut(nameOf(sheet, f.column))}, ${many(rows, "row")}`; }
    default: return columnsOf(sheet, f) || cut(nameOf(sheet, f.column));
  }
}

/** Why it matters or what stays, in a sentence. "" where the title says it all. */
export function why(sheet: Sheet, f: Finding): string {
  const name = cut(nameOf(sheet, f.column)), signs = f.what === "numbers" && f.parts.some((p) => /\p{Sc}|[A-Z]{3}|Rs/u.test(p.from) && !/\p{Sc}|[A-Z]{3}|Rs/u.test(p.to));
  switch (f.what) {
    case "numbers":
      if (!f.parts.length) return "";
      return `${f.uncounted ? sheet.columns[f.column]?.kind === "text" ? `Because of them nothing in ${name} can be added up.` : f.uncounted < rowsOf(f) ? `${f.uncounted.toLocaleString("en-US")} of them ${f.uncounted === 1 ? "is" : "are"} read as words, so answers leave ${f.uncounted === 1 ? "it" : "them"} out.` : `Answers leave ${f.uncounted === 1 ? "it" : "them"} out for now.` : f.asNumbers ? "Excel leaves them out when it adds up this column." : `Most of ${name} is written plainly. Other apps may not count these.`}${signs ? " The currency sign goes, as in the other rows." : ""}`;
    case "repeated": return "The first of each stays. Two equal rows can both be right, so untick those.";
    case "spelling": return f.parts.some((p) => !p.sure) ? "Tick only what means the same." : "";
    case "spaces": return "At the ends, or more than one between words.";
    case "empty-columns": return f.parts.length > 1 ? "Untick a column that is still to be filled in." : "It has a name and nothing under it.";
    default: return "";
  }
}

/** What is left alone because it could mean two things. */
export function unclear(f: Finding): string {
  const u = f.unclear;
  if (!u) return "";
  const n = u.rows.length, such = quoted(u.such);
  if (f.what === "dates") return `${n === 1 ? `${such} could be` : `${many(n, "date")} such as ${such} could be`} day first or month first, so ${n === 1 ? "it stays" : "they stay"} as ${n === 1 ? "it is" : "they are"}.`;
  return `${n === 1 ? `${such} could be` : `${many(n, "number")} such as ${such} could be`} thousands or decimals, so ${n === 1 ? "it stays" : "they stay"} as ${n === 1 ? "it is" : "they are"}.`;
}

/** The button: what a press does to how much. */
export function button(f: Finding, chosen: Chosen): string {
  const n = size(f, chosen);
  if (!n) return f.what === "repeated" || f.what === "empty-rows" || f.what === "empty-columns" ? "Remove" : "Fix";
  if (f.what === "repeated" || f.what === "empty-rows") return `Remove ${many(n, "row")}`;
  if (f.what === "empty-columns") return `Remove ${n === 1 ? "column" : many(n, "column")}`;
  return `Fix ${many(n, "cell")}`;
}

/** What was done. */
export function done(sheet: Sheet, f: Finding, chosen: Chosen): string {
  const n = size(f, chosen);
  if (f.what === "repeated" || f.what === "empty-rows") return `Removed ${many(n, "row")}.`;
  if (f.what === "empty-columns") return `Removed ${n === 1 ? "the column" : many(n, "column")} ${list(f.parts.filter((p) => chosen.parts.has(p.id)).map((p) => cut(p.from)))}.`;
  return `Changed ${many(n, "cell")} in ${columnsOf(sheet, f)}.`;
}

/** The line beside an answer that leaves out figures it could count. */
export const uncountedWords = (sheet: Sheet, u: { column: number; cells: number }): string => `${many(u.cells, "cell")} in ${cut(nameOf(sheet, u.column))} could be read as ${u.cells === 1 ? "a number" : "numbers"}.`;
/** The line beside an answer whose groups are most likely one. */
export const apartWords = (a: Apart): string => `${quoted(a.from)} is counted apart from ${quoted(a.to)}${a.more ? `, and ${many(a.more, "more group is", "more groups are")} like it` : ""}.`;
/** What is said in place of a figure that was asked for: what keeps the column from being added up, and the way on. */
export function unaddedWords(sheet: Sheet, u: Unadded): string {
  const name = cut(nameOf(sheet, u.column), 24);
  if (u.signs.length) return `${name} is not added up: it has ${list(u.signs)} in one column. Keep one currency in it, then ask again.`;
  const cells = u.odd.map((o) => `${quoted(o.text)} in row ${(o.row + 1).toLocaleString("en-US")}`), n = u.odd.length + u.more;
  const all = u.more ? `${cells.join(", ")} and ${many(u.more, "more cell")}` : cells.join(" and ");
  return `${name} is not added up: ${all} ${n === 1 ? "is no number like the others. Change it" : "are no numbers like the others. Change them"}, then ask again.`;
}
