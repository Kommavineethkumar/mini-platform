// "Make an app from a spreadsheet" (docs/design/builder-from-sheet.md): what a sheet's columns become, and its rows as records of the
// app that is made. The columns are read by core/sheet and a cell becomes a value by the reader of the Records window
// (core/app/bring.ts), so both understand a sheet the same way. No model takes part.
// Pure: no DOM, no Preact.
import { cellReader } from "./app/bring";
import { RECORD_LIMITS, recordTools, tablesOf, type TableField } from "./app/records";
import { MAX_NAME } from "./draftCreate";
import { type OwnApp, type OwnField, type OwnType, inOrder, isStatus, namesPeople, ownFields, ownOption, plural } from "./ready/own";
import { columnReader, inferColumns, readSheetText, type Sheet, type SheetColumn, type SheetTable, sheetTable } from "./sheet";

/** What a column can be, in the words of the confirm step. "Date and time" is offered only where one was found. */
export type ColumnKind = Exclude<OwnType, "list" | "file" | "files" | "record">;
export const KIND_WORDS: Readonly<Record<ColumnKind, string>> = {
  text: "Text", number: "Number", date: "Date", choice: "Choice", yesno: "Yes or no", email: "Email", url: "Link", long: "Long text", datetime: "Date and time",
};

export interface PlanColumn {
  label: string;
  /** What was found in it. */
  found: SheetColumn;
  /** What it becomes; null: it is left out. */
  kind: ColumnKind | null;
  /** The words the person set for this choice where the table came from, in their order. */
  words?: readonly string[];
}

export interface SheetPlan {
  name: string;
  one: string;
  /** Many of them, when the sheet's own name says it. */
  many?: string;
  columns: PlanColumn[];
  table: SheetTable;
  /** Whether the first row holds the names was a guess that could be wrong. */
  unsure: boolean;
  /** The sheet had more rows, or more columns, than Mini reads. */
  more?: true;
  wide?: true;
  /** How many rows there are where the table came from, when only the first ones came (core/seedSheet.ts). `true`: more, and nobody knows how many. */
  of?: number | true;
}

const lang = () => (typeof navigator === "undefined" ? "en-GB" : navigator.language);
const line = (s: string) => s.replace(/\s+/g, " ").trim();
const ASCII = /^[a-z][a-z' -]*$/i;
/** Endings and small letters are changed only for English: "Artikel" is one and many. */
const english = () => /^en\b/i.test(lang());

/** Rows copied from a spreadsheet: two or more lines with the same number of cells between tabs, or null when it is just words.
 * `commas`: rows out of a .csv too, for a paste that is meant as rows and cannot be a sentence for the box. */
export function pastedSheet(text: string, commas = false): Sheet | null {
  if (!(commas ? /[\t,;]/ : /\t/).test(text) || text.length > 5_000_000) return null;
  try {
    const sheet = readSheetText(text);
    const wide = sheet.rows.filter((r) => r.length > 1).length;
    return sheet.rows.length >= 2 && wide >= 2 && wide >= sheet.rows.length * 0.6 ? sheet : null;
  } catch {
    return null;
  }
}

/** Names a spreadsheet program gives by itself. */
const NO_NAME = /^(?:sheet|table|tabelle|feuil(?:le)?|hoja|planilha|foglio|blad|sayfa|лист|book|workbook|untitled|export|data|download|список)\s*\d*$/i;
/** Words that say it is a list, not what is in it. */
const LISTY = /^(?:list|lists|sheet|table|log|tracker|register|overview|data|database|export|copy|final|new|old|all|my|our|the|of|for|and|v\d+|\d+)$/i;

/** "members_2026 (1).csv" as a name for an app: "Members 2026". */
export function nameFrom(file: string, sheet = ""): string {
  const tidy = (s: string) => line(s.replace(/\.(?:xlsx|xlsm|csv|tsv|txt)$/i, "").replace(/[_]+/g, " ").replace(/([a-z])-(?=[a-z])/g, "$1 ").replace(/\s*(?:\(\d+\)|- ?copy|copy)$/i, "").replace(/\s+-\s+(?:sheet|tabelle)\s*\d*$/i, ""));
  const own = tidy(sheet);
  const from = own && !NO_NAME.test(own) ? own : tidy(file);
  const name = NO_NAME.test(from) || !/\p{L}/u.test(from) ? "" : from;
  return (name ? name.charAt(0).toUpperCase() + name.slice(1) : "My list").slice(0, MAX_NAME).trim();
}

/** What one row is called: from the name of the sheet ("Members" is a member), else from the column that names a row. */
export function rowWords(name: string, title: string): { one: string; many?: string } {
  const last = name.split(" ").filter((w) => !LISTY.test(w)).at(-1) ?? "";
  if (/^people$/i.test(last)) return { one: "person", many: "people" };
  if (english() && ASCII.test(last) && /[^s]s$/i.test(last) && last.length > 3) {
    const many = last.toLowerCase();
    return { one: many.replace(/ies$/, "y").replace(/(x|ch|sh|ss)es$/, "$1").replace(/s$/, ""), many };
  }
  const said = line(title.replace(/[^\p{L}\p{N} ]+/gu, " "));
  if (said && said.length <= 24 && !/^(?:column \d+|(?:full |first |last )?name|title|what|description|id|no|nr)$/i.test(said)) {
    const one = line(said.replace(/\bname$/i, ""));
    if (one) return english() && ASCII.test(one) ? { one: one.toLowerCase() } : { one, many: one };
  }
  return { one: "entry" };
}

/** What a sheet could become. `named`: the person's answer to "The first row holds the names". */
export function planSheet(sheet: Sheet, file: string, named?: boolean): SheetPlan {
  const { words, ...plan } = planTable(sheetTable(sheet, named === undefined ? undefined : named ? firstRow(sheet) : -1), file, sheet.name);
  return {
    ...plan,
    // A row of words above rows of words: the first is taken for the names, as nearly every sheet has them, but it could be a row.
    unsure: named !== undefined || plan.table.named < 0 || words,
    ...(sheet.more ? { more: true as const } : {}), ...(sheet.wide ? { wide: true as const } : {}),
  };
}
/** The same for a table whose names are known. `words`: it holds nothing but words. */
export function planTable(table: SheetTable, file: string, sheet = ""): SheetPlan & { words: boolean } {
  const found = inferColumns([table.headers, ...table.rows], lang());
  const columns: PlanColumn[] = found.map((c, i) => ({ label: table.headers[i] ?? c.header, found: c, kind: c.filled === 0 || i >= RECORD_LIMITS.fields ? null : c.type === "choice" && namesPeople(table.headers[i] ?? "") ? "text" : c.type }));
  const name = nameFrom(file, sheet);
  const title = columns.find((c) => c.kind === "text")?.label ?? "";
  const words = found.every((c) => c.type === "text" || c.type === "choice" || c.filled === 0);
  return { name, ...rowWords(name, title), columns, table, unsure: false, words };
}
/** Where the names would be: the first row, or the one a table was found to start with. */
const firstRow = (sheet: Sheet) => Math.max(0, sheetTable(sheet).named);

/** The words of a column: the ones the person set, then the most used first. Null when there are too many for a choice. */
export function wordsOf(plan: SheetPlan, column: number): string[] | null {
  const words = new Map<string, { word: string; times: number }>();
  for (const w of plan.columns[column]?.words ?? []) { const word = ownOption(w); if (word) words.set(word.toLowerCase(), { word, times: Number.POSITIVE_INFINITY }); }
  for (const row of plan.table.rows) {
    const word = ownOption(row[column] ?? "");
    if (!word) continue;
    const had = words.get(word.toLowerCase());
    if (had) had.times++;
    else words.set(word.toLowerCase(), { word, times: 1 });
    // One place is kept for rows that say nothing.
    if (words.size >= RECORD_LIMITS.options) return null;
  }
  if (words.size >= RECORD_LIMITS.options) return null;
  return [...words.values()].sort((a, b) => (a.times === b.times ? 0 : b.times - a.times)).map((w) => w.word);
}
/** The kinds a column can be changed to: a choice needs two words or more, and not too many. */
export function kindsFor(plan: SheetPlan, column: number): ColumnKind[] {
  const words = wordsOf(plan, column);
  const found = plan.columns[column]?.found.type;
  return (Object.keys(KIND_WORDS) as ColumnKind[]).filter((k) => (k === "choice" ? words !== null && words.length > 1 : k !== "datetime" || found === "datetime"));
}

/** What a choice says for a row that says nothing. Without it, such a row would take the first word, which is not true of it. */
export const NOT_SET = "Not set";

/** The app a plan makes (core/ready/own.ts). */
export function appOf(plan: SheetPlan): OwnApp {
  const fields: OwnField[] = kept(plan).map(({ c, at }) => {
    const type = c.kind as ColumnKind;
    if (type !== "choice") return { label: c.label, type, ...(c.found.required ? {} : { required: false }) };
    const words = wordsOf(plan, at) ?? [];
    const status = isStatus(c.label, words);
    return { label: c.label, type, options: [...(c.found.required ? [] : [NOT_SET]), ...(c.words ? words : status ? inOrder(words) : [...words].sort((a, b) => a.localeCompare(b)))] };
  });
  return { name: plan.name, one: plan.one, many: plan.many ?? (english() ? plural(plan.one) : plan.one), fields };
}
const kept = (plan: SheetPlan) => plan.columns.flatMap((c, at) => (c.kind ? [{ c, at }] : [])).slice(0, RECORD_LIMITS.fields);

/** Something about a row that does not come along, for the person. `row` is its number in their spreadsheet. */
export interface RowNote { row: number; message: string }
export interface SheetRows {
  /** Each row as the values of a new record. */
  records: Record<string, unknown>[];
  /** The row each of them has in the spreadsheet. */
  at: number[];
  /** Cells that do not fit what their column is: they are left empty. */
  odd: RowNote[];
}

/** The rows of a plan as records of the app that was written from it. A cell that does not fit is left empty, and said. */
export function rowsOf(plan: SheetPlan): SheetRows {
  const columns = columnReader(lang());
  const { value } = cellReader(recordTools(RECORD_LIMITS), columns);
  const fields = ownFields(appOf(plan).fields);
  const cells = kept(plan).map(({ c, at }, i) => {
    const texts = plan.table.rows.map((r) => r[at] ?? "");
    const field = fields[i] as (typeof fields)[number];
    const options = new Map((field.options ?? []).map((o) => [o.toLowerCase(), o]));
    // A kind the person picked was not looked at yet: how its dates and numbers are written is found here.
    const how = { order: c.found.order ?? columns.dateOrder(texts)?.order ?? ("day" as const), comma: c.found.comma ?? columns.usesComma(texts) };
    return { at, field, how, options };
  });
  const out: SheetRows = { records: [], at: [], odd: [] };
  plan.table.rows.forEach((row, n) => {
    const line = plan.table.at[n] ?? n + 1;
    const record: Record<string, unknown> = {};
    for (const { at, field, how, options } of cells) {
      const cell = row[at] ?? "";
      try {
        const v = field.type === "choice" ? (options.get(ownOption(cell).toLowerCase()) ?? undefined) : value(field as unknown as TableField, cell, how);
        if (v !== undefined) record[field.key] = v;
      } catch (e) {
        out.odd.push({ row: line, message: `${field.label}: ${e instanceof Error ? e.message : String(e)}` });
      }
    }
    if (Object.keys(record).length === 0) return;
    out.records.push(record);
    out.at.push(line);
  });
  return out;
}

/** The table of an app that its rows belong to, by name: a change to the app since may have renamed it or taken fields away. */
export function fitTo(html: string, table: string, records: readonly Record<string, unknown>[]): Record<string, unknown>[] | null {
  const spec = tablesOf(html).find((t) => t.name === table);
  if (!spec) return null;
  const names = new Set(spec.fields.map((f) => f.name));
  // No field begins with "~:": that is what a copy of the app takes along beside them (takeRecords.ts).
  return records.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => names.has(k) || k.startsWith("~:"))));
}

/** What a model is told of a sheet: the names and kinds of its columns, never a word that stands in them. */
export function askWith(ask: string, plan: SheetPlan): string {
  const columns = kept(plan).map(({ c }) => `- ${line(c.label)} (${KIND_WORDS[c.kind as ColumnKind].toLowerCase()})`);
  return `${ask.trim()}\n\nI keep this in a spreadsheet now. One row is one ${line(plan.one)}. Its columns:\n${columns.join("\n")}`;
}
