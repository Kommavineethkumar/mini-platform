// What a summary is of: the columns down, the one across, the figures, and how the lines stand. Read from what is kept of the view
// (../look.ts) and checked against the sheet, or found for a table nobody chose anything for yet. The reckoning is `cross` of the
// shared package. Pure.
import type { Every, Measure, Sheet } from "@mini/tables";
import { type By, canMeasure, canPart, type Cross, type CrossFigure, type CrossLine, everyFor, MOST_ACROSS, type PartOf, spread, starters } from "@mini/tables/ask";
import { figureTitle } from "@mini/tables/view";
import { type Choices, colOf, refOf } from "../look";

export const MOST_FIGURES = 4;
/** What the lines are ordered by: their own names, or one column of figures (`across` null: the total). */
export interface Sort { name?: true; across?: string | null; figure?: number; down: boolean }
/** Which groups of the first column are closed: all or none of them, but for these. */
export interface Folded { all: boolean; but: readonly string[] }
export interface Asked { rows: By[]; across?: By; figures: CrossFigure[]; sort: Sort | null; folded: Folded; shade: boolean }

export const STEPS: { value: Every; label: string }[] = [{ value: "day", label: "Day" }, { value: "week", label: "Week" }, { value: "month", label: "Month" }, { value: "quarter", label: "Quarter" }, { value: "year", label: "Year" }, { value: "weekday", label: "Day of the week" }];
const OPS = ["sum", "average", "lowest", "highest", "different"] as const;
export type Op = (typeof OPS)[number];
export const PARTS: { value: PartOf | "none"; label: string }[] = [{ value: "none", label: "The figure itself" }, { value: "all", label: "Part of everything" }, { value: "row", label: "Part of its row" }, { value: "column", label: "Part of its column" }];
export const opsOf = (sheet: Sheet, col: number): Op[] => OPS.filter((of) => canMeasure(sheet.columns[col], of));
export const opName = (sheet: Sheet, col: number, op: Op): string => { const day = sheet.columns[col].kind === "date"; return { sum: "Added up", average: "Average", lowest: day ? "Earliest" : "Lowest", highest: day ? "Latest" : "Highest", different: "Different values" }[op]; };

/** More different values than this in as many rows is a list of the rows, not a summary of them. */
const ALL_DIFFERENT = 12;
/** Columns whose values put rows together: not notes, names met once, or a column with nothing in it. */
export const canGroup = (sheet: Sheet, col: number): boolean => { const { different, filled } = spread(sheet, col), c = sheet.columns[col]; return filled > 0 && (c.kind === "date" || (c.kind === "number" && (c.adds || c.look.percent)) || different < filled || filled <= ALL_DIFFERENT); };
/** And those with few enough of them to stand side by side. */
export const canCrossBy = (sheet: Sheet, col: number): boolean => { const c = sheet.columns[col]; return canGroup(sheet, col) && (c.kind === "date" || (c.kind === "number" && (c.adds || c.look.percent)) || spread(sheet, col).different <= MOST_ACROSS); };
/** `only`, but never an empty list, and what is chosen stays in it. */
export const columnsThat = (sheet: Sheet, may: (sheet: Sheet, col: number) => boolean, out: readonly number[], keep = -1): number[] => {
  const all = sheet.columns.map((_, i) => i).filter((c) => !out.includes(c));
  return all.filter((c) => c === keep || may(sheet, c));
};

const everyRow = (sheet: Sheet): number[] => Array.from({ length: sheet.rows }, (_, r) => r);
/** A column as something to go by; a column of dates by a step that gives a person something to look at. */
export const byOf = (sheet: Sheet, column: number, every?: Every): By => (sheet.columns[column]?.kind === "date" ? { column, every: every ?? everyFor(sheet, column, everyRow(sheet)) } : { column });

/** A summary that says something about this table, from the questions worth asking of it (starters.ts): what was spent on each kind, month by month. */
export function found(sheet: Sheet): Pick<Asked, "rows" | "across" | "figures"> {
  const asked = starters(sheet), by = [...new Set(asked.flatMap((q) => (q.by ? [q.by.column] : [])))], when = by.find((c) => sheet.columns[c].kind === "date"), kinds = by.filter((c) => c !== when);
  const measure = asked.find((q) => q.by && q.measure.of !== "rows")?.measure ?? { of: "rows" };
  const down = kinds[0] ?? when ?? columnsThat(sheet, canGroup, [])[0] ?? 0, over = kinds[0] === undefined ? undefined : when ?? kinds.slice(1).find((c) => spread(sheet, c).different <= ALL_DIFFERENT);
  return { rows: [byOf(sheet, down)], ...(over === undefined ? {} : { across: byOf(sheet, over) }), figures: [{ measure }] };
}

const rec = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const readBy = (sheet: Sheet, raw: unknown): By | null => { const column = colOf(sheet, raw), every = STEPS.find((s) => s.value === rec(raw).every)?.value; return column < 0 ? null : byOf(sheet, column, every); };
const readFigure = (sheet: Sheet, raw: unknown): CrossFigure | null => {
  const f = rec(raw), column = colOf(sheet, f.on), measure: Measure | null = f.of === "rows" ? { of: "rows" } : column >= 0 && opsOf(sheet, column).includes(f.of as Op) ? { of: f.of as Op, column } : null, part = f.part === "all" || f.part === "row" || f.part === "column" ? f.part : undefined;
  return measure && { measure, ...(part && canPart(measure) ? { part } : {}) };
};
const words = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

/** What was chosen, as far as it fits the sheet; the rest as found. */
export function readAsked(sheet: Sheet, set: Choices, start: Pick<Asked, "rows" | "across" | "figures">): Asked {
  const some = <T,>(raw: unknown, read: (v: unknown) => T | null): T[] => (Array.isArray(raw) ? raw.map(read).filter((x): x is T & {} => x !== null) : []);
  const chosen = some(set.rows, (r) => readBy(sheet, r)).filter((b, i, all) => all.findIndex((x) => x.column === b.column) === i).slice(0, 2), rows = chosen.length ? chosen : start.rows, free = (b?: By | null): By | undefined => (b && !rows.some((r) => r.column === b.column) ? b : undefined);
  const across = set.across === null ? undefined : free(readBy(sheet, set.across)) ?? (set.rows ? undefined : free(start.across)), figures = some(set.show, (f) => readFigure(sheet, f)).slice(0, MOST_FIGURES);
  const s = rec(set.sort), f = rec(set.folded);
  const sort: Sort | null = !Object.keys(s).length ? null : s.name === true ? { name: true, down: s.down === true } : { across: typeof s.across === "string" ? s.across : null, figure: typeof s.figure === "number" ? s.figure : 0, down: s.down !== false };
  return { rows, ...(across ? { across } : {}), figures: figures.length ? figures : start.figures, sort, folded: { all: f.all === true, but: words(f.but) }, shade: set.shade === true };
}
/** The columns and figures as they are kept: all of them once one was changed, so that what was found cannot move under the person. */
export function pack(sheet: Sheet, a: Pick<Asked, "rows" | "across" | "figures">): Record<string, unknown> {
  const by = (b: By) => ({ ...refOf(sheet, b.column), ...(b.every ? { every: b.every } : {}) });
  return { rows: a.rows.map(by), across: a.across ? by(a.across) : null, show: a.figures.map(({ measure: m, part }) => ({ of: m.of, ...(m.of === "rows" ? {} : { on: refOf(sheet, m.column) }), ...(part ? { part } : {}) })) };
}

const STEP_WORDS: Record<Every, string> = { day: "by day", week: "by week", month: "by month", quarter: "by quarter", year: "by year", weekday: "by day of the week" };
export const byName = (sheet: Sheet, b: By): string => `${sheet.columns[b.column]?.name ?? ""}${b.every ? ` ${STEP_WORDS[b.every]}` : ""}`;
export const figureName = (sheet: Sheet, f: CrossFigure): string => `${figureTitle(sheet, f.measure)}${f.part ? `, ${PARTS.find((p) => p.value === f.part)?.label.toLowerCase()}` : ""}`;
/** "Amount added up by Category, across Date by month". */
export const titleOf = (sheet: Sheet, a: Pick<Asked, "rows" | "across" | "figures">): string => `${a.figures.map((f) => figureName(sheet, f)).join(" and ")} for each ${a.rows.map((b) => byName(sheet, b)).join(" and ")}${a.across ? `, across ${byName(sheet, a.across)}` : ""}`;

/** A column of figures: one figure of one column across, or of the total at the side (`c` -1). */
export interface Col { c: number; figure: number }
export const colsIn = (x: Cross): Col[] => [...(x.ask.across ? x.across : []), -1].flatMap((c) => x.ask.figures.map((_, figure) => ({ c, figure })));

export interface Shown { line: CrossLine; /** Whether its own lines stand under it; left out where it has none. */ open?: boolean }
export const isOpen = (f: Folded, label: string): boolean => f.all === f.but.includes(label);
/** The lines as they stand: in the order asked for, without those of a closed group. */
export function linesOf(x: Cross, { sort, folded }: Pick<Asked, "sort" | "folded">): Shown[] {
  const c = sort && !sort.name && typeof sort.across === "string" ? x.across.find((i) => x.acrossLabel(i) === sort.across) : -1, two = x.ask.rows.length > 1;
  const figure = sort?.figure ?? 0, put = (list: readonly CrossLine[]): readonly CrossLine[] => {
    if (!sort || c === undefined || (!sort.name && !x.ask.figures[figure])) return list;
    const way = sort.down ? -1 : 1;
    if (sort.name) return [...list].sort((a, b) => (x.kind(a) && x.kind(b) ? way * x.own(a, b) : x.own(a, b)));
    // What has no figure stays at the end, whichever way round.
    const by = new Map(list.map((l) => { const cell = x.cell(l, c, figure); return [l, cell.n ? cell.part ?? cell.value : null] as const; }));
    return [...list].sort((a, b) => { const v = by.get(a) ?? null, w = by.get(b) ?? null; return v === null || w === null ? (v === null ? 1 : 0) - (w === null ? 1 : 0) || x.own(a, b) : way * (v - w) || x.own(a, b); });
  };
  return put(x.first).flatMap((line): Shown[] => { if (!two || !line.n) return [{ line }]; const open = isOpen(folded, line.label); return [{ line, open }, ...(open ? put(x.within(line.a)).map((l) => ({ line: l })) : [])]; });
}

/** How deep a cell is shaded, 0 to 6, by its size among the cells it stands with; below nought it is minus that. Totals are not shaded. */
export function shades(x: Cross): (line: CrossLine, col: Col) => number {
  const leaf = x.ask.rows.length > 1, most = x.ask.figures.map(() => 0), over = x.ask.across ? x.across : [-1], size = (l: CrossLine, c: number, f: number): number => { const v = x.cell(l, c, f); return v.n ? v.part ?? v.value ?? 0 : 0; };
  for (const l of x.first) for (const line of leaf ? x.within(l.a) : [l]) for (const c of over) for (const f of most.keys()) most[f] = Math.max(most[f], Math.abs(size(line, c, f)));
  return (line, { c, figure }) => {
    if ((leaf && line.b < 0) || line.a < 0 || (x.ask.across && c < 0) || !most[figure]) return 0;
    const v = size(line, c, figure);
    return v ? Math.sign(v) * Math.max(1, Math.ceil((Math.abs(v) / most[figure]) * 6)) : 0;
  };
}

/** What was found for a sheet stays while its file is open and its columns are the same: a cell that changes must not turn the summary round. */
const starts = new WeakMap<object, Map<number, { for: string; is: ReturnType<typeof found> }>>();
export function startOn(file: object, at: number, sheet: Sheet): ReturnType<typeof found> {
  const names = JSON.stringify(sheet.columns.map((c) => [c.name, c.kind])), of = starts.get(file) ?? new Map(), had = of.get(at);
  if (had?.for === names) return had.is;
  const is = found(sheet);
  of.set(at, { for: names, is });
  starts.set(file, of);
  return is;
}
