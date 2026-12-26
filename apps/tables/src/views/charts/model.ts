// What a chart is: a question as data (the same shape an answer is worked out from), how it is drawn, and its size. Here is what fits a
// table, the first charts picked from its columns, and the form a chart is kept in: columns by name (look.ts), so it follows renames. Pure.
import type { Every, Measure, Question, Sheet } from "@mini/tables";
import { answer, canBeLatest, canMeasure, everyFor, fits, keep, keysOf, NUMBER, once, orderWords, sayFilter, starters, wordsOf } from "@mini/tables/ask";
import { type Choices, colOf, type Ref, refOf } from "../look";

/** "bars" stand, "lying" ones lie, "dots" are one for each row, "figure" is one big number. */
export type Kind = "bars" | "lying" | "line" | "area" | "donut" | "dots" | "figure";
export type Tall = 0 | 1 | 2;
export interface Chart {
  id: string; kind: Kind; q: Question;
  /** A second column: one answer for each of its values. */
  split?: number;
  /** The parts of a split stand beside each other. Left out: one on the other, where they add up. */
  beside?: boolean;
  dots?: { x: number; y: number };
  /** Left out: named after what it shows. */
  name?: string;
  half?: boolean; tall?: Tall;
  /** Every row, whatever Find and the conditions leave in the table. */
  all?: boolean;
}
export const KINDS: readonly { id: Kind; name: string }[] = [{ id: "bars", name: "Columns" }, { id: "lying", name: "Bars" }, { id: "line", name: "Line" }, { id: "area", name: "Area" }, { id: "donut", name: "Donut" }, { id: "dots", name: "Dots" }, { id: "figure", name: "Figure" }];
/** A ring of more parts than this can't be read. */
export const MOST_PARTS = 6;
/** Values of a split with a colour of their own; the others are one more, "Everything else". */
export const MOST_SERIES = 5;
const MOST_SPLIT = 400, LINE_FROM = 25, FEW = 6;

// ---------------------------------------------------------------------------------------------- what fits
/** Parts that are put on one another have to add up to something. */
export const stacks = (m: Measure): boolean => m.of === "rows" || m.of === "sum";
/** The numbers of a table that a figure can be made of. */
export const numbers = (sheet: Sheet): number[] => sheet.columns.flatMap((c, i) => (c.kind === "number" && canMeasure(c, "average") ? [i] : []));
export const dated = (sheet: Sheet): number[] => sheet.columns.flatMap((c, i) => (c.kind === "date" && holds(sheet, i) ? [i] : []));
const holds = (sheet: Sheet, col: number): boolean => once(sheet, `holds:${col}`, () => keysOf(sheet, col).state.includes(NUMBER));
const different = (sheet: Sheet, col: number): number => wordsOf(sheet, col).counts.filter((n, i) => i > 0 && n > 0).length;
/** Columns worth a bar for each value: not one where every row says something else, nor one that always says the same. */
export const groupable = (sheet: Sheet): number[] => once(sheet, "charts:by", () => sheet.columns.flatMap((c, i) => {
  if (c.kind !== "text") return holds(sheet, i) ? [i] : [];
  const n = different(sheet, i), filled = sheet.rows - (wordsOf(sheet, i).counts[0] ?? 0);
  return n > 0 && (n < filled || sheet.rows <= 12) ? [i] : [];
}));
/** Looks at this one column only: it is asked at every change of a cell. */
const canSplit = (sheet: Sheet, c: number, by?: number): boolean => c !== by && (sheet.columns[c]?.kind === "text" || sheet.columns[c]?.kind === "yesno") && different(sheet, c) > 1 && different(sheet, c) <= MOST_SPLIT;
export const splittable = (sheet: Sheet, by?: number): number[] => groupable(sheet).filter((c) => canSplit(sheet, c, by));
/** Whether the groups run on, so that a line between them says something. */
export const runs = (sheet: Sheet, by: Question["by"]): boolean => { const c = by && sheet.columns[by.column]; return !!c && by.every !== "weekday" && (c.kind === "date" || c.kind === "number" || canBeLatest(sheet, by)); };
export function kindsFor(sheet: Sheet, c: Chart): Kind[] {
  const by = c.q.by ?? groupable(sheet).map((column) => ({ column }))[0];
  return KINDS.map((k) => k.id).filter((k) => k === "figure" || (k === "dots" ? numbers(sheet).length > 1 : !!by && (k === "bars" || k === "lying" || (k === "donut" ? stacks(c.q.measure) : runs(sheet, by)))));
}
export const measuresFor = (sheet: Sheet, col: number): Exclude<Measure["of"], "rows">[] => (["sum", "average", "middle", "lowest", "highest"] as const).filter((of) => canMeasure(sheet.columns[col], of));

/** The same chart with every part of it fitting the others: what a change of one choice leaves of the rest. */
export function mend(sheet: Sheet, chart: Chart): Chart {
  const { first: _f, mark: _m, mean: _n, share: _s, ...rest } = chart.q, c: Chart = { ...chart, q: rest }, q = c.q;
  if (c.kind === "dots") {
    const all = numbers(sheet), dates = dated(sheet);
    if (all.length > 1) {
      const y = c.dots && all.includes(c.dots.y) ? c.dots.y : all[0], x = c.dots && c.dots.x !== y && (all.includes(c.dots.x) || dates.includes(c.dots.x)) ? c.dots.x : all.find((i) => i !== y) as number;
      return { ...c, dots: { x, y }, split: c.split !== undefined && canSplit(sheet, c.split) ? c.split : undefined };
    }
    c.kind = "bars";
  }
  if (c.kind === "figure") {
    const { by, order: _o, top: _t, groupsWhere: _g, pick: _p, ...one } = q, on = by && sheet.columns[by.column]?.kind === "date" ? by : undefined;
    c.split = undefined;
    c.q = q.compare || !on ? one : { ...one, by: { column: on.column, every: on.every && on.every !== "weekday" ? on.every : everyFor(sheet, on.column, keep(sheet, q.only)) } };
    return c;
  }
  const { compare: _c, ...bare } = q, at: Question["by"] = bare.by ?? groupable(sheet).map((column) => ({ column }))[0];
  if (!at) return mend(sheet, { ...c, kind: "figure" });
  const kind = sheet.columns[at.column]?.kind, by: NonNullable<Question["by"]> = kind === "date" ? { column: at.column, every: at.every ?? everyFor(sheet, at.column, keep(sheet, q.only)) } : { column: at.column };
  c.q = { ...bare, by, order: bare.order === "latest" && !canBeLatest(sheet, by) ? "own" : bare.order ?? (kind === "text" && !canBeLatest(sheet, by) ? "most" : "own") };
  if (c.split !== undefined && (kind === "number" || !canSplit(sheet, c.split, by.column))) c.split = undefined;
  if ((c.kind === "line" || c.kind === "area") && !runs(sheet, by)) c.kind = "bars";
  if (c.kind === "donut" && !stacks(c.q.measure)) c.kind = "bars";
  if (c.kind === "donut") { c.split = undefined; c.q = { ...c.q, top: Math.min(c.q.top ?? MOST_PARTS - 1, MOST_PARTS - 1), order: c.q.order === "least" ? "most" : c.q.order }; }
  if (c.kind === "line" || c.kind === "area") { const { top: _top, ...open } = c.q; c.q = { ...open, order: "own" }; }
  if (c.kind === "area" && c.split !== undefined && !stacks(c.q.measure)) c.kind = "line";
  return c;
}
export const stacked = (c: Chart): boolean => c.split !== undefined && stacks(c.q.measure) && !c.beside && c.kind !== "line";

/** The orders that say something for this chart. */
export function ordersFor(sheet: Sheet, c: Chart): { value: NonNullable<Question["order"]>; label: string }[] {
  if (!c.q.by || c.kind === "line" || c.kind === "area" || c.kind === "figure" || c.kind === "dots") return [];
  const all = [...(c.kind === "donut" ? ["most"] as const : ["most", "least"] as const), "own" as const, ...(canBeLatest(sheet, c.q.by) ? ["latest" as const] : [])];
  return all.map((value) => { const words = orderWords(sheet, c.q, value); return { value, label: words.charAt(0).toUpperCase() + words.slice(1) }; });
}

// ---------------------------------------------------------------------------------------------- its name
const STEP: Readonly<Record<Every, string>> = { day: "day", week: "week", month: "month", quarter: "quarter", year: "year", weekday: "day of the week" };
export const measureName = (sheet: Sheet, m: Measure): string => {
  if (m.of === "rows") return "Number of rows";
  const name = sheet.columns[m.column]?.name ?? "";
  return m.of === "sum" ? name : m.of === "different" ? `Different values of ${name}` : `${{ average: "Average", middle: "Middle", lowest: "Lowest", highest: "Highest" }[m.of]} ${name}`;
};
export const eachWords = (sheet: Sheet, by: Question["by"]): string => (!by ? "" : sheet.columns[by.column]?.kind === "date" ? STEP[by.every ?? "month"] : sheet.columns[by.column]?.name ?? "");
/** What a chart is called while it was given no name: what it shows. */
export function called(sheet: Sheet, c: Chart): string {
  const name = (i: number): string => sheet.columns[i]?.name ?? "";
  if (c.name) return c.name;
  if (c.kind === "dots" && c.dots) return `${name(c.dots.y)} against ${name(c.dots.x)}`;
  const what = measureName(sheet, c.q.measure);
  if (c.kind === "figure") return c.q.by ? `${what}, latest ${eachWords(sheet, c.q.by)}` : c.q.measure.of === "sum" && !c.q.compare ? `${what} in all` : what;
  return `${what} by ${eachWords(sheet, c.q.by)}${c.split !== undefined ? ` and ${name(c.split)}` : ""}`;
}
/** Its own conditions in words, for the line under its name. */
export const conditions = (sheet: Sheet, c: Chart): string => c.q.only.map((f) => sayFilter(sheet, f)).join(", ");

// ---------------------------------------------------------------------------------------------- the first ones
let made = 0;
export const newId = (): string => `${Date.now().toString(36)}${(made++ % 1296).toString(36).padStart(2, "0")}`;
/** How a question is best drawn. */
export function drawnAs(sheet: Sheet, q: Question): Kind {
  if (!q.by) return "figure";
  const c = sheet.columns[q.by.column], groups = answer(sheet, q).groups;
  if (q.share && stacks(q.measure) && groups.length <= MOST_PARTS && groups.length > 1 && groups.every((g) => (g.value ?? 0) >= 0)) return "donut";
  if (c.kind === "date" && q.by.every !== "weekday") return groups.length >= LINE_FROM ? "line" : "bars";
  if (runs(sheet, q.by) || c.kind === "date") return "bars";
  return groups.length <= FEW && groups.every((g) => g.label.length <= 12) ? "bars" : "lying";
}
const sameAs = (c: Chart): string => JSON.stringify([c.kind, c.q, c.split, c.dots]);
/** Charts worth having of this table, the best first. Empty when it holds nothing to draw. Goes chart by chart, for turns.ts. */
export function* suggesting(sheet: Sheet): Generator<void, Chart[]> {
  const out: Chart[] = [], add = (c: Omit<Chart, "id">, id: string) => { const m = mend(sheet, { ...c, id }); if (m.kind === c.kind && !out.some((o) => sameAs(o) === sameAs(m))) out.push(m); };
  if (sheet.rows < 2) return out;
  starters(sheet);
  yield;
  const qs = starters(sheet).filter((q) => !q.pick && (q.measure.of === "rows" || sheet.columns[q.measure.column].kind === "number")), each = qs.filter((q) => q.by), [best] = each, when = dated(sheet), money = qs.map((q) => q.measure).find((m) => m.of === "sum" || m.of === "average");
  if (best) add({ kind: drawnAs(sheet, best), q: best }, "best");
  else { const by = groupable(sheet)[0]; if (by !== undefined) { const q = mend(sheet, { id: "", kind: "bars", q: { measure: { of: "rows" }, by: { column: by }, only: [], top: 10 } }).q; add({ kind: drawnAs(sheet, q), q }, "best"); } }
  const spent = best?.only ?? [], measure: Measure = money ?? { of: "rows" };
  const time = each.find((q) => q.by && sheet.columns[q.by.column].kind === "date"), inTime = time?.by ?? (when.length ? { column: when[0] } : undefined);
  yield;
  if (time) add({ kind: drawnAs(sheet, time), q: time }, "time");
  yield;
  if (inTime) add({ kind: "figure", q: { measure, by: inTime, only: time?.only ?? spent }, half: true }, "now");
  const word = best?.by && sheet.columns[best.by.column].kind === "text" ? best.by : undefined, second = word && splittable(sheet, word.column).find((c) => different(sheet, c) <= MOST_SERIES);
  if (word && second !== undefined && stacks(measure)) add({ kind: "lying", q: { measure, by: word, only: spent, order: best.order, ...(best.top ? { top: best.top } : {}) }, split: second }, "parts");
  for (const [i, q] of each.slice(1).entries()) { yield; add({ kind: drawnAs(sheet, q), q }, `more${i}`); }
  yield;
  const two = numbers(sheet).filter((c) => holds(sheet, c));
  if (two.length > 1 && sheet.rows >= 8) add({ kind: "dots", q: { measure: { of: "rows" }, only: [] }, dots: { x: two[0], y: two[1] } }, "dots");
  if (money) add({ kind: "figure", q: { measure: money, only: [] }, half: true }, "all");
  return out;
}
export const suggest = (sheet: Sheet): Chart[] => once(sheet, "charts:first", () => { const g = suggesting(sheet); let r = g.next(); while (!r.done) r = g.next(); return r.value; });
/** Those of the suggested ones that are not on the page yet. */
export const offers = (on: readonly Chart[], from: readonly Chart[], most = 3): Chart[] => { const have = new Set(on.map(sameAs)); return from.filter((c) => !have.has(sameAs(c))).slice(0, most); };

/** An answer's question as a chart, or null where no picture says more than the answer: the 5 highest rows, a latest date. */
export function chartOf(sheet: Sheet, q: Question): Chart | null {
  const m = q.measure;
  if ((q.pick && !q.by) || (m.of !== "rows" && m.of !== "different" && sheet.columns[m.column]?.kind !== "number")) return null;
  return mend(sheet, { id: newId(), kind: q.compare ? "figure" : drawnAs(sheet, q), q, ...(q.by ? {} : { half: true }) });
}

// ---------------------------------------------------------------------------------------------- kept
/** So many charts, and so much of them: a sheet's look is dropped whole when it grows past what is kept with a place (look.ts). */
export const MOST_CHARTS = 24;
const MOST_KEPT = 14_000;
type Bare = Record<string, unknown>;
const rec = (v: unknown): Bare | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Bare) : null);
/** Every `column` of a question by another name for it. */
function columns(v: unknown, to: (c: unknown) => unknown): unknown {
  if (Array.isArray(v)) return v.map((x) => columns(x, to));
  const r = rec(v);
  return r ? Object.fromEntries(Object.entries(r).map(([k, x]) => [k, k === "column" ? to(x) : columns(x, to)])) : v;
}
/** One chart as it is kept. */
export function pack(sheet: Sheet, c: Chart): Bare {
  const ref = (i: unknown): Ref => refOf(sheet, i as number);
  return JSON.parse(JSON.stringify({ ...c, q: columns(c.q, ref), split: c.split === undefined ? undefined : ref(c.split), dots: c.dots && { x: ref(c.dots.x), y: ref(c.dots.y) } })) as Bare;
}
/** A chart that was kept, or null when a column it needs is gone. Everything in it is checked: it comes from storage. */
export function unpack(sheet: Sheet, raw: unknown): Chart | null {
  const r = rec(raw), kind = KINDS.find((k) => k.id === r?.kind)?.id, id = idOf(raw);
  if (!r || !kind || !id) return null;
  const q = fits(sheet, columns(r.q, (ref) => colOf(sheet, ref))), split = r.split === undefined ? undefined : colOf(sheet, r.split), d = rec(r.dots), dots = d ? { x: colOf(sheet, d.x), y: colOf(sheet, d.y) } : undefined;
  if (!q || split === -1 || (dots && (dots.x < 0 || dots.y < 0)) || (kind === "dots" && !dots)) return null;
  if (q.measure.of !== "rows" && q.measure.of !== "different" && sheet.columns[q.measure.column].kind !== "number") return null;
  const name = typeof r.name === "string" ? r.name.trim().slice(0, 200) : "";
  return mend(sheet, { id, kind, q, ...(split === undefined ? {} : { split }), ...(dots ? { dots } : {}), ...(name ? { name } : {}), ...(r.half === true ? { half: true } : {}), ...(r.beside === true ? { beside: true } : {}), ...(r.all === true ? { all: true } : {}), ...(r.tall === 0 || r.tall === 2 ? { tall: r.tall } : {}) });
}
export const idOf = (raw: unknown): string => { const id = rec(raw)?.id; return typeof id === "string" && /^[a-z0-9]{1,24}$/.test(id) ? id : ""; };
export const nameKept = (raw: unknown): string => { const name = rec(raw)?.name; return typeof name === "string" ? name.trim().slice(0, 200) : ""; };

export interface Item { id: string; raw: unknown; /** Null while a column it needs is gone. It waits, for the column may come back with Undo. */ chart: Chart | null }
/** The charts of a page. Nothing kept: the first good one. An empty list is a page the person emptied. */
export function itemsOf(sheet: Sheet, set: Choices, first?: readonly Chart[]): Item[] {
  if (!Array.isArray(set.list)) return (first ?? suggest(sheet)).slice(0, 1).map((chart) => ({ id: chart.id, raw: pack(sheet, chart), chart }));
  const seen = new Set<string>();
  return set.list.slice(0, MOST_CHARTS).flatMap((raw): Item[] => { const id = idOf(raw); if (!id || seen.has(id)) return []; seen.add(id); return [{ id, raw, chart: unpack(sheet, raw) }]; });
}
/** The list with one more, or null when there is no room to keep it. */
export function withMore(items: readonly Item[], raw: Bare, at = items.length): unknown[] | null {
  const list = items.map((i) => i.raw);
  list.splice(at, 0, raw);
  return fitsKept(list) ? list : null;
}
export const fitsKept = (list: readonly unknown[]): boolean => list.length <= MOST_CHARTS && JSON.stringify(list).length <= MOST_KEPT;
