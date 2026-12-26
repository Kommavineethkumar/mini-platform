// A Markdown table of a note as rows to reckon with (`@mini/tables`): its cells as a person reads them, which columns get a
// total under them, and a line of totals the note already has. Pure: it reads the table and never changes it.
import type { Column, FileSheet, Sheet } from "@mini/tables";
import { answer } from "@mini/tables/ask";
import { withCells } from "@mini/tables/file";
import { isAnswerLine } from "@mini/tables/view";
import { WIKI_LINK } from "../core";

export interface NoteTable {
  sheet: Sheet;
  /** Where each row of `sheet` stands in the table as written. Rows with nothing in them are left out. */
  at: readonly number[];
  /** The note's own lines of totals at the end: they are neither sorted nor counted, or every figure would hold them twice. */
  own: readonly number[];
  /** What goes under each column; null where adding up says nothing, or where the note has its own totals. */
  sums: readonly (string | null)[];
  /** Said when the note's own total is not what the rows above it make: "Cost adds up to 217, not 205." */
  off: string;
  /** An answer somebody kept: it is there to be read, and is not asked about again. */
  kept: boolean;
}

/** The lines under an answer that was kept in a note or copied out of Tables (`answerTable`). Only the first is sure to be nobody's own. */
const TOGETHER = "All together", UNDER = /^(?:All together|On average|Change|[\d,]+ more)$/;
const TOTAL = /^(?:(?:grand|sub|running)[ -]?)?(?:totals?|sum)(?: (?:amount|costs?|due|hours|paid|price|so far|spent))?:?$/i;
/** Figures that are no amounts of something: a heap of averages or of balances is no figure at all. */
const NO_TOTAL = /^(?:avg|average|mean|median|middle|min|max|lowest|highest|earliest|latest)\b|\b(?:balance|rate|rating|score|remaining|left|age|temperature|rank|position|per|each)\b/i;

const LINK = /!?\[([^\]\n]*)\]\([^)\s]+\)/g, WIKI = new RegExp(WIKI_LINK, "g");
/** A cell as a person reads it: its words without the marks, a link by its name. */
export function cellWords(raw: string): string {
  if (!/[[*_~`]/.test(raw)) return raw.trim();
  return raw.replace(WIKI, (_m, title: string, shown?: string) => shown ?? title).replace(LINK, "$1")
    .replace(/(`+)(.+?)\1/g, "$2").replace(/(\*\*|~~)(?=\S)(.+?)\1/g, "$2").replace(/\*(\S(?:[^*]*\S)?)\*/g, "$1")
    .replace(/(?<![\w_])(__?)(?=[^\s_])(.+?)\1(?!\.?\w)/g, "$2").replace(/\s+/g, " ").trim();
}

/** 03/04/2026 the way this person writes dates: is the day first? */
function dayFirst(): boolean {
  try { return new Intl.DateTimeFormat().formatToParts(new Date(2026, 3, 3)).find((p) => p.type === "day" || p.type === "month")?.type === "day"; } catch { return true; }
}
const SLASHED = /^(\d{1,2})([/.-])(\d{1,2})\2(\d{4}|\d{2})$/;
/** Cells such as 03/04/2026 where no cell of the column tells the day from the month: read as this person writes them. */
function dated(cells: readonly string[], day: boolean): readonly string[] {
  if (day) return cells;
  const all = cells.map((s) => SLASHED.exec(s));
  if (!all.some(Boolean) || all.some((m) => m && (Number(m[1]) > 12 || Number(m[3]) > 12))) return cells;
  return cells.map((s, i) => { const m = all[i]; return m ? `${m[3]}${m[2]}${m[1]}${m[2]}${m[4]}` : s; });
}

/** Rows of words as a sheet. Every cell is laid over an empty one, which is all it takes to learn what the columns hold. */
function sheetOf(names: readonly string[], rows: readonly (readonly string[])[], day: boolean): Sheet {
  const empty: FileSheet = {
    columns: names.map((name, i): Column => ({ name: name || `Column ${i + 1}`, kind: "text", adds: false, look: { prefix: "", suffix: "", decimals: 0, percent: false } })),
    rows: 0, name: "", formulas: false, notes: [], whole: true, text: () => "", key: () => null, formula: () => null,
  };
  const cells = new Map<string, string>();
  names.forEach((_, c) => { dated(rows.map((r) => r[c] ?? ""), day).forEach((s, r) => { cells.set(`${r}:${c}`, s); }); });
  const typed = withCells(empty, cells);
  // 1, 2, 3 down the first column number the rows.
  const numbers = rows.length > 2 && rows.every((_, r) => typed.key(r, 0) === r + 1);
  // Whoever writes "32.40" writes cents, also beside a plain 140: the few cells of a note are no crowd to go by.
  const cents = (c: Column, i: number): boolean => c.kind === "number" && c.look.decimals === 2 && rows.some((r) => /[.,]\d0\D*$/.test(r[i] ?? ""));
  return { columns: typed.columns.map((c, i) => ({ ...c, adds: c.adds && !(i === 0 && numbers), look: cents(c, i) ? { ...c.look, usual: 2 } : c.look })), rows: rows.length, text: (r, c) => rows[r]?.[c] ?? "", key: (r, c) => typed.key(r, c) };
}

const sumOf = (sheet: Sheet, column: number) => answer(sheet, { measure: { of: "sum", column }, only: [] }).all;

const near = (a: number, b: number): boolean => Math.abs(a - b) < 0.005 + Math.abs(b) * 1e-9;

export function readTable(head: readonly string[], body: readonly (readonly string[])[], { above = "", day = dayFirst() }: { /** The line of the note over the table. */ above?: string; day?: boolean } = {}): NoteTable {
  const names = head.map(cellWords), all = body.map((r) => names.map((_, c) => cellWords(r[c] ?? "")));
  const filled = all.flatMap((r, i) => (r.some(Boolean) ? [i] : [])), last = filled.at(-1) ?? -1, end = all[last] ?? [];
  const label = end.find(Boolean) ?? "", kept = isAnswerLine(above) || (filled.length > 1 && label === TOGETHER);
  const build = (at: readonly number[]) => sheetOf(names, at.map((i) => all[i] ?? []), day);
  const adding = (s: Sheet) => s.columns.flatMap((c, i) => (c.kind === "number" && c.adds && !c.look.percent && !NO_TOTAL.test(c.name) ? [i] : []));

  if (kept) {
    let n = filled.length;
    while (n > 1 && UNDER.test(all[filled[n - 1] ?? 0]?.[0] ?? "")) n--;
    return { sheet: build(filled.slice(0, n)), at: filled.slice(0, n), own: filled.slice(n), sums: names.map(() => null), off: "", kept };
  }
  let own: readonly number[] = [], at: readonly number[] = filled, off = "";
  if (filled.length > 2 || (filled.length > 1 && TOTAL.test(label))) {
    const over = filled.slice(0, -1), sheet = build(over), whole = build(filled), columns = adding(sheet).filter((c) => end[c]);
    // Its cell of totals, read by the column's own rules.
    const wrong = columns.filter((c) => { const said = whole.key(filled.length - 1, c), sum = sumOf(sheet, c).value; return said !== null && sum !== null && !near(said, sum); });
    // No name, and every figure is what the ones over it make.
    const nameless = !end[0] && columns.length > 0 && over.length > 1 && wrong.length === 0 && end.every((s, c) => !s || columns.includes(c));
    if (TOTAL.test(label) || nameless) {
      own = [last]; at = over;
      if (TOTAL.test(label) && over.length) off = wrong.slice(0, 2).map((c) => `${sheet.columns[c]?.name} adds up to ${sumOf(sheet, c).shown}, not ${end[c]}.`).join(" ");
    }
  }
  const sheet = build(at), sums = names.map((): string | null => null);
  if (!own.length && at.length > 1) for (const c of adding(sheet)) { const { value, shown } = sumOf(sheet, c); if (value !== null) sums[c] = shown; }
  return { sheet, at, own, sums, off, kept };
}

/** How many cells of a column its total leaves out, said plainly; "" for none. */
export function leftOut(sheet: Sheet, column: number): string {
  let n = 0;
  for (let r = 0; r < sheet.rows; r++) if (sheet.key(r, column) === null) n++;
  return n ? `Adds up the ${sheet.rows - n} of ${sheet.rows} rows that have a number here` : "";
}
