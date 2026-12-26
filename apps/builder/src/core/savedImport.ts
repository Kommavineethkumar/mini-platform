// Bringing a spreadsheet into Saved data (core/savedData.ts): which column goes where, and what will happen, before anything does.
// The file is read by core/sheet, columns are matched and cells made into values by `cellReader`, and each row is checked by
// `rowTaker`, all as in the Records window of a made app (core/app/recordsPanel.ts), whose steps these are.
// Nothing is saved here: what comes out is a list of moves. Pure: no DOM, no Preact.
import { cellReader, type Goes, rowTaker, type RowProblem, type Taken, type WordMeans } from "./app/bring";
import { type AppRecord, type Move, RECORD_LIMITS, type TableField, type TableSpec } from "./app/records";
import { type Book, columnReader, type Sheet, type SheetColumn, SHEET_LIMITS, type SheetTable } from "./sheet";
import { label, num, type Rows, tools } from "./savedData";

const columns = columnReader(typeof navigator === "undefined" ? "en-GB" : navigator.language);
const cells = cellReader(tools, columns);
export const wordOf = cells.wordOf;

export interface Job {
  from: string;
  book: Book;
  which: number;
  sheet: Sheet;
  t: TableSpec;
  read: SheetTable;
  cols: SheetColumn[];
  /** The field each column goes to. Null: it is left out. */
  map: (string | null)[];
  order?: "day" | "month";
  /** What unknown words of a field mean, by field and word; for a link one answer for all, under "". */
  words: ReadonlyMap<string, ReadonlyMap<string, WordMeans>>;
  /** What happens to rows that are here already. */
  found: "skip" | "update" | "all";
}
export interface ImportPlan extends Taken {
  moves: Move[];
  /** Values that do not fit and are left empty or cut; the row still comes in. */
  loose: RowProblem[];
  /** Rows about a record that is here already. */
  here: number;
  unknown: { field: TableField; table?: TableSpec; words: { word: string; times: number; near?: string }[] }[];
}

/** Opens on the first sheet with something in it: the first is often a cover. */
export async function firstSheet(book: Book): Promise<{ which: number; sheet: Sheet }> {
  for (let which = 0; which < book.names.length; which++) {
    const sheet = await book.sheet(which);
    if (sheet.rows.length > 0) return { which, sheet };
  }
  throw new Error("There is nothing in this spreadsheet.");
}

export function layOut(j: { from: string; book: Book; which: number; sheet: Sheet; t: TableSpec; named?: number }): Job {
  const read = columns.table(j.sheet, j.named);
  const cols = columns.columns(read);
  return { from: j.from, book: j.book, which: j.which, sheet: j.sheet, t: j.t, read, cols, map: cells.guess(j.t, cols), words: new Map(), found: "skip" };
}
/** The list whose fields the columns look most like, or `t` when none is clearly better. */
export function likelyTable(sheet: Sheet, tables: readonly TableSpec[], t: TableSpec): TableSpec {
  const cols = columns.columns(columns.table(sheet));
  const fits = (x: TableSpec) => { const map = cells.guess(x, cols); return map.filter(Boolean).length - x.fields.filter((f) => f.required && !map.includes(f.name)).length; };
  return tables.reduce((a, b) => (fits(b) > fits(a) + 1 ? b : a), t);
}

const joins = (f: TableField | undefined) => f?.type === "text" || f?.type === "long";
/** Puts column `at` into `name`. Two columns make one text; anything else comes from one column. */
export const mapped = (j: Job, at: number, name: string | null): Job =>
  ({ ...j, map: j.map.map((had, i) => (i === at ? name : name && had === name && !joins(j.t.fields.find((f) => f.name === name)) ? null : had)) });
export const meaning = (j: Job, field: string, word: string, means: WordMeans): Job =>
  ({ ...j, words: new Map([...j.words, [field, new Map([...(j.words.get(field) ?? []), [word, means]])]]) });
/** Dates in figures that could be read both ways. */
export const bothWays = (j: Job) => j.cols.some((c, i) => c.assumed && /^date/.test(j.t.fields.find((f) => f.name === j.map[i])?.type ?? ""));
export const orderOf = (j: Job): "day" | "month" => j.order ?? j.cols.find((c) => c.assumed)?.order ?? "day";

/** Why it cannot go on, or "". */
export function whyNot(j: Job): string {
  const rows = j.read.rows.length;
  if (j.sheet.more || rows > SHEET_LIMITS.rows) return `This sheet has more than ${num(SHEET_LIMITS.rows)} rows. Split it into smaller ones, and bring them in one after the other.`;
  if (rows === 0) return "There are no rows under the names of the columns.";
  const missing = j.t.fields.filter((f) => f.required && f.type !== "choice" && f.type !== "yesno" && !j.map.includes(f.name));
  if (missing.length > 0) return `Choose the column with the ${tools.or(missing.map((f) => tools.say(f))).replace(" or ", " and the ")} of each ${j.t.one}.`;
  return j.map.some(Boolean) ? "" : "Choose where at least one column goes.";
}

const said = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** Whether a record of `t` can be made from its name alone. */
export const fromName = (t: TableSpec) => t.fields.some((f) => f.name === t.title && joins(f)) && !t.fields.some((f) => f.required && f.name !== t.title && f.type !== "choice" && f.type !== "yesno");

/** Works everything out without saving anything. It lets the page breathe, so many rows do not freeze it. */
export async function planImport(given: Job, tables: readonly TableSpec[], rows: Rows, breathe: () => Promise<void> = () => new Promise((r) => setTimeout(r, 0))): Promise<{ job: Job; plan: ImportPlan }> {
  let j = given;
  const { t } = j;
  const rowsOf = (name: string) => rows.get(name) ?? [];
  const goes: Goes[] = cells.goes(t, j.map);
  const by = goes.find((g) => g.field.name === t.title && ["text", "long", "email", "url", "number"].includes(g.field.type));
  const taker = rowTaker(tools, tables, t, rowsOf, { limit: RECORD_LIMITS.rows, whole: true, ...(by && j.found !== "all" ? { match: t.title, found: j.found } : {}) });
  const loose: RowProblem[] = [];
  const late: RowProblem[] = [];
  const unknown: ImportPlan["unknown"] = [];
  const strange = new Map<string, Set<string>>();
  const link = new Map<string, Map<string, AppRecord | null>>();
  for (const g of goes) {
    const f = g.field;
    if (f.type !== "choice" && f.type !== "link") continue;
    const spec = tables.find((o) => o.name === f.table);
    const options = new Set((f.options ?? []).map(wordOf));
    const known = (word: string): boolean => {
      if (f.type === "choice") return options.has(wordOf(word));
      // Several of that name: there is one, and which is said by row.
      try { return !!taker.linked(f, word); } catch (e) { return /^Several/.test(said(e)); }
    };
    const words = cells.unknown(g, j.read.rows, known);
    strange.set(f.name, new Set(words.map((w) => wordOf(w.word))));
    if (words.length > 0) unknown.push({ field: f, ...(spec ? { table: spec } : {}), words });
    if (!spec) {
      // "Won deal" is very likely Won: it is chosen on the screen, where the person can change it.
      for (const w of words) if (w.near && !j.words.get(f.name)?.has(wordOf(w.word))) j = meaning(j, f.name, wordOf(w.word), { option: w.near });
      continue;
    }
    const add = fromName(spec) && "add" in (j.words.get(f.name)?.get("") ?? { add: true });
    const made = new Map<string, AppRecord | null>();
    for (const w of words) {
      let r: AppRecord | null = null;
      if (add) try { r = taker.link(spec, { [spec.title]: w.word }); } catch { r = null; }
      made.set(wordOf(w.word), r);
    }
    link.set(f.name, made);
  }
  const comma = goes.map((g) => columns.usesComma(j.read.rows.slice(0, 1000).map((r) => cells.cellOf(g, r))));
  const orders = goes.map((g) => {
    const c = j.cols[g.columns[0] ?? 0];
    return c?.assumed ? orderOf(j) : (columns.dateOrder(j.read.rows.map((r) => cells.cellOf(g, r)))?.order ?? "day");
  });
  const names = new Set(by ? rowsOf(t.name).map((r) => String(r[t.title] ?? "").trim().toLowerCase()) : []);
  let here = 0;
  for (let i = 0; i < j.read.rows.length; i++) {
    if (i % 300 === 299) await breathe();
    const row = j.read.rows[i] ?? [];
    const at = j.read.at[i] ?? i + 1;
    const values: Record<string, unknown> = {};
    let fits = true;
    goes.forEach((g, k) => {
      const f = g.field;
      let cell = cells.cellOf(g, row);
      if (!cell.trim()) return;
      const word = wordOf(cell);
      try {
        if (f.type === "choice") {
          const own = (f.options ?? []).find((o) => wordOf(o) === word);
          const means = j.words.get(f.name)?.get(word);
          const option = own ?? (means && "option" in means ? means.option : undefined);
          if (option !== undefined) values[f.name] = option;
          return;
        }
        if (f.type === "link") {
          const r = link.get(f.name)?.get(word);
          if (r) values[f.name] = r.id;
          else if (!strange.get(f.name)?.has(word)) values[f.name] = taker.linked(f, cell).id;
          else if (f.required) throw new Error(`There is no "${cell.slice(0, 40)}" to link to.`);
          return;
        }
        const most = f.type === "long" ? RECORD_LIMITS.long : RECORD_LIMITS.text;
        if (f.type !== "list" && cell.length > most) {
          loose.push({ row: at, message: `The ${tools.say(f)} is cut to ${num(most)} characters.` });
          cell = cell.slice(0, most);
        }
        values[f.name] = cells.value(f, cell, { order: orders[k] ?? "day", comma: comma[k] ?? false });
      } catch (e) {
        if (f.required) { fits = false; late.push({ row: at, message: said(e) }); }
        else loose.push({ row: at, message: `${label(f)}: ${said(e)}` });
      }
    });
    if (!fits) continue;
    if (by && names.has(String(values[t.title] ?? "").trim().toLowerCase())) here++;
    taker.take(at, values);
  }
  const out = taker.done();
  const were = new Map(out.updated.map((u) => [u.to, u.from]));
  const moves = out.put.flatMap((x) => x.records.map((to): Move => ({ table: x.table, from: were.get(to) ?? null, to })));
  return { job: j, plan: { ...out, moves, problems: [...late, ...out.problems].sort((a, b) => a.row - b.row), loose, here, unknown } };
}
