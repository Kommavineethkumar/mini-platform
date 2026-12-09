// Moldable by talking (Labs, Moldable's own `labsMoldTalk` setting; apps.html "Moldable by talking").
//
// A person says how a saved table view should change ("put the due date first and make overdue rows red"). This file turns
// the sentence into small, separate changes (hunks) with a fixed set of local rules: no model, no network. Each change is
// data, never code: it moves, hides or renames a column, sorts, filters or limits rows, or marks rows with a tone and a
// word. A change is only proposed here; the UI shows it before and after, and it is kept only when the person accepts it.
// Accepted changes live on the tool (`Tool.changes`) and are applied, in order, to the spec the view builds, so each one can
// be undone on its own. Pure TypeScript with no DOM or host imports, like the rest of `core`.
import type { ViewSpec } from "./views";

export type Tone = "danger" | "warn" | "ok";

/** A test on one cell, read as text. Dates are read from ISO text (`2026-12-08`, or anything `Date.parse` reads). */
export type CellTest =
  | { is: "eq" | "ne" | "contains"; value: string }
  | { is: "gt" | "lt"; value: number }
  | { is: "past" }
  | { is: "older"; days: number };

export type Mold =
  | { op: "move"; column: string; to: "first" | "last" }
  | { op: "hide"; column: string }
  | { op: "rename"; column: string; as: string }
  | { op: "sort"; column: string; dir: "asc" | "desc" }
  | { op: "filter"; column: string; test: CellTest; keep: boolean }
  | { op: "mark"; column: string; test: CellTest; tone: Tone; note: string }
  | { op: "limit"; n: number };

/** The part of the view a change touches, as the proposal names it. */
export type Part = "Layout" | "Rows" | "Style";

/** One change: what it does in plain words, the part it touches, and the change itself. */
export interface Change { id: string; says: string; part: Part; mold: Mold }

/** A piece of the request no rule turned into a change, and why, in plain words. */
export interface NotUnderstood { text: string; why: string }

export interface Proposal { hunks: Change[]; notUnderstood: NotUnderstood[]; reason?: string }

type Table = Extract<ViewSpec, { kind: "table" }>;
type TableRow = Table["rows"][number];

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

// --- applying changes ------------------------------------------------------------------------------------------------------
const columnIndex = (t: Table, name: string): number => t.columns.findIndex((c) => lower(c) === lower(name));

function applyOne(t: Table, m: Mold, today: Date): Table {
  if (m.op === "limit") return { ...t, rows: t.rows.slice(0, Math.max(0, m.n)) };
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
    case "rename":
      return { ...t, columns: t.columns.map((c, k) => (k === i ? m.as : c)) };
    case "sort": {
      const dir = m.dir === "desc" ? -1 : 1;
      // Stable: rows that compare equal keep their order.
      const rows = t.rows.map((r, k) => ({ r, k })).sort((a, b) => dir * compareCells(a.r.cells[i] ?? "", b.r.cells[i] ?? "") || a.k - b.k).map((x) => x.r);
      return { ...t, rows };
    }
    case "filter":
      return { ...t, rows: t.rows.filter((r) => passes(m.test, r.cells[i], today) === m.keep) };
    case "mark":
      return { ...t, rows: t.rows.map((r) => (passes(m.test, r.cells[i], today) ? { ...r, tone: m.tone, note: m.note } : r)) };
  }
}

/** The spec with every change applied in order. Only tables change; any other spec is returned as it is. */
export function applyChanges(spec: ViewSpec, changes: readonly Change[] | undefined, today: Date = new Date()): ViewSpec {
  if (spec.kind !== "table" || !changes?.length) return spec;
  let t: Table = spec;
  for (const c of changes) t = applyOne(t, c.mold, today);
  return t;
}

// --- reading stored changes ------------------------------------------------------------------------------------------------
const isStr = (x: unknown): x is string => typeof x === "string" && x.length > 0 && x.length <= 200;
const isNum = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
const TONES: readonly Tone[] = ["danger", "warn", "ok"];
const PARTS: readonly Part[] = ["Layout", "Rows", "Style"];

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
  if (!isStr(m.column)) return undefined;
  const column = m.column;
  switch (m.op) {
    case "move": return m.to === "first" || m.to === "last" ? { op: "move", column, to: m.to } : undefined;
    case "hide": return { op: "hide", column };
    case "rename": return isStr(m.as) ? { op: "rename", column, as: m.as } : undefined;
    case "sort": return m.dir === "asc" || m.dir === "desc" ? { op: "sort", column, dir: m.dir } : undefined;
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

const columnCells = (t: Table, column: string): string[] => { const i = columnIndex(t, column); return i < 0 ? [] : t.rows.map((r) => r.cells[i] ?? ""); };
const mostly = (cells: string[], f: (c: string) => boolean): boolean => cells.length > 0 && cells.filter((c) => c.trim() !== "").every(f) && cells.some((c) => c.trim() !== "");
const isDateColumn = (t: Table, c: string): boolean => mostly(columnCells(t, c), (x) => dayOf(x) !== undefined);
const isNumberColumn = (t: Table, c: string): boolean => mostly(columnCells(t, c), (x) => numberOf(x) !== undefined);

/** The date column a request about lateness means: the one it names, else one called due or deadline, else the only date column. */
function dateColumn(t: Table, text: string): string | undefined {
  const named = findColumn(text, t.columns);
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

const quote = (s: string): string => `"${s}"`;

export function describeTest(column: string, test: CellTest): string {
  const c = quote(column);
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

/** What rows a piece of text picks out, or a reason it could not tell. */
function findCondition(t: Table, text: string): Condition | string {
  const c = lower(text);
  const col = findColumn(text, t.columns);
  // "where status is not shipped", "if owner is Maya", "when customer = Ada"
  const is = /\b(?:where|when|if|whose|with)\s+(.+?)\s+(is not|isn't|is|=|equals|contains)\s+(.+)$/.exec(c);
  if (is) {
    const column = findColumn(is[1], t.columns);
    if (!column) return "no column in this view is called that";
    const raw = text.trim().slice(text.trim().length - is[3].length).replace(/^["']|["']$/g, "").replace(/\s+(?:rows?|red|green|orange|amber|yellow)$/i, "").trim();
    const op = is[2] === "contains" ? "contains" : is[2] === "is not" || is[2] === "isn't" ? "ne" : "eq";
    const num = numberOf(raw);
    if (op === "eq" && num !== undefined && isNumberColumn(t, column)) return { column, test: { is: "eq", value: raw }, note: `${cap1(column)} ${raw}` };
    return { column, test: { is: op, value: raw }, note: op === "ne" ? `Not ${raw}` : cap1(raw) };
  }
  // "older than 7 days"
  const older = /\b(?:older than|more than|over)\s+(\d+)\s+days?\b/.exec(c);
  if (older) {
    const days = Number(older[1]);
    const dc = dateColumn(t, text);
    if (dc) return { column: dc, test: { is: "older", days }, note: `Over ${days} days` };
    const nc = col && isNumberColumn(t, col) ? col : t.columns.find((x) => isNumberColumn(t, x) && words(x).some((w) => w === "age" || w === "days"));
    if (nc) return { column: nc, test: { is: "gt", value: days }, note: `Over ${days} days` };
    return "no column in this view holds dates or ages";
  }
  // a value in the table: "shipped", "Ada"
  const value = findValue(t, text);
  if (value) return { column: value.column, test: { is: "eq", value: value.value }, note: cap1(value.value) };
  // "overdue", "past due", "late"
  if (/\b(overdue|past due|late|in the past|before today|expired)\b/.test(c)) {
    const dc = dateColumn(t, text);
    return dc ? { column: dc, test: { is: "past" }, note: "Overdue" } : "no column in this view holds dates";
  }
  // "total over 100", "amount under 50"
  const cmp = /\b(over|above|more than|greater than|bigger than|under|below|less than|smaller than)\s+\$?(-?\d+(?:\.\d+)?)\b/.exec(c);
  if (cmp) {
    const n = Number(cmp[2]);
    const gt = /over|above|more|greater|bigger/.test(cmp[1]);
    const nc = col && isNumberColumn(t, col) ? col : undefined;
    if (!nc) return col ? `${quote(col)} does not hold numbers` : "it does not say which column to compare";
    return { column: nc, test: { is: gt ? "gt" : "lt", value: n }, note: `${gt ? "Over" : "Under"} ${n}` };
  }
  return "it does not say which rows";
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

type Rule = (clause: string, t: Table) => { says: string; part: Part; mold: Mold } | string | undefined;

const FIRST = /\b(first|at the (?:start|front|beginning)|on the left|leftmost|to the (?:left|front))\b/;
const LAST = /\b(last|at the end|on the right|rightmost|to the (?:right|end))\b/;
const DESC = /\b(desc|descending|highest|largest|biggest|newest|latest|most recent|reverse|z to a|high to low|big to small)\b/;

const RULES: Rule[] = [
  // "show only the first 5", "top 10 rows"
  (c) => {
    const m = /\b(?:first|top)\s+(\d+)\b/.exec(lower(c));
    if (!m || !/\b(only|just|show|keep|limit|top)\b/.test(lower(c))) return undefined;
    const n = Number(m[1]);
    return { says: `Show only the first ${n} rows`, part: "Rows", mold: { op: "limit", n } };
  },
  // "rename total to Amount"
  (c, t) => {
    const m = /\brename\s+(?:the\s+)?(.+?)\s+(?:column\s+)?(?:to|as)\s+(.+)$/i.exec(c.trim());
    if (!m) return undefined;
    const column = findColumn(m[1], t.columns);
    if (!column) return "no column in this view is called that";
    const as = m[2].trim().replace(/^["']|["']$/g, "").replace(/\s+column$/i, "");
    if (!as) return "it does not say the new name";
    return { says: `Rename ${quote(column)} to ${quote(as)}`, part: "Layout", mold: { op: "rename", column, as } };
  },
  // "put the due date first", "move status to the end"
  (c, t) => {
    const l = lower(c);
    if (!/\b(put|move|show|place|bring|start with|end with)\b/.test(l) || !(FIRST.test(l) || LAST.test(l) || /\b(start|end) with\b/.test(l))) return undefined;
    if (/\b(?:first|top)\s+\d+\b/.test(l)) return undefined;
    const column = findColumn(c, t.columns);
    if (!column) return "no column in this view is called that";
    const to = /\bend with\b/.test(l) || (LAST.test(l) && !FIRST.test(l)) ? "last" : "first";
    return { says: `Put ${quote(column)} ${to}`, part: "Layout", mold: { op: "move", column, to } };
  },
  // "sort by total", "order by due date, newest first", "group by owner"
  (c, t) => {
    const l = lower(c);
    const group = /\bgroup\b/.test(l);
    if (!group && !/\b(sort|order)\b/.test(l)) return undefined;
    const column = findColumn(c, t.columns);
    if (!column) return "no column in this view is called that";
    if (group) return { says: `Keep rows with the same ${quote(column)} together (sorted by ${column})`, part: "Rows", mold: { op: "sort", column, dir: "asc" } };
    const dir = DESC.test(l) ? "desc" : "asc";
    const kind = isDateColumn(t, column) ? (dir === "asc" ? "oldest first" : "newest first")
      : isNumberColumn(t, column) ? (dir === "asc" ? "lowest first" : "highest first")
      : dir === "asc" ? "A to Z" : "Z to A";
    return { says: `Sort rows by ${quote(column)}, ${kind}`, part: "Rows", mold: { op: "sort", column, dir } };
  },
  // "make overdue rows red", "highlight shipped orders", "mark totals over 200 green"
  (c, t) => {
    const l = lower(c);
    if (!/\b(red|green|orange|amber|yellow|highlight|mark|flag|warn|colou?r)\b/.test(l)) return undefined;
    const cond = findCondition(t, c);
    if (typeof cond === "string") return cond;
    const tone = toneOf(l);
    return {
      says: `Mark rows ${toneName(tone)}, with the word ${quote(cond.note)}, where ${describeTest(cond.column, cond.test)}`,
      part: "Style",
      mold: { op: "mark", column: cond.column, test: cond.test, tone, note: cond.note },
    };
  },
  // "hide the status column", "hide shipped orders", "remove rows where total is 0"
  (c, t) => {
    const l = lower(c);
    if (!/\b(hide|remove|drop|without|exclude|filter out|skip|leave out)\b/.test(l)) return undefined;
    const column = findColumn(c, t.columns);
    const aboutRows = /\b(rows?|orders?|items?|entries|records|where|when|if|whose|over|under|older|overdue|late)\b/.test(l);
    if (column && (/\bcolumns?\b/.test(l) || !aboutRows) && !findValue(t, c)) return { says: `Hide the ${quote(column)} column`, part: "Layout", mold: { op: "hide", column } };
    const cond = findCondition(t, c);
    if (typeof cond === "string") return column ? undefined : cond;
    return { says: `Hide rows where ${describeTest(cond.column, cond.test)}`, part: "Rows", mold: { op: "filter", column: cond.column, test: cond.test, keep: false } };
  },
  // "show only open orders", "only rows where owner is Maya"
  (c, t) => {
    const l = lower(c);
    if (!/\bonly\b/.test(l)) return undefined;
    const cond = findCondition(t, c);
    if (typeof cond === "string") return cond;
    return { says: `Show only rows where ${describeTest(cond.column, cond.test)}`, part: "Rows", mold: { op: "filter", column: cond.column, test: cond.test, keep: true } };
  },
];

const same = (a: ViewSpec, b: ViewSpec): boolean => JSON.stringify(a, (k, v) => (k === "value" ? undefined : v)) === JSON.stringify(b, (k, v) => (k === "value" ? undefined : v));

/**
 * Turns a request into changes to a table view, one per piece of the request it understood, and says plainly which pieces it
 * did not. `spec` is the view as it looks now (with the changes already accepted), so names and values are the ones shown.
 * A change that would not alter what is shown is left out and said so. Nothing is applied here.
 */
export function propose(request: string, spec: ViewSpec, today: Date = new Date()): Proposal {
  if (!request.trim()) return { hunks: [], notUnderstood: [] };
  if (spec.kind !== "table") return { hunks: [], notUnderstood: [], reason: `Changes by talking work on table views for now; this view is a ${spec.kind}.` };
  const hunks: Change[] = [];
  const notUnderstood: NotUnderstood[] = [];
  const seen = new Set<string>();
  for (const clause of clauses(request)) {
    let found: { says: string; part: Part; mold: Mold } | undefined;
    let why: string | undefined;
    for (const rule of RULES) {
      const r = rule(clause, spec);
      if (r === undefined) continue;
      if (typeof r === "string") { why ??= r; continue; }
      found = r;
      break;
    }
    if (!found) { notUnderstood.push({ text: clause, why: why ?? "none of the changes I know fits it" }); continue; }
    const key = JSON.stringify(found.mold);
    if (seen.has(key)) continue;
    seen.add(key);
    if (same(applyChanges(spec, [{ id: "", ...found }], today), spec)) {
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

/** Suggestions for the request box, built from the view's own columns so each one can be understood. */
export function suggestions(spec: ViewSpec): string[] {
  if (spec.kind !== "table" || spec.columns.length < 2) return [];
  const t = spec;
  const out: string[] = [];
  const last = t.columns[t.columns.length - 1];
  out.push(`Put ${last} first`);
  const dc = dateColumn(t, "");
  if (dc) out.push("Make overdue rows red");
  const nc = t.columns.find((c) => isNumberColumn(t, c));
  if (nc) out.push(`Sort by ${nc}, highest first`);
  const text = t.columns.find((c) => !isNumberColumn(t, c) && !isDateColumn(t, c) && new Set(columnCells(t, c)).size < t.rows.length);
  if (text) {
    const v = columnCells(t, text).find((x) => x.trim().length >= 2 && x.length <= 20);
    if (v) out.push(`Hide ${v} rows`);
  }
  return out.slice(0, 3);
}

/** Moldable's own Labs switch for this feature (manifest `settings`), also in Settings › Labs. */
export const MOLD_TALK_LAB = "labsMoldTalk";

/** On only when the setting is `true`; anything else (missing, malformed) reads as off. */
export const moldTalkOn = (settings: unknown): boolean =>
  !!settings && typeof settings === "object" && (settings as Record<string, unknown>)[MOLD_TALK_LAB] === true;

/** What a proposed change looks like: the part of the view it touches, before and after, and one line saying what moves. */
export interface HunkPreview { before: Table; after: Table; summary: string }

const SHOWN = 4;
const pick = (t: Table, rows: Table["rows"]): Table => ({ ...t, rows: rows.slice(0, SHOWN) });
const rowsWord = (n: number): string => (n === 1 ? "1 row" : `${n} rows`);

/**
 * The before and after of one change on the view as it is now. Column changes show the header and the first rows; a mark
 * shows the rows it marks; a filter shows the rows it hides (or keeps). Returns undefined for a view that is not a table.
 */
export function hunkPreview(spec: ViewSpec, change: Change, today: Date = new Date()): HunkPreview | undefined {
  if (spec.kind !== "table") return undefined;
  const after = applyChanges(spec, [change], today) as Table;
  const m = change.mold;
  switch (m.op) {
    case "move": {
      const from = columnIndex(spec, m.column) + 1;
      const to = columnIndex(after, m.column) + 1;
      return { before: pick(spec, spec.rows), after: pick(after, after.rows), summary: `${quote(m.column)} moves from column ${from} to column ${to}.` };
    }
    case "hide":
      return { before: pick(spec, spec.rows), after: pick(after, after.rows), summary: `${spec.columns.length} columns become ${after.columns.length}; no row is removed.` };
    case "rename":
      return { before: pick(spec, spec.rows), after: pick(after, after.rows), summary: `${quote(m.column)} is shown as ${quote(m.as)}; the data stays the same.` };
    case "sort":
      return { before: pick(spec, spec.rows), after: pick(after, after.rows), summary: `The same ${rowsWord(spec.rows.length)}, in a new order.` };
    case "limit":
      return { before: pick(spec, spec.rows), after: pick(after, after.rows), summary: `${rowsWord(spec.rows.length)} become ${rowsWord(after.rows.length)}.` };
    case "filter": {
      const kept = new Set(after.rows);
      const gone = spec.rows.filter((r) => !kept.has(r));
      return { before: pick(spec, gone.length ? gone : spec.rows), after: pick(after, after.rows), summary: `${rowsWord(spec.rows.length)} become ${rowsWord(after.rows.length)}. Before shows the rows that would be hidden.` };
    }
    case "mark": {
      const idx = after.rows.map((r, i) => (r.tone !== spec.rows[i]?.tone || r.note !== spec.rows[i]?.note ? i : -1)).filter((i) => i >= 0);
      const n = idx.length;
      return {
        before: pick(spec, idx.map((i) => spec.rows[i])),
        after: pick(after, idx.map((i) => after.rows[i])),
        summary: n ? `${rowsWord(n)} of ${spec.rows.length} would be marked ${toneName(m.tone)} with ${quote(m.note)}.` : "No row is marked right now.",
      };
    }
  }
}
