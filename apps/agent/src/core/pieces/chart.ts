// A chart in an answer. The agent writes a fence called `chart`: a few "name: value" lines and a table of the numbers under them, so it
// can be drawn row by row while it is written, and reads as a table wherever it is not drawn. Nothing in it is run: names are matched
// against the short lists here, cells are read as numbers, and all the rest is text. Pure.
import { readWhen } from "@mini/tables/csv";
import { type Figure, figureOf, kindOf, plainRows, type Rows } from "./table";

export const CHART_FENCE = "chart";
export type ChartType = "bars" | "stacked" | "lines" | "area" | "shares";
export const TYPE_NAMES: Record<ChartType, string> = { bars: "Bars", stacked: "Stacked bars", lines: "Lines", area: "Area", shares: "Shares of the whole" };
const SAID: Record<string, ChartType> = {
  bar: "bars", bars: "bars", column: "bars", columns: "bars", barchart: "bars", horizontalbar: "bars", stacked: "stacked", stackedbar: "stacked", stackedbars: "stacked",
  line: "lines", lines: "lines", linechart: "lines", trend: "lines", area: "area", areas: "area", pie: "shares", donut: "shares", doughnut: "shares", share: "shares", shares: "shares",
};

export interface Unit { before: string; after: string }
export interface Series { name: string; values: readonly (number | null)[]; unit: Unit; decimals: number }
export interface Chart {
  title: string;
  /** What was asked for, or what suits the numbers. */
  type: ChartType;
  /** Where the numbers are from, or what to know about them. */
  note: string;
  /** What the labels are: "Month". */
  over: string;
  labels: readonly string[];
  series: readonly Series[];
  /** The rows as written: for the table view and for a copy. */
  rows: Rows;
}

/** More than this is not drawn, and the piece says so. */
export const MOST_POINTS = 400, MOST_SERIES = 6, MOST_SHARES = 6;
const TITLE = 120, NOTE = 240;
const TOTAL = /^(?:(?:grand|sub|running)[ -]?)?totals?:?$|^(?:sum|all together|overall)$/i;
/** Numbers that count the rows and say nothing of their own. */
const COUNTS = /^(?:#|no\.?|nr\.?|id|rank|place|position)$/i;
const MONTH = /^(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?(?:[ '-]*\d{2,4})?$/i;
const TIME = /^(?:(?:19|20)\d{2}(?:[-/ ]?(?:q[1-4]|\d{1,2}|\d{2,4}))?|q[1-4](?:[ '-]*\d{2,4})?|(?:week|day|year|month|w)\s?\d{1,3}|(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*\.?|\d{1,2}(?::\d{2})?\s?(?:am|pm)|\d{1,2}:\d{2})$/i;
/** Whether the labels follow each other in time, so that a line between them means something. */
export const inTime = (labels: readonly string[]): boolean => labels.length > 1 && labels.every((l) => MONTH.test(l) || TIME.test(l) || !!readWhen(l));

const unitOf = (all: readonly (Figure | null)[]): Unit => {
  const said = all.filter((f): f is Figure => !!f), forms = new Set(said.map((f) => f.form.trim()).filter(Boolean)), one = said.find((f) => f.form.trim());
  return forms.size !== 1 || !one ? { before: "", after: "" } : one.before ? { before: one.form, after: "" } : { before: "", after: one.form };
};
/** Two measures of a different kind have no scale in common, so they are never drawn over each other. */
export const sameUnit = (a: Unit, b: Unit): boolean => a.before.trim() === b.before.trim() && a.after.trim() === b.after.trim();

/** A table as a chart, or null when it holds no numbers worth drawing. */
export function chartOf(given: Rows, o: { title?: string; type?: ChartType; note?: string; unit?: string; /** It was asked for as a chart: one row will do. */ asked?: boolean } = {}): Chart | null {
  const t = plainRows(given);
  if (t.head.length < 2) return null;
  const rows = t.rows.filter((r) => r.some(Boolean) && !TOTAL.test(r[0] ?? "")).slice(0, MOST_POINTS);
  if (rows.length < (o.asked ? 1 : 2)) return null;
  const column = (c: number) => rows.map((r) => r[c] ?? "");
  const kinds = t.head.map((_, c) => kindOf(column(c)));
  // The labels are the first column that is not a number; where all are, the first one: years, sizes, ages.
  let at = kinds.findIndex((k, c) => k !== "number" && column(c).some(Boolean) && (c === 0 || COUNTS.test(t.head[0] ?? "") || kinds[0] === "number"));
  if (at < 0 || (at > 0 && inTime(column(0)))) at = 0;
  const labels = column(at);
  const series = t.head.flatMap((name, c): Series[] => {
    if (c === at || kinds[c] !== "number" || (COUNTS.test(name) && !o.asked)) return [];
    const figures = column(c).map(figureOf), unit = unitOf(figures);
    const own = o.unit && !unit.before && !unit.after ? (/^[^\w\s%°]{1,3}$/.test(o.unit) ? { before: o.unit, after: "" } : { before: "", after: /^[%°]/.test(o.unit) ? o.unit : ` ${o.unit}` }) : unit;
    return [{ name: name || `Column ${c + 1}`, values: figures.map((f) => f?.n ?? null), unit: own, decimals: Math.min(4, Math.max(0, ...figures.map((f) => f?.decimals ?? 0))) }];
  });
  if (!series.some((s) => s.values.some((n) => n !== null))) return null;
  const chart: Chart = { title: (o.title ?? "").slice(0, TITLE), type: "bars", note: (o.note ?? "").slice(0, NOTE), over: t.head[at] ?? "", labels, series, rows: t };
  const can = typesFor(chart);
  return { ...chart, type: o.type && can.includes(o.type) ? o.type : inTime(labels) && labels.length > 3 ? "lines" : "bars" };
}

/** The ways these numbers can honestly be drawn: parts of a whole need numbers that add up to one, and a line needs more than one point. */
export function typesFor(c: Pick<Chart, "labels" | "series">): ChartType[] {
  const first = c.series[0], alike = c.series.filter((s) => first && sameUnit(s.unit, first.unit)), whole = (all: readonly Series[]) => all.every((s) => s.values.every((n) => n === null || n >= 0));
  const some = !!first && first.values.filter((n) => (n ?? 0) > 0).length > 1;
  return ["bars", ...(alike.length > 1 && whole(alike) ? ["stacked" as const] : []), ...(c.labels.length > 1 ? ["lines" as const, ...(whole(alike) ? ["area" as const] : [])] : []), ...(first && some && whole([first]) && c.labels.length <= 24 ? ["shares" as const] : [])];
}

// ---------------------------------------------------------------- the fence

const NAMED = /^\s*(title|type|unit|note|source)\s*:\s*(.*)$/i;
const RULE = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;
/** The cells of a row, with a bar behind a backslash left in its cell. */
const cellsOf = (line: string): string[] => line.trim().replace(/^\||(?<!\\)\|$/g, "").split(/(?<!\\)\|/).map((s) => s.replaceAll("\\|", "|").trim());
const clean = (s: string): string => plainRows({ head: [s], rows: [] }).head[0] ?? "";

export interface Asked { title: string; chart: Chart | null; /** The rows that are here, also when they hold no numbers to draw. */ rows: Rows | null; /** Not all of it is here yet. */ open: boolean }
/**
 * What a `chart` fence asks for. `closed` false: it is still being written, and a last line that may go on is left out. No chart: there is
 * no row to draw yet, or there never was one that could be drawn; the text is then shown as it is.
 */
export function readChart(code: string, closed: boolean): Asked {
  const lines = code.slice(0, 60_000).split("\n");
  // A row is whole once its last bar stands.
  const last = closed ? "" : lines.pop() ?? "", columns = lines.find((l) => l.includes("|"));
  if (columns && /\|\s*$/.test(last) && cellsOf(last).length === cellsOf(columns).length) lines.push(last);
  let title = "", type: ChartType | undefined, unit = "", note = "";
  const table: string[][] = [];
  for (const line of lines) {
    const named = table.length ? null : NAMED.exec(line);
    if (named) {
      const value = clean(named[2] ?? "");
      switch (named[1]?.toLowerCase()) {
        case "title": title = value.slice(0, TITLE); break;
        case "type": type = SAID[value.toLowerCase().replace(/[^a-z]/g, "").replace(/(?<=.)charts?$/, "")]; break;
        case "unit": unit = value.slice(0, 12); break;
        default: note = named[1]?.toLowerCase() === "source" ? `Source: ${value}` : value;
      }
    } else if (line.includes("|") && !RULE.test(line)) table.push(cellsOf(line));
  }
  const [head, ...rows] = table;
  return { title, open: !closed, rows: head && rows.length ? { head, rows } : null, chart: head && rows.length ? chartOf({ head, rows }, { title, note, asked: true, ...(type ? { type } : {}), ...(unit ? { unit } : {}) }) : null };
}

/** For the agent's own instructions: when to draw, and how it is written. */
export const CHART_GUIDE = [
  "- To compare three or more things on the same points, use a Markdown table: the person can sort, filter and save it. When numbers are easier seen than read (a change over time, sizes side by side, parts of a whole), draw them with a chart block, labels in the first column and one column a series (at most 6, in one unit). type is bar, stacked, line, area or pie; type, unit and source may be left out:",
  "```chart",
  "title: Rain by month",
  "type: bar",
  "unit: mm",
  "| Month | 2025 | 2026 |",
  "| --- | --- | --- |",
  "| Jan | 48 | 61 |",
  "```",
  "  Only numbers you were given or have read, never made-up ones. Say in a sentence what it shows, and do not repeat the numbers. Two or three numbers need no chart.",
];
