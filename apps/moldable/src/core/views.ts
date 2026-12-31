// Views are data. A view builds a `ViewSpec` from a live value; the UI renders specs and never needs to know whether a view came
// from the app or from a script a person wrote. Items inside specs keep their live `value` so activating one inspects it.
import { cutBoth } from "./cut";
import { COLUMNS_FROM, COLUMN_HEADS, columnRows } from "./columns";
import { groupsOf } from "./groups";
import { shownDate } from "./shownDate";
import { SPREAD_FROM, countsOf, spreadOf } from "./spread";
import type { Running } from "./together";

/** How a change made by talking (core/molds.ts) marks a row, item, bar or node; the `note` word always goes with the colour. */
export type Tone = "danger" | "warn" | "ok";

/** How a grouped table orders its groups: by the group's value (A to Z, or Z to A) or by how many rows it holds. */
export interface GroupOrder { by: "name" | "size"; dir: "asc" | "desc" }

export interface Row { label: string; detail?: string; value: unknown; tone?: Tone; note?: string }
/** `detail` is the muted second column (a value preview) so renderers never parse `label`. */
export interface TreeNode { label: string; detail?: string; value: unknown; children?: () => TreeNode[]; tone?: Tone; note?: string }
export interface GraphNode { id: string; label: string; value: unknown }
export interface GraphEdge { from: string; to: string; kind?: string }

export type ViewSpec =
  | { kind: "text"; text: string }
  | { kind: "code"; source: string; language?: string; line?: number }
  | { kind: "list"; rows: Row[] }
  /**
   * `tone` and `note`: a row marked by a change made by talking (core/molds.ts); the note is the word shown with the colour.
   * `groupBy` and a row's `group`: rows grouped by a change made by talking, drawn under a header per group; `groups` holds
   * each group's size in the whole view, so a header counts right even when fewer rows are shown. `groupOrder`: how the groups
   * follow one another (by their value A to Z, the default, or by their size).
   * `bars`: number columns drawn as a small bar in each cell beside the number, scaled to `max` (the largest in the whole view).
   */
  | {
    kind: "table"; columns: string[]; rows: { cells: string[]; value: unknown; tone?: Tone; note?: string; group?: string }[];
    groupBy?: string; groups?: { key: string; size: number }[]; groupOrder?: GroupOrder;
    bars?: { column: string; max: number }[];
  }
  /** `open`: how many levels are open when the tree is first shown (a change made by talking); none when missing. */
  | { kind: "tree"; roots: TreeNode[]; open?: number }
  | { kind: "graph"; nodes: GraphNode[]; edges: GraphEdge[] }
  | { kind: "bars"; items: { label: string; n: number; value: unknown; tone?: Tone; note?: string }[]; unit?: string }
  /** One line per series over the same points, on one scale. `null`: no number there, so the line breaks. */
  | { kind: "line"; points: { label: string; value: unknown }[]; series: { name: string; values: (number | null)[] }[]; unit?: string }
  | { kind: "treemap"; items: { label: string; size: number; value: unknown; path?: string }[] };

export interface ViewDef {
  id: string;
  title: string;
  /** Higher first. Tools use any number; built-ins sit below 0 so a person's views always come first. */
  priority: number;
  origin: "builtin" | "tool";
  when(v: unknown): boolean;
  build(v: unknown): ViewSpec | Promise<ViewSpec>;
  /** Starts the part of a script's view that people use together (core/together.ts). Such a view fits no value, so it is no tab. */
  together?(): Running;
}

// --- describing values ---------------------------------------------------------------------------------------------------
export const typeName = (v: unknown): string =>
  v === null ? "null" : v === undefined ? "undefined" : typeof v === "object" ? Object.prototype.toString.call(v).slice(8, -1) : typeof v;

/**
 * A list as an array of the app's own. A script can put a `map` or an `every` of its own on a list it returns: called here, it would
 * be handed the app's functions and could answer anything. So a script's list is read with `for…of` or copied first, never asked.
 */
const plainList = <T>(v: Iterable<T>): T[] => [...v];
const every = <T>(v: Iterable<T>, is: (x: T) => boolean): boolean => { for (const x of v) if (!is(x)) return false; return true; };

const isPlain = (v: unknown): v is Record<string, unknown> => typeName(v) === "Object";
const isContainer = (v: unknown): boolean => ["Object", "Array", "Map", "Set"].includes(typeName(v));

/** One-line description of any value. Never throws. */
export function preview(v: unknown, max = 60): string {
  const t = typeName(v);
  let s: string;
  try {
    if (t === "string") s = JSON.stringify(v);
    else if (t === "function") s = `ƒ ${(v as Function).name || "(anonymous)"}`;
    else if (t === "Array") s = `Array(${(v as unknown[]).length})`;
    else if (t === "Map" || t === "Set") s = `${t}(${(v as Map<unknown, unknown>).size})`;
    else if (t === "Date") s = Number.isNaN((v as Date).getTime()) ? "Invalid Date" : (v as Date).toISOString();
    else if (t === "Error" || v instanceof Error) s = `${(v as Error).name}: ${(v as Error).message}`;
    else if (isSpec(v)) s = specName(v);
    else if (t === "Object") { const k = Object.keys(v as object); s = `{ ${k.slice(0, 4).join(", ")}${k.length > 4 ? ", …" : ""} }`; }
    else s = String(v);
  } catch { s = `[${t}]`; }
  // A script can give a date a `toISOString` of its own, which may return anything.
  if (typeof s !== "string") s = `[${t}]`;
  return s.length > max ? `${cutBoth(s, 0, max - 1)}…` : s;
}

/** The parts of a value the Raw view and tables walk: own entries of objects, arrays, maps and sets. */
export function entriesOf(v: unknown, limit = Infinity): [string, unknown][] {
  const t = typeName(v);
  if (t === "Array") return plainList(v as unknown[]).slice(0, limit).map((x, i) => [String(i), x]);
  if (t === "Set") return [...(v as Set<unknown>)].slice(0, limit).map((x, i) => [String(i), x]);
  if (t === "Map") return [...(v as Map<unknown, unknown>)].slice(0, limit).map(([k, x]) => [preview(k, 30), x]);
  if (t === "Object") return Object.entries(v as object).slice(0, limit);
  return [];
}

const sizeOf = (v: unknown): number | undefined =>
  typeof v === "string" ? v.length : Array.isArray(v) ? v.length : v instanceof Map || v instanceof Set ? v.size : isPlain(v) ? Object.keys(v).length : undefined;

// --- builders (also the functions scripts call) --------------------------------------------------------------------------
type Fn<T> = (x: any) => T;
/** A value as a table or list cell. */
export const str = (x: unknown): string => (typeof x === "string" ? x : preview(x, 200));

export const text = (s: unknown): ViewSpec => ({ kind: "text", text: String(s) });
export const code = (source: unknown, language?: string, line?: number): ViewSpec => ({ kind: "code", source: String(source), language, line });
export const list = (items: Iterable<unknown>, label?: Fn<unknown>, detail?: Fn<unknown>): ViewSpec => ({
  kind: "list",
  rows: [...items].map((v) => ({ label: str(label ? label(v) : v), detail: detail ? str(detail(v)) : undefined, value: v })),
});

/** The most columns a table takes from its records by itself. */
const COLUMNS_MAX = 100;
/** The names every record has between them, in the order they are met: a field of the last one only is a column too. */
function fieldsOf(rows: readonly unknown[]): string[] {
  const names = new Set<string>();
  for (const r of rows) {
    if (names.size >= COLUMNS_MAX) break;
    if (isPlain(r)) for (const k of Object.keys(r)) names.add(k);
  }
  return [...names].slice(0, COLUMNS_MAX);
}

/** `columns`: names of properties, or an object `{ Title: row => cell }`. */
export function table(rows: Iterable<unknown>, columns?: string[] | Record<string, Fn<unknown>>): ViewSpec {
  const all = [...rows];
  const cols: [string, Fn<unknown>][] = Array.isArray(columns)
    ? plainList(columns).map((c) => [c, (r: any) => r?.[c]])
    : columns ? Object.entries(columns)
    : fieldsOf(all).map((c) => [c, (r: any) => r?.[c]]);
  return { kind: "table", columns: cols.map(([c]) => c), rows: all.map((r) => ({ cells: cols.map(([, f]) => str(f(r))), value: r })) };
}

export function tree(roots: Iterable<unknown>, children: Fn<Iterable<unknown> | undefined>, label?: Fn<unknown>): ViewSpec {
  const node = (v: unknown): TreeNode => {
    const kids = children(v);
    return { label: str(label ? label(v) : v), value: v, children: kids && [...kids].length ? () => [...children(v)!].map(node) : undefined };
  };
  return { kind: "tree", roots: [...roots].map(node) };
}

/** `links` is a function giving the nodes a node points to (identity decides which node that is), or a list of `[from, to]` pairs. */
export function graph(nodes: Iterable<unknown>, links: Fn<Iterable<unknown> | undefined> | [unknown, unknown][], label?: Fn<unknown>): ViewSpec {
  const all = [...nodes];
  const ids = new Map<unknown, string>(all.map((n, i) => [n, `n${i}`]));
  const edges: GraphEdge[] = [];
  const add = (a: unknown, b: unknown) => { const from = ids.get(a); const to = ids.get(b); if (from && to) edges.push({ from, to }); };
  if (typeof links === "function") for (const n of all) for (const t of links(n) ?? []) add(n, t);
  else for (const [a, b] of links) add(a, b);
  return { kind: "graph", nodes: all.map((n) => ({ id: ids.get(n)!, label: str(label ? label(n) : n), value: n })), edges };
}

export const bars = (items: Iterable<unknown>, value: Fn<number>, label?: Fn<unknown>, unit?: string): ViewSpec =>
  ({ kind: "bars", unit, items: [...items].map((v) => ({ label: str(label ? label(v) : v), n: Number(value(v)) || 0, value: v })) });

const numberOr = (x: unknown): number | null => { const n = typeof x === "number" ? x : typeof x === "string" && x.trim() ? Number(x) : Number.NaN; return Number.isFinite(n) ? n : null; };
/** `value`: one number for each item, or an object `{ Name: item => number }` for a line each. */
export function line(items: Iterable<unknown>, value: Fn<number> | Record<string, Fn<number>> = (x) => x, label?: Fn<unknown>, unit?: string): ViewSpec {
  const all = [...items];
  const series: [string, Fn<number>][] = typeof value === "function" ? [["Value", value]] : Object.entries(value);
  return {
    kind: "line", ...(unit ? { unit } : {}), points: all.map((v, i) => ({ label: label ? str(label(v)) : String(i + 1), value: v })),
    series: series.map(([name, f]) => ({ name, values: all.map((v) => numberOr(f(v))) })),
  };
}

// "2025-26" is a financial year, not a month.
const DAY = /^\d{4}-(?:0[1-9]|1[0-2])(?:-\d{2}(?:[T ][\d:.]+(?:Z|[+-]\d{2}:?\d{2})?)?)?$/;
const isWhen = (x: unknown): boolean => (x instanceof Date && !Number.isNaN(x.getTime())) || (typeof x === "string" && DAY.test(x));
/** The whole moment, by which times are put in order and told apart. */
const whenKey = (x: unknown): string => (x instanceof Date ? String(x.toISOString()) : String(x));
/** The day, and the time where there is one, as the table shows it: a day made ahead of London is not the day before. */
const whenSaid = (x: unknown): string => shownDate(whenKey(x)) ?? whenKey(x);
/** Fewer points than this are read faster as they are. */
const LINE_FROM = 3;
const LINES_MAX = 3;
/**
 * A list that runs over time, as lines: records with a column of dates (in order, whichever way) and up to three number columns that
 * fit one scale, so none is squashed flat by another. Undefined for anything else; the numbers left out are in the table.
 */
export function overTime(value: unknown): Extract<ViewSpec, { kind: "line" }> | undefined {
  if (!Array.isArray(value) || value.length < LINE_FROM || !every(value, isPlain)) return undefined;
  const v = plainList(value as Record<string, unknown>[]);
  const keys = Object.keys(v[0] as object);
  const when = keys.find((k) => v.every((r) => isWhen(r[k])));
  if (!when) return undefined;
  const rows = [...v].sort((a, b) => (whenKey(a[when]) < whenKey(b[when]) ? -1 : whenKey(a[when]) > whenKey(b[when]) ? 1 : 0));
  // One row a moment: with several (an order each), a line would jump between things that do not follow one another.
  if (new Set(rows.map((r) => whenKey(r[when]))).size !== rows.length) return undefined;
  const size = (k: string) => rows.reduce((most, r) => Math.max(most, Math.abs(typeof r[k] === "number" ? (r[k] as number) : 0)), 0);
  const numbers = keys.filter((k) => k !== when && !/(?:^|[_-])id$|Id$/.test(k) && rows.every((r) => r[k] == null || typeof r[k] === "number") && rows.some((r) => typeof r[k] === "number"));
  const first = numbers[0];
  if (!first) return undefined;
  const top = size(first);
  const fit = numbers.filter((k) => k === first || (size(k) <= top * 10 && size(k) * 10 >= top)).slice(0, LINES_MAX);
  return line(rows, Object.fromEntries(fit.map((k) => [k, (r) => r[k]])), (r) => whenSaid(r[when])) as Extract<ViewSpec, { kind: "line" }>;
}
const wordsOnly = (v: unknown): v is string[] => Array.isArray(v) && every(v, (x) => typeof x === "string");
/** A plain list of numbers. */
const numbersOnly = (v: unknown): v is number[] => Array.isArray(v) && v.length >= LINE_FROM && every(v, (x) => typeof x === "number" && Number.isFinite(x));

export const treemap = (items: Iterable<unknown>, size: Fn<number>, label?: Fn<unknown>): ViewSpec =>
  ({ kind: "treemap", items: [...items].map((v) => ({ label: str(label ? label(v) : v), size: Math.max(0, Number(size(v)) || 0), value: v })) });

const TONES: readonly unknown[] = ["danger", "warn", "ok"] satisfies Tone[];
const opt = (x: unknown): string | undefined => (x === undefined || x === null ? undefined : str(x));
const num = (x: unknown): number => { try { return Number(x) || 0; } catch { return 0; } };
/** A missing word is an empty one, not "undefined". */
const word = (x: unknown): string => opt(x) ?? "";
type Loose = Record<string, unknown>;
const mapped = <T>(xs: unknown, f: (x: Loose) => T): T[] => Array.from(Array.isArray(xs) ? xs : [], (x) => f(Object(x) as Loose));
const strings = (xs: unknown): string[] => Array.from(Array.isArray(xs) ? xs : [], word);
const mark = (r: Loose): { tone?: Tone; note?: string } =>
  ({ ...(TONES.includes(r.tone) ? { tone: r.tone as Tone } : {}), ...(r.note === undefined ? {} : { note: word(r.note) }) });

const ownNode = (n: Loose): TreeNode => {
  const kids = n.children;
  return { label: word(n.label), detail: opt(n.detail), value: n.value, children: typeof kids === "function" ? () => mapped((kids as () => unknown)(), ownNode) : undefined, ...mark(n) };
};

/**
 * A script's drawing, copied part by part so that every word in it is a string and every measure a number. The page draws what it
 * is given, so an object left where a word belongs could pass for an element of the page and reach past the script's own world.
 * A copy, because a script may still hold the drawing and change it later. Only `value` stays live: it is inspected, never drawn.
 */
const SPECS: { [K in ViewSpec["kind"]]: (s: Loose) => Extract<ViewSpec, { kind: K }> } = {
  text: (s) => ({ kind: "text", text: word(s.text) }),
  code: (s) => ({ kind: "code", source: word(s.source), language: opt(s.language), line: s.line === undefined ? undefined : num(s.line) }),
  list: (s) => ({ kind: "list", rows: mapped(s.rows, (r) => ({ label: word(r.label), detail: opt(r.detail), value: r.value, ...mark(r) })) }),
  table: (s) => ({
    kind: "table", columns: strings(s.columns), ...(s.groupBy === undefined ? {} : { groupBy: word(s.groupBy) }),
    rows: mapped(s.rows, (r) => ({ cells: strings(r.cells), value: r.value, ...mark(r), ...(r.group === undefined ? {} : { group: word(r.group) }) })),
  }),
  tree: (s) => ({ kind: "tree", roots: mapped(s.roots, ownNode), ...(s.open === undefined ? {} : { open: num(s.open) }) }),
  graph: (s) => ({
    kind: "graph", nodes: mapped(s.nodes, (n) => ({ id: word(n.id), label: word(n.label), value: n.value })),
    edges: mapped(s.edges, (e) => ({ from: word(e.from), to: word(e.to), ...(e.kind === undefined ? {} : { kind: word(e.kind) }) })),
  }),
  bars: (s) => ({ kind: "bars", unit: opt(s.unit), items: mapped(s.items, (i) => ({ label: word(i.label), n: num(i.n), value: i.value, ...mark(i) })) }),
  line: (s) => ({
    kind: "line", ...(s.unit === undefined ? {} : { unit: word(s.unit) }), points: mapped(s.points, (p) => ({ label: word(p.label), value: p.value })),
    series: mapped(s.series, (x) => ({ name: word(x.name), values: Array.from(Array.isArray(x.values) ? x.values : [], (n) => (typeof n === "number" && Number.isFinite(n) ? n : null)) })),
  }),
  treemap: (s) => ({ kind: "treemap", items: mapped(s.items, (i) => ({ label: word(i.label), size: Math.max(0, num(i.size)), value: i.value, ...(i.path === undefined ? {} : { path: word(i.path) }) })) }),
};
function ownSpec(s: Loose): ViewSpec | undefined {
  const kind = s.kind;
  return typeof kind === "string" && Object.hasOwn(SPECS, kind) ? SPECS[kind as ViewSpec["kind"]](s) : undefined;
}

/** A script may return a spec, a string or a list; anything else is shown as its preview. */
export function asSpec(x: unknown): ViewSpec {
  const spec = x !== null && typeof x === "object" ? ownSpec(x as Loose) : undefined;
  if (spec) return spec;
  if (typeof x === "string") return text(x);
  return Array.isArray(x) ? list(x) : text(preview(x, 500));
}

/** A drawing in words: "Bar chart (4)". */
function specName(s: ViewSpec): string {
  switch (s.kind) {
    case "table": return `Table (${s.rows.length})`;
    case "list": return `List (${s.rows.length})`;
    case "bars": return `Bar chart (${s.items.length})`;
    case "line": return `Line chart (${s.points.length})`;
    case "treemap": return `Treemap (${s.items.length})`;
    case "graph": return `Graph (${s.nodes.length})`;
    case "tree": return `Tree (${s.roots.length})`;
    default: return s.kind;
  }
}

/** What a view builder returns: `bars(...)`, `table(...)` and the rest, as the last line of a script. */
export function isSpec(x: unknown): x is ViewSpec {
  if (x === null || typeof x !== "object") return false;
  const s = x as Record<string, unknown>;
  switch (s.kind) {
    case "table": return Array.isArray(s.columns) && Array.isArray(s.rows);
    case "list": return Array.isArray(s.rows);
    case "bars": case "treemap": return Array.isArray(s.items);
    case "line": return Array.isArray(s.points) && Array.isArray(s.series);
    case "graph": return Array.isArray(s.nodes) && Array.isArray(s.edges);
    case "tree": return Array.isArray(s.roots);
    default: return false;
  }
}

// --- built-in views ------------------------------------------------------------------------------------------------------
/** What it builds holds parts of a script's value, so it is copied like a script's own drawing. */
const builtin = (id: string, title: string, priority: number, when: ViewDef["when"], build: (v: unknown) => unknown): ViewDef =>
  ({ id: `builtin:${id}`, title, priority, origin: "builtin", when, build: (v) => asSpec(build(v)) });

const node = (key: string, v: unknown): TreeNode => {
  const kids = isContainer(v) && sizeOf(v) ? () => entriesOf(v).map(([k, x]) => node(k, x)) : undefined;
  return { label: key, detail: preview(v), value: v, children: kids };
};

export const RAW_ID = "builtin:raw";
/** Offered for a list of numbers, and for records that run over time. */
export const LINE_ID = "builtin:line";
/** Offered for a list of words that repeat. */
export const COUNTS_ID = "builtin:counts";
/** Offered only for a list of plain records, where it says the most at a glance. */
export const TABLE_ID = "builtin:table";

function builtinViews(viewsFor: (v: unknown) => ViewDef[]): ViewDef[] {
  const arrayOfObjects = (v: unknown) => Array.isArray(v) && v.length > 0 && plainList(v).slice(0, 50).every(isPlain);
  const numericObject = (v: unknown) => isPlain(v) && Object.keys(v).length > 0 && Object.values(v).every((x) => typeof x === "number");
  return [
    builtin("drawing", "Drawing", -9, isSpec, (v) => v),
    builtin("table", "Table", -10, arrayOfObjects, (v) => table(v as unknown[])),
    builtin("line", "Line", -10.5, (v) => numbersOnly(v) || overTime(v) !== undefined, (v) => overTime(v) ?? line(v as number[])),
    builtin("spread", "Spread", -10.6, (v) => numbersOnly(v) && v.length >= SPREAD_FROM && new Set(v).size > 1, (v) => ({ kind: "bars", items: spreadOf(plainList(v as number[])) })),
    builtin("counts", "Counts", -10.7, (v) => wordsOnly(v) && countsOf(v) !== null, (v) => ({ kind: "bars", items: countsOf(plainList(v as string[])) ?? [] })),
    builtin("columns", "Columns", -10.8, (v) => arrayOfObjects(v) && (v as unknown[]).length >= COLUMNS_FROM, (v) => ({ kind: "table", columns: [...COLUMN_HEADS], rows: columnRows(plainList(v as unknown[]).filter(isPlain), { isWhen, whenKey, whenSaid, said: str }) })),
    builtin("groups", "Groups", -10.9, (v) => arrayOfObjects(v) && groupsOf(plainList(v as unknown[]).filter(isPlain), isWhen) !== null, (v) => {
      const g = groupsOf(plainList(v as unknown[]).filter(isPlain), isWhen);
      return { kind: "table", columns: g?.columns ?? [], groupBy: "Grouped by", rows: g?.rows ?? [] };
    }),
    builtin("items", "Items", -11, (v) => (Array.isArray(v) || v instanceof Set || v instanceof Map) && sizeOf(v) !== 0, (v) => list(entriesOf(v).map(([, x]) => x))),
    builtin("chart", "Chart", -12, numericObject, (v) => bars(Object.entries(v as object), (e) => e[1], (e) => e[0])),
    builtin("text", "Text", -13, (v) => typeof v === "string" && v.includes("\n"), (v) => text(v)),
    builtin("stack", "Stack", -14, (v) => v instanceof Error && !!v.stack, (v) => code((v as Error).stack!)),
    builtin("raw", "Raw", -100, () => true, (v) => (isContainer(v)
      ? { kind: "tree", roots: entriesOf(v).map(([k, x]) => node(k, x)) }
      : text(preview(v, 2000)))),
    builtin("meta", "Meta", -101, () => true, (v) => {
      const n = sizeOf(v);
      const facts: [string, string][] = [["Type", typeName(v)], ...(n === undefined ? [] : [["Size", String(n)] as [string, string]]),
        ["Views", viewsFor(v).map((d) => d.title).join(", ")]];
      return { kind: "table", columns: ["Fact", "Value"], rows: facts.map(([a, b]) => ({ cells: [a, b], value: b })) };
    }),
  ];
}

/** Every view known to the app. Order of `viewsFor` is the tab order: priority (high first), then title. */
export class Views {
  private defs = new Map<string, ViewDef>();

  constructor() { for (const d of builtinViews((v) => this.viewsFor(v))) this.defs.set(d.id, d); }

  add(def: ViewDef): void { this.defs.set(def.id, def); }
  remove(id: string): void { this.defs.delete(id); }
  removeWhere(pred: (d: ViewDef) => boolean): void { for (const d of [...this.defs.values()]) if (pred(d)) this.defs.delete(d.id); }
  list(): ViewDef[] { return [...this.defs.values()]; }

  /** A view whose `when` throws is skipped rather than breaking the inspector. */
  viewsFor(v: unknown): ViewDef[] {
    const out: ViewDef[] = [];
    for (const d of this.defs.values()) {
      try { if (d.when(v)) out.push(d); } catch { /* a broken `when` just does not match */ }
    }
    return out.sort((a, b) => b.priority - a.priority || a.title.localeCompare(b.title));
  }
}
