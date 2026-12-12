// Moldable by talking (Labs, Moldable's own `labsMoldTalk` setting; apps.html "Moldable by talking").
//
// A person says how a saved view should change ("put the due date first and make overdue rows red", "sort bars highest first",
// "open two levels"). This file turns the sentence into small, separate changes (hunks) with a fixed set of local rules: no
// model, no network. Each change is data, never code: on a table it moves, hides or renames a column, sorts, groups, filters
// or limits rows, orders the groups, draws a number column as small bars in its cells, or marks rows with a tone and a word;
// on a list or a bar chart it sorts, filters, limits or marks the items;
// on a tree it opens levels, hides nodes or marks them. A change is only proposed here; the UI shows it before and after, and
// it is kept only when the person accepts it. Accepted changes live on the tool (`Tool.changes`) and are applied, in order, to
// the spec the view builds, so each one can be undone on its own. Pure TypeScript with no DOM or host imports, like the rest
// of `core`.
import type { GroupOrder, Row, Tone, TreeNode, ViewSpec } from "./views";

export type { Tone };

/** A test on one cell, read as text. Dates are read from ISO text (`2026-12-08`, or anything `Date.parse` reads). */
export type CellTest =
  | { is: "eq" | "ne" | "contains"; value: string }
  | { is: "gt" | "lt"; value: number }
  | { is: "past" }
  | { is: "older"; days: number };

/**
 * One change. `column` names a table column; on a list it is `item` or `detail`, on a bar chart `label` or `value`, on a tree
 * `name` or `detail`. `expand` is a tree's open depth (0 closes it).
 */
export type Mold =
  | { op: "move"; column: string; to: "first" | "last" }
  | { op: "hide"; column: string }
  | { op: "rename"; column: string; as: string }
  | { op: "sort"; column: string; dir: "asc" | "desc" }
  | { op: "group"; column: string; order?: GroupOrder }
  /** How a grouped table orders its groups: by their value (A to Z is the default) or by their size. */
  | { op: "groupOrder"; by: GroupOrder["by"]; dir: GroupOrder["dir"] }
  /** Draw a number column as a small bar in each cell, beside the number. */
  | { op: "bars"; column: string }
  | { op: "filter"; column: string; test: CellTest; keep: boolean }
  | { op: "mark"; column: string; test: CellTest; tone: Tone; note: string }
  | { op: "limit"; n: number }
  | { op: "expand"; depth: number };

/** The part of the view a change touches, as the proposal names it. Items are a list's items, a chart's bars, a tree's nodes. */
export type Part = "Layout" | "Rows" | "Items" | "Style";

/** One change: what it does in plain words, the part it touches, and the change itself. */
export interface Change { id: string; says: string; part: Part; mold: Mold }

/** A piece of the request no rule turned into a change, and why, in plain words. */
export interface NotUnderstood { text: string; why: string }

export interface Proposal { hunks: Change[]; notUnderstood: NotUnderstood[]; reason?: string }

/** The kinds of view that can be changed by talking. */
export type MoldKind = "table" | "list" | "bars" | "tree";

type Table = Extract<ViewSpec, { kind: "table" }>;
type TableRow = Table["rows"][number];
type List = Extract<ViewSpec, { kind: "list" }>;
type Bars = Extract<ViewSpec, { kind: "bars" }>;
type BarItem = Bars["items"][number];
type Tree = Extract<ViewSpec, { kind: "tree" }>;

/** The deepest a tree can be opened by talking, and how far a tree is looked through to understand or preview a change. */
export const MAX_DEPTH = 8;
const LOOK_DEPTH = 6;
const LOOK_NODES = 500;

// --- reading cells ---------------------------------------------------------------------------------------------------------
const lower = (s: string): string => s.trim().toLowerCase();

/** The calendar day of a cell as `YYYY-MM-DD`, or undefined when the cell is not a date. */
export function dayOf(cell: string): string | undefined {
  const s = cell.trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  if (!/\d/.test(s) || /^-?\d+(\.\d+)?$/.test(s)) return undefined;
  const t = Date.parse(s);
  return Number.isNaN(t) ? undefined : localDay(new Date(t));
}

const pad = (n: number): string => String(n).padStart(2, "0");
const localDay = (d: Date): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const daysBefore = (today: Date, n: number): string => localDay(new Date(today.getFullYear(), today.getMonth(), today.getDate() - n));

/** A cell's number, when the cell is a number (currency signs and thousands commas allowed). */
export function numberOf(cell: string): number | undefined {
  const s = cell.trim().replace(/^[$€£¥]/, "").replace(/,/g, "");
  if (!/^-?\d+(\.\d+)?$/.test(s)) return undefined;
  return Number(s);
}

export function passes(test: CellTest, cell: string | undefined, today: Date): boolean {
  if (cell === undefined) return false;
  switch (test.is) {
    case "eq": return lower(cell) === lower(test.value);
    case "ne": return lower(cell) !== lower(test.value);
    case "contains": return lower(cell).includes(lower(test.value));
    case "gt": { const n = numberOf(cell); return n !== undefined && n > test.value; }
    case "lt": { const n = numberOf(cell); return n !== undefined && n < test.value; }
    case "past": { const d = dayOf(cell); return d !== undefined && d < localDay(today); }
    case "older": { const d = dayOf(cell); return d !== undefined && d < daysBefore(today, test.days); }
  }
}

function compareCells(a: string, b: string): number {
  const da = dayOf(a), db = dayOf(b);
  if (da && db) return da < db ? -1 : da > db ? 1 : 0;
  const na = numberOf(a), nb = numberOf(b);
  if (na !== undefined && nb !== undefined) return na - nb;
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
}

// --- groups ----------------------------------------------------------------------------------------------------------------
/** Groups in order: by their value (dates, numbers, then text, as a sort would), with an empty value last. */
const compareGroups = (a: string, b: string): number => (a === "" ? (b === "" ? 0 : 1) : b === "" ? -1 : compareCells(a, b));

/**
 * Groups in the table's order: by value A to Z unless a change said otherwise (Z to A, largest first, smallest first; groups of
 * the same size A to Z). The empty value always comes last.
 */
function orderGroups(keys: string[], size: (key: string) => number, order: GroupOrder | undefined): string[] {
  return keys.sort((a, b) => {
    if (a === "" || b === "") return compareGroups(a, b);
    if (order?.by === "size") return (order.dir === "asc" ? size(a) - size(b) : size(b) - size(a)) || compareCells(a, b);
    return order?.dir === "desc" ? compareCells(b, a) : compareCells(a, b);
  });
}

/** Rows of a grouped table put back together under their groups, each group keeping its rows' order; sizes are recounted. */
function regroup(t: Table): Table {
  if (t.groupBy === undefined) return t;
  const by = new Map<string, TableRow[]>();
  for (const r of t.rows) { const k = r.group ?? ""; const run = by.get(k); if (run) run.push(r); else by.set(k, [r]); }
  const keys = orderGroups([...by.keys()], (k) => by.get(k)?.length ?? 0, t.groupOrder);
  return { ...t, rows: keys.flatMap((k) => by.get(k) ?? []), groups: keys.map((key) => ({ key, size: by.get(key)?.length ?? 0 })) };
}

/** Each column drawn as bars gets the largest number in the view now; one no longer in the view (hidden) is dropped. */
function barMax(t: Table): Table {
  if (!t.bars?.length) return t;
  const bars: NonNullable<Table["bars"]> = [];
  for (const b of t.bars) {
    const i = columnIndex(t, b.column);
    if (i < 0) continue;
    const max = t.rows.reduce((m, r) => Math.max(m, numberOf(r.cells[i] ?? "") ?? 0), 0);
    bars.push({ column: t.columns[i], max });
  }
  return { ...t, bars };
}

/** The bar of one cell as a share of its column's largest number (0 to 1), or undefined when the cell is not a number. */
export function cellBar(t: Pick<Table, "bars">, column: string, cell: string): number | undefined {
  const b = t.bars?.find((x) => lower(x.column) === lower(column));
  const n = b && numberOf(cell);
  if (!b || n === undefined) return undefined;
  return b.max > 0 ? Math.max(0, Math.min(1, n / b.max)) : 0;
}

/** Consecutive rows that share a group, as a renderer draws them under one header. */
export function groupRuns<R extends { group?: string }>(rows: readonly R[]): { key: string; rows: R[] }[] {
  const out: { key: string; rows: R[] }[] = [];
  for (const r of rows) {
    const key = r.group ?? "";
    const last = out[out.length - 1];
    if (last && last.key === key) last.rows.push(r);
    else out.push({ key, rows: [r] });
  }
  return out;
}

/** How many rows a group has in the whole view (a preview or "Show more" may show fewer). */
export const groupSize = (t: Table, key: string, shown: number): number => t.groups?.find((g) => g.key === key)?.size ?? shown;

/** The words of a group header: its value, or "(empty)". */
export const groupName = (key: string): string => (key === "" ? "(empty)" : key);

// --- applying changes ------------------------------------------------------------------------------------------------------
const columnIndex = (t: Table, name: string): number => t.columns.findIndex((c) => lower(c) === lower(name));

function applyOne(t: Table, m: Mold, today: Date): Table {
  if (m.op === "limit") return { ...t, rows: t.rows.slice(0, Math.max(0, m.n)) };
  if (m.op === "expand") return t;
  if (m.op === "groupOrder") {
    // A to Z is how groups come anyway, so it is kept as no order at all: asking for it again changes nothing.
    const { groupOrder: _was, ...rest } = t;
    return m.by === "name" && m.dir === "asc" ? rest : { ...t, groupOrder: { by: m.by, dir: m.dir } };
  }
  const i = columnIndex(t, m.column);
  if (i < 0) return t; // the column is gone (renamed or hidden by an earlier change): this change does nothing
  const cellsWith = (row: TableRow, cells: string[]): TableRow => ({ ...row, cells });
  switch (m.op) {
    case "move": {
      const order = t.columns.map((_, k) => k).filter((k) => k !== i);
      if (m.to === "first") order.unshift(i); else order.push(i);
      return { ...t, columns: order.map((k) => t.columns[k]), rows: t.rows.map((r) => cellsWith(r, order.map((k) => r.cells[k] ?? ""))) };
    }
    case "hide":
      return { ...t, columns: t.columns.filter((_, k) => k !== i), rows: t.rows.map((r) => cellsWith(r, r.cells.filter((_, k) => k !== i))) };
    case "rename": {
      const groupBy = t.groupBy !== undefined && lower(t.groupBy) === lower(t.columns[i]) ? m.as : t.groupBy;
      const bars = t.bars?.map((b) => (lower(b.column) === lower(t.columns[i]) ? { ...b, column: m.as } : b));
      return { ...t, columns: t.columns.map((c, k) => (k === i ? m.as : c)), ...(groupBy === undefined ? {} : { groupBy }), ...(bars ? { bars } : {}) };
    }
    case "bars":
      return t.bars?.some((b) => lower(b.column) === lower(t.columns[i])) ? t : { ...t, bars: [...(t.bars ?? []), { column: t.columns[i], max: 0 }] };
    case "sort": {
      const dir = m.dir === "desc" ? -1 : 1;
      // Stable: rows that compare equal keep their order.
      const rows = t.rows.map((r, k) => ({ r, k })).sort((a, b) => dir * compareCells(a.r.cells[i] ?? "", b.r.cells[i] ?? "") || a.k - b.k).map((x) => x.r);
      return { ...t, rows };
    }
    case "group": {
      const grouped: Table = { ...t, groupBy: t.columns[i], rows: t.rows.map((r) => ({ ...r, group: r.cells[i] ?? "" })) };
      return m.order ? applyOne(grouped, { op: "groupOrder", ...m.order }, today) : grouped;
    }
    case "filter":
      return { ...t, rows: t.rows.filter((r) => passes(m.test, r.cells[i], today) === m.keep) };
    case "mark":
      return { ...t, rows: t.rows.map((r) => (passes(m.test, r.cells[i], today) ? { ...r, tone: m.tone, note: m.note } : r)) };
  }
}

/**
 * One change on a table, keeping a grouped table grouped (a later sort sorts within each group, a limit counts in group order)
 * and its bars scaled to the largest number shown.
 */
const applyToTable = (t: Table, m: Mold, today: Date): Table => barMax(regroup(applyOne(t, m, today)));

/** What each kind of view can take. Anything else stored on a tool is skipped for that kind of view. */
const ALLOWED: Record<MoldKind, readonly Mold["op"][]> = {
  table: ["move", "hide", "rename", "sort", "group", "groupOrder", "bars", "filter", "mark", "limit"],
  list: ["sort", "filter", "mark", "limit"],
  bars: ["sort", "filter", "mark", "limit"],
  tree: ["expand", "filter", "mark"],
};

const KIND_NAMES: Record<MoldKind, string> = { table: "a table", list: "a list", bars: "a bar chart", tree: "a tree" };

/** Why a kind of view cannot take a change, or undefined when it can. */
function blocked(kind: MoldKind, m: Mold): string | undefined {
  if (kind === "tree" && m.op === "filter" && m.keep) return "a tree can only hide nodes: showing only some would hide the nodes above them too";
  if (ALLOWED[kind].includes(m.op)) return undefined;
  switch (m.op) {
    case "move": case "hide": case "rename": return `${KIND_NAMES[kind]} has no columns to ${m.op}`;
    case "group": case "groupOrder": return "only a table groups its rows under headers";
    case "bars": return kind === "bars" ? "it is a bar chart already" : "only a table draws bars in its cells";
    case "expand": return "only a tree opens to a depth";
    case "sort": return "a tree keeps its own order";
    case "limit": return "a tree is not cut to its first few nodes; hide nodes by a rule instead";
    default: return `${KIND_NAMES[kind]} cannot take that change`;
  }
}

// Lists and bar charts are read as small tables (a list: `item` and `detail`; bars: `label` and `value`), so the same rules
// and the same table changes serve them; each grid row keeps the item it came from as its value.
function listGrid(s: List): Table {
  const detail = s.rows.some((r) => r.detail !== undefined && r.detail !== "");
  return {
    kind: "table",
    columns: detail ? ["item", "detail"] : ["item"],
    rows: s.rows.map((r) => ({ cells: detail ? [r.label, r.detail ?? ""] : [r.label], value: r, ...(r.tone ? { tone: r.tone, note: r.note } : {}) })),
  };
}

function barsGrid(s: Bars): Table {
  return { kind: "table", columns: ["label", "value"], rows: s.items.map((i) => ({ cells: [i.label, String(i.n)], value: i, ...(i.tone ? { tone: i.tone, note: i.note } : {}) })) };
}

const withMark = <T extends { tone?: Tone; note?: string }>(item: T, from: { tone?: Tone; note?: string }): T =>
  from.tone && (from.tone !== item.tone || from.note !== item.note) ? { ...item, tone: from.tone, note: from.note } : item;

const fromListGrid = (g: Table): List => ({ kind: "list", rows: g.rows.map((r) => withMark(r.value as Row, r)) });
const fromBarsGrid = (s: Bars, g: Table): Bars => ({ ...s, items: g.rows.map((r) => withMark(r.value as BarItem, r)) });

// Trees are changed lazily: a node's children are only read (and pruned or marked) when the tree opens it.
const nodeCell = (n: TreeNode, column: string): string | undefined =>
  lower(column) === "name" ? n.label : lower(column) === "detail" ? n.detail ?? "" : undefined;

function kidsOf(get: () => TreeNode[]): TreeNode[] {
  try { return get() ?? []; } catch { return []; }
}

const withKids = (n: TreeNode, f: (kids: TreeNode[]) => TreeNode[]): TreeNode => {
  const get = n.children;
  return get ? { ...n, children: () => f(kidsOf(get)) } : n;
};

type TestMold = Extract<Mold, { op: "filter" | "mark" }>;

function pruneNodes(nodes: TreeNode[], m: TestMold, today: Date): TreeNode[] {
  return nodes.filter((n) => !passes(m.test, nodeCell(n, m.column), today)).map((n) => withKids(n, (k) => pruneNodes(k, m, today)));
}

function markNodes(nodes: TreeNode[], m: Extract<Mold, { op: "mark" }>, today: Date): TreeNode[] {
  return nodes.map((n) => withKids(passes(m.test, nodeCell(n, m.column), today) ? { ...n, tone: m.tone, note: m.note } : n, (k) => markNodes(k, m, today)));
}

function applyToTree(t: Tree, m: Mold, today: Date): Tree {
  if (m.op === "expand") return { ...t, open: Math.max(0, Math.min(MAX_DEPTH, m.depth)) };
  if (m.op === "filter" && !m.keep) return { ...t, roots: pruneNodes(t.roots, m, today) };
  if (m.op === "mark") return { ...t, roots: markNodes(t.roots, m, today) };
  return t;
}

const kindOf = (spec: ViewSpec): MoldKind | undefined =>
  spec.kind === "table" || spec.kind === "list" || spec.kind === "bars" || spec.kind === "tree" ? spec.kind : undefined;

/** The spec with every change applied in order. Tables, lists, bar charts and trees change; any other spec is returned as it is. */
export function applyChanges(spec: ViewSpec, changes: readonly Change[] | undefined, today: Date = new Date()): ViewSpec {
  const kind = kindOf(spec);
  if (!kind || !changes?.length) return spec;
  const molds = changes.map((c) => c.mold).filter((m) => !blocked(kind, m));
  if (!molds.length) return spec;
  switch (spec.kind) {
    case "table": return molds.reduce((t, m) => applyToTable(t, m, today), spec);
    case "list": return fromListGrid(molds.reduce((t, m) => applyOne(t, m, today), listGrid(spec)));
    case "bars": return fromBarsGrid(spec, molds.reduce((t, m) => applyOne(t, m, today), barsGrid(spec)));
    case "tree": return molds.reduce((t, m) => applyToTree(t, m, today), spec);
    default: return spec;
  }
}

// --- reading stored changes ------------------------------------------------------------------------------------------------
const isStr = (x: unknown): x is string => typeof x === "string" && x.length > 0 && x.length <= 200;
const isNum = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
const TONES: readonly Tone[] = ["danger", "warn", "ok"];
const PARTS: readonly Part[] = ["Layout", "Rows", "Items", "Style"];

function cleanTest(x: unknown): CellTest | undefined {
  const t = x as { is?: unknown; value?: unknown; days?: unknown } | null;
  if (!t || typeof t !== "object") return undefined;
  if ((t.is === "eq" || t.is === "ne" || t.is === "contains") && typeof t.value === "string" && t.value.length <= 200) return { is: t.is, value: t.value };
  if ((t.is === "gt" || t.is === "lt") && isNum(t.value)) return { is: t.is, value: t.value };
  if (t.is === "past") return { is: "past" };
  if (t.is === "older" && isNum(t.days) && t.days >= 0) return { is: "older", days: t.days };
  return undefined;
}

function cleanMold(x: unknown): Mold | undefined {
  const m = x as Record<string, unknown> | null;
  if (!m || typeof m !== "object") return undefined;
  if (m.op === "limit") return isNum(m.n) && m.n >= 0 ? { op: "limit", n: Math.floor(m.n) } : undefined;
  if (m.op === "expand") return isNum(m.depth) && m.depth >= 0 && m.depth <= MAX_DEPTH ? { op: "expand", depth: Math.floor(m.depth) } : undefined;
  if (m.op === "groupOrder") {
    return (m.by === "name" || m.by === "size") && (m.dir === "asc" || m.dir === "desc") ? { op: "groupOrder", by: m.by, dir: m.dir } : undefined;
  }
  if (!isStr(m.column)) return undefined;
  const column = m.column;
  switch (m.op) {
    case "move": return m.to === "first" || m.to === "last" ? { op: "move", column, to: m.to } : undefined;
    case "hide": return { op: "hide", column };
    case "rename": return isStr(m.as) ? { op: "rename", column, as: m.as } : undefined;
    case "sort": return m.dir === "asc" || m.dir === "desc" ? { op: "sort", column, dir: m.dir } : undefined;
    case "group": {
      if (m.order === undefined) return { op: "group", column };
      const o = m.order as { by?: unknown; dir?: unknown } | null;
      return o && (o.by === "name" || o.by === "size") && (o.dir === "asc" || o.dir === "desc") ? { op: "group", column, order: { by: o.by, dir: o.dir } } : undefined;
    }
    case "bars": return { op: "bars", column };
    case "filter": { const test = cleanTest(m.test); return test && typeof m.keep === "boolean" ? { op: "filter", column, test, keep: m.keep } : undefined; }
    case "mark": {
      const test = cleanTest(m.test);
      return test && TONES.includes(m.tone as Tone) && isStr(m.note) ? { op: "mark", column, test, tone: m.tone as Tone, note: m.note } : undefined;
    }
    default: return undefined;
  }
}

/** Changes as stored, checked: anything that is not one of the known shapes is dropped. Changes are data and never run. */
export function cleanChanges(x: unknown): Change[] | undefined {
  if (!Array.isArray(x)) return undefined;
  const out: Change[] = [];
  for (const c of x.slice(0, 100)) {
    const v = c as { id?: unknown; says?: unknown; part?: unknown; mold?: unknown } | null;
    const mold = cleanMold(v?.mold);
    if (v && isStr(v.id) && isStr(v.says) && PARTS.includes(v.part as Part) && mold) out.push({ id: v.id, says: v.says, part: v.part as Part, mold });
  }
  return out.length ? out : undefined;
}

// --- reading a tree --------------------------------------------------------------------------------------------------------
/** One line of a tree as drawn: its words, its level (1 for the top) and its mark. */
export interface Line { label: string; detail?: string; level: number; tone?: Tone; note?: string }

/**
 * The tree's lines, depth first, opening `open` levels, stopping at `max` lines. Children are read with the same guard the tree
 * view uses (a child list that throws reads as none), so a large or endless tree is never walked past the bound.
 */
function walkTree(roots: TreeNode[], open: number, max: number): { node: TreeNode; level: number }[] {
  const out: { node: TreeNode; level: number }[] = [];
  const walk = (nodes: TreeNode[], level: number) => {
    for (const node of nodes) {
      if (out.length >= max) return;
      out.push({ node, level });
      if (level <= open && node.children) walk(kidsOf(node.children), level + 1);
    }
  };
  walk(roots, 1);
  return out;
}

const lineOf = ({ node, level }: { node: TreeNode; level: number }): Line => ({
  label: node.label, level, ...(node.detail === undefined ? {} : { detail: node.detail }), ...(node.tone ? { tone: node.tone, note: node.note } : {}),
});

/** A tree read as a small table of its first nodes (name and detail), to find the names and values a request means. */
function treeGrid(s: Tree): Table {
  const seen = walkTree(s.roots, LOOK_DEPTH, LOOK_NODES);
  const detail = seen.some((x) => x.node.detail !== undefined && x.node.detail !== "");
  return { kind: "table", columns: detail ? ["name", "detail"] : ["name"], rows: seen.map((x) => ({ cells: detail ? [x.node.label, x.node.detail ?? ""] : [x.node.label], value: x.node })) };
}

// --- understanding a request -----------------------------------------------------------------------------------------------
/** Words of a name: `dueDate`, `due_date` and `Due date` all read as `due date`. */
const words = (s: string): string[] =>
  s.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);

const phraseIn = (hay: string[], needle: string[]): boolean => {
  if (!needle.length) return false;
  for (let i = 0; i + needle.length <= hay.length; i++) if (needle.every((w, k) => hay[i + k] === w || hay[i + k] === `${w}s`)) return true;
  return false;
};

const STOP = new Set(["the", "a", "an", "of", "and", "or", "to", "in", "on", "by", "is", "it", "row", "rows", "column", "columns", "first", "last"]);

/** The column a piece of text names: a whole column name first (the longest wins), else one word of exactly one column. */
function findColumn(text: string, columns: string[]): string | undefined {
  const w = words(text);
  const whole = columns.filter((c) => phraseIn(w, words(c))).sort((a, b) => words(b).length - words(a).length);
  if (whole.length) return whole[0];
  const some = columns.filter((c) => words(c).some((cw) => cw.length >= 3 && !STOP.has(cw) && w.includes(cw)));
  return some.length === 1 ? some[0] : undefined;
}

/** The column a text names among fixed ones (a list's, a chart's, a tree's), by their words; the earliest named wins. */
function findAlias(text: string, aliases: Record<string, readonly string[]>, columns: string[]): string | undefined {
  const w = words(text);
  let best: { column: string; at: number } | undefined;
  for (const column of columns) {
    const at = w.findIndex((x) => (aliases[column] ?? []).includes(x));
    if (at >= 0 && (!best || at < best.at)) best = { column, at };
  }
  return best?.column;
}

const columnCells = (t: Table, column: string): string[] => { const i = columnIndex(t, column); return i < 0 ? [] : t.rows.map((r) => r.cells[i] ?? ""); };
const mostly = (cells: string[], f: (c: string) => boolean): boolean => cells.length > 0 && cells.filter((c) => c.trim() !== "").every(f) && cells.some((c) => c.trim() !== "");
const isDateColumn = (t: Table, c: string): boolean => mostly(columnCells(t, c), (x) => dayOf(x) !== undefined);
const isNumberColumn = (t: Table, c: string): boolean => mostly(columnCells(t, c), (x) => numberOf(x) !== undefined);

const quote = (s: string): string => `"${s}"`;

/** How the rules read one kind of view: as a table, with its own nouns and its own way to name a column. */
interface Ctx {
  kind: MoldKind;
  /** The view read as rows and columns. */
  t: Table;
  /** What its rows are called: row, item, bar, node. */
  one: string;
  many: string;
  /** The column a text names. */
  find(text: string): string | undefined;
  /** The column to look in when none is named (a list's item, a bar's label, a node's name). */
  fallback?: string;
  /** The column to compare numbers on when none is named. */
  numeric?: string;
  /** How a change names a column: `"due"` on a table, "the value" on a bar chart. */
  subject(column: string): string;
  /** Why a named column was not found. */
  noColumn: string;
  /** An earlier piece of the same request groups the rows, so an order for the groups goes with it. */
  grouping?: boolean;
}

const LIST_ALIASES = { item: ["label", "name", "names", "text", "title", "titles"], detail: ["detail", "details", "value", "values"] } as const;
const TREE_ALIASES = { name: ["name", "names", "label", "labels", "key", "keys"], detail: ["detail", "details", "value", "values"] } as const;
const BAR_ALIASES = { label: ["label", "labels", "name", "names"], value: ["value", "values", "size", "sizes", "count", "counts", "number", "numbers", "amount", "amounts", "total", "totals", "length", "lengths"] } as const;

function contextOf(spec: ViewSpec): Ctx | undefined {
  const numericOf = (t: Table, order: string[]): string | undefined => order.find((c) => t.columns.includes(c) && isNumberColumn(t, c));
  switch (spec.kind) {
    case "table":
      return { kind: "table", t: spec, one: "row", many: "rows", find: (x) => findColumn(x, spec.columns), subject: quote, noColumn: "no column in this view is called that" };
    case "list": {
      const t = listGrid(spec);
      return {
        kind: "list", t, one: "item", many: "items", find: (x) => findAlias(x, LIST_ALIASES, t.columns), fallback: "item", numeric: numericOf(t, ["detail", "item"]),
        subject: (c) => (c === "detail" ? "the detail" : "the item"), noColumn: "a list item has only its text and its detail",
      };
    }
    case "bars": {
      const t = barsGrid(spec);
      const unit = spec.unit ? { value: [...BAR_ALIASES.value, ...words(spec.unit)] } : {};
      return {
        kind: "bars", t, one: "bar", many: "bars", find: (x) => findAlias(x, { ...BAR_ALIASES, ...unit }, t.columns), fallback: "label", numeric: "value",
        subject: (c) => (c === "value" ? "the value" : "the label"), noColumn: "a bar has only its label and its value",
      };
    }
    case "tree": {
      const t = treeGrid(spec);
      return {
        kind: "tree", t, one: "node", many: "nodes", find: (x) => findAlias(x, TREE_ALIASES, t.columns), fallback: "name", numeric: numericOf(t, ["detail", "name"]),
        subject: (c) => (c === "detail" ? "the detail" : "the name"), noColumn: "a node has only its name and its detail",
      };
    }
    default: return undefined;
  }
}

/** The date column a request about lateness means: the one it names, else one called due or deadline, else the only date column. */
function dateColumn(ctx: Ctx, text: string): string | undefined {
  const t = ctx.t;
  const named = ctx.find(text);
  if (named && isDateColumn(t, named)) return named;
  const dates = t.columns.filter((c) => isDateColumn(t, c));
  const due = dates.find((c) => words(c).some((w) => w === "due" || w === "deadline"));
  return due ?? (dates.length === 1 ? dates[0] : undefined);
}

/** A cell value the text names, in one column: "hide shipped orders" names `shipped` in Status. Longest value wins. */
function findValue(t: Table, text: string): { column: string; value: string } | undefined {
  const w = words(text);
  let best: { column: string; value: string } | undefined;
  for (const column of t.columns) {
    if (isNumberColumn(t, column) || isDateColumn(t, column)) continue;
    for (const cell of new Set(columnCells(t, column))) {
      const cw = words(cell);
      if (!cw.length || cell.length < 2 || cell.length > 40 || !phraseIn(w, cw)) continue;
      if (!best || cell.length > best.value.length) best = { column, value: cell };
    }
  }
  return best;
}

/** What a test says, in words. `subject` names the column (by default the column's name in quotes). */
export function describeTest(column: string, test: CellTest, subject: string = quote(column)): string {
  const c = subject;
  switch (test.is) {
    case "eq": return `${c} is ${test.value}`;
    case "ne": return `${c} is not ${test.value}`;
    case "contains": return `${c} contains ${test.value}`;
    case "gt": return `${c} is over ${test.value}`;
    case "lt": return `${c} is under ${test.value}`;
    case "past": return `${c} is before today`;
    case "older": return `${c} is more than ${test.days} days ago`;
  }
}

interface Condition { column: string; test: CellTest; note: string }

const cap1 = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** The words at the end of `text` that a match on its lower-case copy found, in their own case, without quotes or trailing words. */
function tailOf(text: string, length: number): string {
  let raw = text.trim().slice(text.trim().length - length).trim().replace(/^["']|["']$/g, "");
  for (let k = 0; k < 2; k++) raw = raw.replace(/\s+(?:rows?|items?|bars?|nodes?|red|green|orange|amber|yellow)$/i, "").replace(/["']$/, "").trim();
  return raw;
}

const COMPARE = /\b(over|above|more than|greater than|bigger than|under|below|less than|smaller than)\s+\$?(-?\d+(?:\.\d+)?)\b/;
const isMore = (word: string): boolean => /over|above|more|greater|bigger/.test(word);

/** What rows a piece of text picks out, or a reason it could not tell. */
function findCondition(ctx: Ctx, text: string): Condition | string {
  const t = ctx.t;
  const c = lower(text);
  const col = ctx.find(text);
  // "where status is not shipped", "if owner is Maya", "when customer = Ada", "where total is over 100"
  const is = /\b(?:where|when|if|whose|with)\s+(.+?)\s+(is not|isn't|is|=|equals|contains)\s+(.+)$/.exec(c);
  if (is) {
    const column = ctx.find(is[1]);
    if (!column) return ctx.noColumn;
    const raw = tailOf(text, is[3].length);
    const op = is[2] === "contains" ? "contains" : is[2] === "is not" || is[2] === "isn't" ? "ne" : "eq";
    const cmp = COMPARE.exec(lower(raw));
    if (op === "eq" && cmp && cmp.index === 0) {
      if (!isNumberColumn(t, column)) return `${ctx.subject(column)} does not hold numbers`;
      const n = Number(cmp[2]);
      return { column, test: { is: isMore(cmp[1]) ? "gt" : "lt", value: n }, note: `${isMore(cmp[1]) ? "Over" : "Under"} ${n}` };
    }
    const num = numberOf(raw);
    if (op === "eq" && num !== undefined && isNumberColumn(t, column)) return { column, test: { is: "eq", value: raw }, note: `${cap1(column)} ${raw}` };
    return { column, test: { is: op, value: raw }, note: op === "ne" ? `Not ${raw}` : cap1(raw) };
  }
  // "named node_modules", "called Maya", "containing error", "that contain test", "matching draft"
  const named = /\b(named|called|labell?ed|containing|that contains?|which contains?|matching|that match(?:es)?)\s+(.+)$/.exec(c);
  if (named) {
    const column = col ?? ctx.fallback;
    if (!column) return "it does not say which column to look in";
    const raw = tailOf(text, named[2].length);
    if (!raw) return `it does not say which ${ctx.many}`;
    const exact = /^(named|called|labell?ed)$/.test(named[1]);
    return { column, test: { is: exact ? "eq" : "contains", value: raw }, note: cap1(raw) };
  }
  // "older than 7 days"
  const older = /\b(?:older than|more than|over)\s+(\d+)\s+days?\b/.exec(c);
  if (older) {
    const days = Number(older[1]);
    const dc = dateColumn(ctx, text);
    if (dc) return { column: dc, test: { is: "older", days }, note: `Over ${days} days` };
    const nc = col && isNumberColumn(t, col) ? col : t.columns.find((x) => isNumberColumn(t, x) && words(x).some((w) => w === "age" || w === "days"));
    if (nc) return { column: nc, test: { is: "gt", value: days }, note: `Over ${days} days` };
    return `no ${ctx.kind === "table" ? "column in this view" : ctx.one} holds dates or ages`;
  }
  // a value in the view: "shipped", "Ada"
  const value = findValue(t, text);
  if (value) return { column: value.column, test: { is: "eq", value: value.value }, note: cap1(value.value) };
  // "overdue", "past due", "late"
  if (/\b(overdue|past due|late|in the past|before today|expired)\b/.test(c)) {
    const dc = dateColumn(ctx, text);
    return dc ? { column: dc, test: { is: "past" }, note: "Overdue" } : `no ${ctx.kind === "table" ? "column in this view" : ctx.one} holds dates`;
  }
  // "total over 100", "amount under 50", "bars over 100"
  const cmp = COMPARE.exec(c);
  if (cmp) {
    const n = Number(cmp[2]);
    const gt = isMore(cmp[1]);
    const nc = col ? (isNumberColumn(t, col) ? col : undefined) : ctx.numeric;
    if (!nc) return col ? `${ctx.subject(col)} does not hold numbers` : ctx.kind === "table" ? "it does not say which column to compare" : `no ${ctx.one} here holds a number`;
    return { column: nc, test: { is: gt ? "gt" : "lt", value: n }, note: `${gt ? "Over" : "Under"} ${n}` };
  }
  return `it does not say which ${ctx.many}`;
}

const TONE_WORDS: [RegExp, Tone][] = [[/\b(red|danger|bad)\b/, "danger"], [/\b(green|good)\b/, "ok"], [/\b(orange|amber|yellow|warn|warning)\b/, "warn"]];
const toneOf = (c: string): Tone => TONE_WORDS.find(([re]) => re.test(c))?.[1] ?? "warn";
const TONE_NAMES: Record<Tone, string> = { danger: "red", warn: "orange", ok: "green" };
export const toneName = (t: Tone): string => TONE_NAMES[t];

/** Splits a request into pieces at commas, semicolons, full stops, "and", "then", "also" and "plus". */
export function clauses(request: string): string[] {
  const parts = request
    .split(/\s*(?:[,;]|\.(?=\s|$)|\band then\b|\bthen\b|\band\b|\balso\b|\bplus\b)\s*/i)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  // "sort by total, highest first": a direction on its own belongs to the piece before it.
  const out: string[] = [];
  for (const p of parts) {
    if (out.length && /^(?:(?:highest|lowest|largest|smallest|biggest|newest|oldest|latest|earliest)\s+first|(?:asc|desc)(?:ending)?|a to z|z to a|high to low|low to high)$/i.test(p)) out[out.length - 1] += `, ${p}`;
    else out.push(p);
  }
  return out;
}

type Found = { says: string; part: Part; mold: Mold };
type Rule = (clause: string, ctx: Ctx) => Found | string | undefined;

const FIRST = /\b(first|at the (?:start|front|beginning)|on the left|leftmost|to the (?:left|front))\b/;
const LAST = /\b(last|at the end|on the right|rightmost|to the (?:right|end))\b/;
const DESC = /\b(desc|descending|highest|largest|biggest|newest|latest|most recent|reverse|z to a|high to low|big to small)\b/;
const NUMBER_WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
const countOf = (w: string): number | undefined => (/^\d+$/.test(w) ? Number(w) : NUMBER_WORDS.indexOf(w) >= 0 ? NUMBER_WORDS.indexOf(w) : undefined);
const levels = (n: number): string => (n === 1 ? "1 level" : `${n} levels`);

const RULES: Rule[] = [
  // "open two levels", "expand to depth 3", "expand everything", "collapse all"
  (c, ctx) => {
    const l = lower(c);
    const verb = /\b(expand|unfold|collapse|fold)\b/.test(l) || (/\b(open|show|close)\b/.test(l) && /\b(levels?|depth|deep|everything|every level)\b/.test(l));
    if (!verb) return undefined;
    let depth: number | undefined;
    if (/\b(collapse|fold|close)\b/.test(l) && !/\bunfold\b/.test(l)) depth = 0;
    else if (/\b(all|everything|every level|fully|whole tree)\b/.test(l)) depth = MAX_DEPTH;
    else {
      const m = /\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s+levels?\b/.exec(l) ?? /\bdepth\s+(?:of\s+)?(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\b/.exec(l)
        ?? /\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s+deep\b/.exec(l);
      depth = m ? countOf(m[1]) : /\b(expand|unfold|open)\b/.test(l) && /\b(tree|nodes?|top)\b/.test(l) ? 1 : undefined;
    }
    if (depth === undefined) return "it does not say how many levels to open";
    if (ctx.kind !== "tree") return "only a tree opens to a depth";
    const d = Math.min(MAX_DEPTH, depth);
    const says = d === 0 ? "Close every level of the tree" : depth > MAX_DEPTH || /\b(all|everything|every level|fully|whole tree)\b/.test(l)
      ? `Open every level of the tree, up to ${MAX_DEPTH} deep` : `Open the tree ${levels(d)} deep`;
    return { says, part: "Layout", mold: { op: "expand", depth: d } };
  },
  // "show only the first 5", "top 10 rows"
  (c, ctx) => {
    const m = /\b(?:first|top)\s+(\d+)\b/.exec(lower(c));
    if (!m || !/\b(only|just|show|keep|limit|top)\b/.test(lower(c))) return undefined;
    const n = Number(m[1]);
    return { says: `Show only the first ${n} ${n === 1 ? ctx.one : ctx.many}`, part: "Rows", mold: { op: "limit", n } };
  },
  // "rename total to Amount"
  (c, ctx) => {
    const m = /\brename\s+(?:the\s+)?(.+?)\s+(?:column\s+)?(?:to|as)\s+(.+)$/i.exec(c.trim());
    if (!m) return undefined;
    if (ctx.kind !== "table") return `${KIND_NAMES[ctx.kind]} has no columns to rename`;
    const column = ctx.find(m[1]);
    if (!column) return ctx.noColumn;
    const as = m[2].trim().replace(/^["']|["']$/g, "").replace(/\s+column$/i, "");
    if (!as) return "it does not say the new name";
    return { says: `Rename ${quote(column)} to ${quote(as)}`, part: "Layout", mold: { op: "rename", column, as } };
  },
  // "put the due date first", "move status to the end"
  (c, ctx) => {
    const l = lower(c);
    if (!/\b(put|move|show|place|bring|start with|end with)\b/.test(l) || !(FIRST.test(l) || LAST.test(l) || /\b(start|end) with\b/.test(l))) return undefined;
    if (/\b(?:first|top)\s+\d+\b/.test(l)) return undefined;
    if (ctx.kind !== "table") return `${KIND_NAMES[ctx.kind]} has no columns to move`;
    const column = ctx.find(c);
    if (!column) return ctx.noColumn;
    const to = /\bend with\b/.test(l) || (LAST.test(l) && !FIRST.test(l)) ? "last" : "first";
    return { says: `Put ${quote(column)} ${to}`, part: "Layout", mold: { op: "move", column, to } };
  },
  // "show amounts as bars", "draw the total as bars", "bars in the total column": a small bar beside each number
  (c, ctx) => {
    const l = lower(c);
    if (!/\bbars?\b/.test(l) || !(/\bas (?:(?:a|small|little|tiny)\s+)*bars?\b/.test(l) || /\bbars? (?:in|inside|for|on)\b/.test(l) || /\bin-?cell bars?\b/.test(l))) return undefined;
    if (ctx.kind === "bars") return "it is a bar chart already";
    if (ctx.kind !== "table") return "only a table draws bars in its cells";
    const t = ctx.t;
    const numbers = t.columns.filter((x) => isNumberColumn(t, x));
    const column = ctx.find(c) ?? (numbers.length === 1 ? numbers[0] : undefined);
    if (!column) return numbers.length ? "it does not say which column to draw as bars" : "no column in this view holds numbers";
    if (!isNumberColumn(t, column)) return `${quote(column)} does not hold numbers`;
    return { says: `Draw ${quote(column)} as a small bar in each cell, beside the number`, part: "Style", mold: { op: "bars", column } };
  },
  // "groups by size", "largest groups first", "groups A to Z", "order the groups Z to A"
  (c, ctx) => {
    const l = lower(c);
    if (!/\b(groups|group order)\b/.test(l)) return undefined;
    const bySize = /\b(size|sizes|biggest|largest|smallest|most rows|fewest|count|counts)\b/.test(l);
    const byName = /\b(a to z|z to a|alphabetical(?:ly)?|by (?:their )?names?)\b/.test(l);
    if (!bySize && !byName) return "it does not say how to order the groups: by size, or A to Z";
    if (ctx.kind !== "table") return "only a table groups its rows under headers";
    if (ctx.t.groupBy === undefined && !ctx.grouping) return "the rows are not grouped yet: group them by a column first";
    const order: GroupOrder = bySize
      ? { by: "size", dir: /\b(smallest|fewest|least|ascending|small to big|low to high)\b/.test(l) ? "asc" : "desc" }
      : { by: "name", dir: /\b(z to a|reverse|descending)\b/.test(l) ? "desc" : "asc" };
    return { says: `Order the groups ${orderWords(order)}`, part: "Rows", mold: { op: "groupOrder", ...order } };
  },
  // "group by owner": rows under a header per owner, with a count
  (c, ctx) => {
    const l = lower(c);
    if (!/\bgroup(?:ed)?\b/.test(l)) return undefined;
    if (ctx.kind !== "table") return "only a table groups its rows under headers";
    const column = ctx.find(c);
    if (!column) return ctx.noColumn;
    return { says: `Group rows by ${quote(column)}, under a header with a count for each`, part: "Rows", mold: { op: "group", column } };
  },
  // "sort by total", "order by due date, newest first", "sort bars highest first", "sort A to Z"
  (c, ctx) => {
    const l = lower(c);
    if (!/\b(sort|order|rank)\b/.test(l)) return undefined;
    if (ctx.kind === "tree") return "a tree keeps its own order";
    const byName = /\b(a to z|z to a|alphabetical(?:ly)?|alphabet)\b/.test(l);
    const column = ctx.find(c) ?? (ctx.kind === "bars" && !byName ? "value" : ctx.fallback);
    if (!column) return ctx.noColumn;
    const dir = DESC.test(l) ? "desc" : "asc";
    const t = ctx.t;
    const kind = isDateColumn(t, column) ? (dir === "asc" ? "oldest first" : "newest first")
      : isNumberColumn(t, column) ? (dir === "asc" ? "lowest first" : "highest first")
      : dir === "asc" ? "A to Z" : "Z to A";
    const by = ctx.kind === "table" ? `rows by ${quote(column)}` : `${ctx.many} by ${ctx.subject(column)}`;
    return { says: `Sort ${by}, ${kind}`, part: "Rows", mold: { op: "sort", column, dir } };
  },
  // "make overdue rows red", "highlight shipped orders", "colour bars over 100 red", "mark nodes named test orange"
  (c, ctx) => {
    const l = lower(c);
    if (!/\b(red|green|orange|amber|yellow|highlight|mark|flag|warn|colou?r)\b/.test(l)) return undefined;
    const cond = findCondition(ctx, c);
    if (typeof cond === "string") return cond;
    const tone = toneOf(l);
    const verb = ctx.kind === "bars" ? "Colour" : "Mark";
    return {
      says: `${verb} ${ctx.many} ${toneName(tone)}, with the word ${quote(cond.note)}, where ${describeTest(cond.column, cond.test, ctx.subject(cond.column))}`,
      part: "Style",
      mold: { op: "mark", column: cond.column, test: cond.test, tone, note: cond.note },
    };
  },
  // "hide the status column", "hide shipped orders", "remove rows where total is 0", "hide nodes named node_modules"
  (c, ctx) => {
    const l = lower(c);
    if (!/\b(hide|remove|drop|without|exclude|filter out|skip|leave out)\b/.test(l)) return undefined;
    const column = ctx.find(c);
    const aboutRows = /\b(rows?|orders?|items?|bars?|nodes?|entries|records|where|when|if|whose|over|under|older|overdue|late|named|called|containing|contains?|matching)\b/.test(l);
    if (column && (/\bcolumns?\b/.test(l) || !aboutRows) && !findValue(ctx.t, c)) return { says: `Hide the ${quote(column)} column`, part: "Layout", mold: { op: "hide", column } };
    const cond = findCondition(ctx, c);
    if (typeof cond === "string") return column ? undefined : cond;
    const under = ctx.kind === "tree" ? ", with everything under them" : "";
    return { says: `Hide ${ctx.many} where ${describeTest(cond.column, cond.test, ctx.subject(cond.column))}${under}`, part: "Rows", mold: { op: "filter", column: cond.column, test: cond.test, keep: false } };
  },
  // "show only open orders", "only rows where owner is Maya", "only bars over 10"
  (c, ctx) => {
    const l = lower(c);
    if (!/\bonly\b/.test(l)) return undefined;
    const cond = findCondition(ctx, c);
    if (typeof cond === "string") return cond;
    return { says: `Show only ${ctx.many} where ${describeTest(cond.column, cond.test, ctx.subject(cond.column))}`, part: "Rows", mold: { op: "filter", column: cond.column, test: cond.test, keep: true } };
  },
];

/** How groups are ordered, in words: "by size, largest first", "A to Z". */
export const orderWords = (o: GroupOrder): string =>
  o.by === "size" ? `by size, ${o.dir === "asc" ? "smallest" : "largest"} first` : o.dir === "asc" ? "A to Z" : "Z to A";

/** A view as a string that changes only when what it shows changes (live values left out; a tree read to a bound). */
function fingerprint(spec: ViewSpec): string {
  if (spec.kind === "tree") return JSON.stringify({ open: spec.open ?? 0, lines: walkTree(spec.roots, LOOK_DEPTH, LOOK_NODES).map(lineOf) });
  return JSON.stringify(spec, (k, v) => (k === "value" ? undefined : v));
}

const OTHER_KINDS: Record<string, string> = { text: "text", code: "code", graph: "a graph", treemap: "a treemap" };

/** What can be asked of each kind of view, in words, for the line under pieces that were not understood. */
export function understands(kind: ViewSpec["kind"]): string {
  switch (kind) {
    case "table": return 'put or move a column first or last, rename or hide a column, sort by a column, group rows by a column under headers with a count, order the groups ("groups by size", "groups A to Z"), hide rows or show only rows (by a value, "overdue", "older than 7 days", "over 100"), mark rows red, orange or green, draw a number column as small bars in its cells ("show total as bars"), and show only the first few rows.';
    case "list": return 'sort the items (A to Z, or by their detail), hide items or show only items (by a value, "named …", "containing …", "over 100"), mark items red, orange or green, and show only the first few.';
    case "bars": return 'sort the bars (highest first, or A to Z), hide bars or show only bars (by a label, "over 100", "under 5"), colour bars red, orange or green with a word, and show only the first few.';
    case "tree": return 'open the tree a number of levels deep ("open two levels", "expand everything", "collapse all"), hide nodes ("named …", "containing …") with everything under them, and mark nodes red, orange or green.';
    default: return "changes to table, list, bar chart and tree views.";
  }
}

/**
 * Turns a request into changes to a view, one per piece of the request it understood, and says plainly which pieces it did
 * not. `spec` is the view as it looks now (with the changes already accepted), so names and values are the ones shown. A
 * change that would not alter what is shown is left out and said so. Nothing is applied here.
 */
export function propose(request: string, spec: ViewSpec, today: Date = new Date()): Proposal {
  if (!request.trim()) return { hunks: [], notUnderstood: [] };
  const ctx = contextOf(spec);
  if (!ctx) return { hunks: [], notUnderstood: [], reason: `Changes by talking work on table, list, bar chart and tree views; this view is ${OTHER_KINDS[spec.kind] ?? spec.kind}.` };
  const hunks: Change[] = [];
  const notUnderstood: NotUnderstood[] = [];
  const seen = new Set<string>();
  const now = fingerprint(spec);
  for (const clause of clauses(request)) {
    let found: Found | undefined;
    let why: string | undefined;
    for (const rule of RULES) {
      const r = rule(clause, ctx);
      if (r === undefined) continue;
      if (typeof r === "string") { why ??= r; continue; }
      const no = blocked(ctx.kind, r.mold);
      if (no) { why ??= no; continue; }
      found = ctx.kind !== "table" && r.part === "Rows" ? { ...r, part: "Items" } : r;
      break;
    }
    if (!found) { notUnderstood.push({ text: clause, why: why ?? "none of the changes I know fits it" }); continue; }
    if (found.mold.op === "group") ctx.grouping = true;
    // "Group by owner, largest groups first": the order goes with the group it orders, as one change.
    const m = found.mold;
    const g = m.op === "groupOrder" ? hunks.findIndex((h) => h.mold.op === "group") : -1;
    if (m.op === "groupOrder" && g >= 0) {
      const h = hunks[g];
      if (h.mold.op === "group") hunks[g] = { ...h, says: `${h.says}, the groups ${orderWords(m)}`, mold: { ...h.mold, order: { by: m.by, dir: m.dir } } };
      continue;
    }
    const key = JSON.stringify(found.mold);
    if (seen.has(key)) continue;
    seen.add(key);
    if (fingerprint(applyChanges(spec, [{ id: "", ...found }], today)) === now) {
      notUnderstood.push({ text: clause, why: "the view already looks like that" });
      continue;
    }
    hunks.push({ id: `h${hunks.length + 1}`, ...found });
  }
  return { hunks, notUnderstood };
}

/** The next free id for an accepted change on a tool (`c1`, `c2`, ...). */
export function nextChangeId(changes: readonly Change[] | undefined): string {
  const used = new Set((changes ?? []).map((c) => c.id));
  for (let n = 1; ; n++) if (!used.has(`c${n}`)) return `c${n}`;
}

const shortLabel = (s: string | undefined): s is string => !!s && s.trim().length >= 2 && s.length <= 20 && !/["',;.]/.test(s) && !/\b(and|then|also|plus)\b/i.test(s);

/** Suggestions for the request box, built from the view's own columns, items or nodes, so each one can be understood. */
export function suggestions(spec: ViewSpec, today: Date = new Date()): string[] {
  const understood = (s: string): boolean => { const p = propose(s, spec, today); return p.hunks.length > 0 && p.notUnderstood.length === 0; };
  switch (spec.kind) {
    case "table": {
      if (spec.columns.length < 2) return [];
      const ctx = contextOf(spec);
      const t = spec;
      const out: string[] = [];
      const last = t.columns[t.columns.length - 1];
      out.push(`Put ${last} first`);
      if (ctx && dateColumn(ctx, "")) out.push("Make overdue rows red");
      const nc = t.columns.find((c) => isNumberColumn(t, c));
      if (nc) out.push(`Sort by ${nc}, highest first`);
      const text = t.columns.find((c) => !isNumberColumn(t, c) && !isDateColumn(t, c) && new Set(columnCells(t, c)).size < t.rows.length);
      if (text) {
        const v = columnCells(t, text).find((x) => x.trim().length >= 2 && x.length <= 20);
        if (v) out.push(`Hide ${v} rows`);
      }
      return out.slice(0, 3);
    }
    case "list": {
      if (spec.rows.length < 2) return [];
      const label = spec.rows.map((r) => r.label).find(shortLabel);
      const ideas = ["Sort A to Z", ...(spec.rows.length > 5 ? ["Show only the first 5"] : []), ...(label ? [`Mark ${label} green`] : [])];
      return ideas.filter(understood).slice(0, 3);
    }
    case "bars": {
      if (spec.items.length < 2) return [];
      const ns = spec.items.map((i) => i.n).sort((a, b) => a - b);
      const mid = Math.floor(ns[Math.floor(ns.length / 2)] ?? 0);
      const ideas = ["Sort bars highest first", ...(spec.items.length > 5 ? ["Show only the top 5"] : []), `Colour bars over ${mid} orange`];
      return ideas.filter(understood).slice(0, 3);
    }
    case "tree": {
      const seen = walkTree(spec.roots, 2, 50);
      const label = (seen.find((x) => x.level === 2 && shortLabel(x.node.label)) ?? seen.find((x) => shortLabel(x.node.label)))?.node.label;
      const ideas = ["Open two levels", ...(label ? [`Hide nodes named ${label}`] : []), "Collapse all"];
      return ideas.filter(understood).slice(0, 3);
    }
    default: return [];
  }
}

/** Moldable's own Labs switch for this feature (manifest `settings`), also in Settings › Labs. */
export const MOLD_TALK_LAB = "labsMoldTalk";

/** On only when the setting is `true`; anything else (missing, malformed) reads as off. */
export const moldTalkOn = (settings: unknown): boolean =>
  !!settings && typeof settings === "object" && (settings as Record<string, unknown>)[MOLD_TALK_LAB] === true;

// --- previews --------------------------------------------------------------------------------------------------------------
/** A tree drawn as still lines for a preview. */
export interface Outline { kind: "outline"; lines: Line[] }

/** What a before or after shows: a small table, list or bar chart of the same kind as the view, or a tree's lines. */
export type Still = Table | List | Bars | Outline;

/** What a proposed change looks like: the part of the view it touches, before and after, and one line saying what moves. */
export interface HunkPreview { before: Still; after: Still; summary: string }

const SHOWN = 4;
const SHOWN_GROUPED = 6;
const SHOWN_LINES = 8;
const pick = (t: Table, rows: Table["rows"], n = SHOWN): Table => ({ ...t, rows: rows.slice(0, n) });
const count = (n: number, one: string, many: string): string => (n === 1 ? `1 ${one}` : `${n} ${many}`);

/** The before and after of one change on a table (a list or a bar chart read as one), in that view's own words. */
function gridPreview(spec: Table, m: Mold, ctx: Pick<Ctx, "one" | "many" | "subject">, today: Date): { before: Table; after: Table; summary: string } {
  const after = applyToTable(spec, m, today);
  const rows = (n: number) => count(n, ctx.one, ctx.many);
  const shown = spec.groupBy !== undefined || after.groupBy !== undefined ? SHOWN_GROUPED : SHOWN;
  const plain = (summary: string) => ({ before: pick(spec, spec.rows, shown), after: pick(after, after.rows, shown), summary });
  switch (m.op) {
    case "move": return plain(`${quote(m.column)} moves from column ${columnIndex(spec, m.column) + 1} to column ${columnIndex(after, m.column) + 1}.`);
    case "hide": return plain(`${spec.columns.length} columns become ${after.columns.length}; no row is removed.`);
    case "rename": return plain(`${quote(m.column)} is shown as ${quote(m.as)}; the data stays the same.`);
    case "sort": return plain(`The same ${rows(spec.rows.length)}, in a new order${after.groupBy !== undefined ? " within each group" : ""}.`);
    case "limit": return plain(`${rows(spec.rows.length)} become ${rows(after.rows.length)}.`);
    case "expand": return plain("Nothing changes.");
    case "bars": {
      const max = after.bars?.find((b) => lower(b.column) === lower(m.column))?.max ?? 0;
      return plain(`${quote(m.column)} gets a small bar beside each number, scaled to the largest (${max}); the numbers stay as they are.`);
    }
    case "groupOrder": {
      const groups = after.groups ?? [];
      const named = groups.slice(0, 5).map((g) => `${groupName(g.key)} (${g.size})`).join(", ");
      const more = groups.length > 5 ? `, and ${groups.length - 5} more` : "";
      return plain(groups.length ? `The same ${rows(spec.rows.length)}; the groups go ${orderWords(m)}: ${named}${more}.` : "The rows are not grouped, so nothing moves.");
    }
    case "group": {
      const groups = after.groups ?? [];
      const named = groups.slice(0, 5).map((g) => `${groupName(g.key)} (${g.size})`).join(", ");
      const more = groups.length > 5 ? `, and ${groups.length - 5} more` : "";
      return plain(`The same ${rows(spec.rows.length)}, under ${count(groups.length, "header", "headers")} by ${quote(after.groupBy ?? m.column)}: ${named}${more}.`);
    }
    case "filter": {
      const kept = new Set(after.rows);
      const gone = spec.rows.filter((r) => !kept.has(r));
      return { before: pick(spec, gone.length ? gone : spec.rows), after: pick(after, after.rows, shown), summary: `${rows(spec.rows.length)} become ${rows(after.rows.length)}. Before shows the ${ctx.many} that would be hidden.` };
    }
    case "mark": {
      const idx = after.rows.map((r, i) => (r.tone !== spec.rows[i]?.tone || r.note !== spec.rows[i]?.note ? i : -1)).filter((i) => i >= 0);
      const n = idx.length;
      return {
        before: pick(spec, idx.map((i) => spec.rows[i])),
        after: pick(after, idx.map((i) => after.rows[i])),
        summary: n ? `${rows(n)} of ${spec.rows.length} would be marked ${toneName(m.tone)} with ${quote(m.note)}.` : `No ${ctx.one} is marked right now.`,
      };
    }
  }
}

/** The before and after of one change on a tree: the lines it opens, or the nodes it hides or marks. */
function treePreview(spec: Tree, m: Mold, today: Date): HunkPreview {
  const after = applyToTree(spec, m, today);
  const outline = (roots: TreeNode[], open: number, n: number): Outline => ({ kind: "outline", lines: walkTree(roots, open, n).map(lineOf) });
  const open = spec.open ?? 0;
  if (m.op === "expand") {
    const cap = LOOK_NODES;
    const b = walkTree(spec.roots, open, cap).length, a = walkTree(after.roots, after.open ?? 0, cap).length;
    const n = (x: number) => (x >= cap ? `${cap} or more lines` : count(x, "line", "lines"));
    return { before: outline(spec.roots, open, SHOWN_LINES), after: outline(after.roots, after.open ?? 0, SHOWN_LINES), summary: `${n(b)} show now and ${n(a)} after; no node is hidden.` };
  }
  if (m.op !== "filter" && m.op !== "mark") return { before: outline(spec.roots, open, SHOWN_LINES), after: outline(after.roots, open, SHOWN_LINES), summary: "Nothing changes." };
  const seen = walkTree(spec.roots, LOOK_DEPTH, LOOK_NODES);
  const hits = seen.filter((x) => passes(m.test, nodeCell(x.node, m.column), today));
  const looked = seen.length >= LOOK_NODES ? ` (I looked through the first ${LOOK_NODES} nodes, ${LOOK_DEPTH} levels deep)` : "";
  if (m.op === "filter") {
    return {
      before: { kind: "outline", lines: hits.slice(0, SHOWN).map(lineOf) },
      after: outline(after.roots, Math.max(open, 1), SHOWN_LINES),
      summary: `${count(hits.length, "node matches", "nodes match")} and would be hidden, with everything under ${hits.length === 1 ? "it" : "them"}${looked}. Before shows ${hits.length === 1 ? "it" : "them"}.`,
    };
  }
  const marked = hits.slice(0, SHOWN).map((x) => ({ ...lineOf(x), tone: m.tone, note: m.note }));
  return {
    before: { kind: "outline", lines: hits.slice(0, SHOWN).map(lineOf) },
    after: { kind: "outline", lines: marked },
    summary: hits.length ? `${count(hits.length, "node", "nodes")} would be marked ${toneName(m.tone)} with ${quote(m.note)}${looked}.` : "No node is marked right now.",
  };
}

/**
 * The before and after of one change on the view as it is now. Column changes show the header and the first rows; a group
 * shows the first rows under their headers; a mark shows what it marks; a filter shows what it hides (or keeps); a tree shows
 * its lines. Returns undefined for a view that cannot be changed by talking.
 */
export function hunkPreview(spec: ViewSpec, change: Change, today: Date = new Date()): HunkPreview | undefined {
  const ctx = contextOf(spec);
  if (!ctx || blocked(ctx.kind, change.mold)) return undefined;
  switch (spec.kind) {
    case "table": return gridPreview(spec, change.mold, ctx, today);
    case "list": { const p = gridPreview(ctx.t, change.mold, ctx, today); return { before: fromListGrid(p.before), after: fromListGrid(p.after), summary: p.summary }; }
    case "bars": { const p = gridPreview(ctx.t, change.mold, ctx, today); return { before: fromBarsGrid(spec, p.before), after: fromBarsGrid(spec, p.after), summary: p.summary }; }
    case "tree": return treePreview(spec, change.mold, today);
    default: return undefined;
  }
}
