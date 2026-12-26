// How a person has set the table up: which columns, in what order and how wide, what it is sorted by after the first sort, how it is
// grouped and what stands under a column of numbers. Kept with the view (table.ts) and in a saved view (savedViews.ts). Read
// forgivingly: a column the board no longer has is left out where it is drawn, and is there again when the field is. Pure.
import { GROUPABLE, type Column, type FieldDef, type Milestone, type Person, type Task } from "./core";
import { assigneeName, assigneeValue, groupTasks } from "./core";
import { addDays, orderMilestones } from "./plan";
import type { Sort } from "./table";

export type Total = "sum" | "avg" | "min" | "max" | "count";
export const TOTALS: { id: Total; label: string; short: string }[] = [
  { id: "sum", label: "Sum", short: "Sum" }, { id: "avg", label: "Average", short: "Average" }, { id: "min", label: "Lowest", short: "Lowest" },
  { id: "max", label: "Highest", short: "Highest" }, { id: "count", label: "How many are filled in", short: "Filled in" },
];
export interface TableSetup {
  /** The columns after the title, in order. Without it: the usual ones. */
  cols?: string[];
  /** Pixels by column key. */
  widths?: Record<string, number>;
  /** What tasks that are the same by the first sort are sorted by. */
  then?: Sort[];
  /** A column key. */
  group?: string;
  /** By column key; a sum where nothing is said. */
  totals?: Record<string, Total>;
  /** The groups that are folded, by `TableGroup.id`. This person's alone: a saved view does not keep it. */
  folded?: string[];
}
export const MIN_WIDTH = 72, MAX_WIDTH = 720, MOST_SORTS = 4;
const MOST_COLUMNS = 40, KEY_MAX = 120, MOST_FOLDED = 60;

const isRec = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const key = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= KEY_MAX;
const keys = (v: unknown, most: number): string[] | undefined => (Array.isArray(v) ? [...new Set(v.filter(key))].slice(0, most) : undefined);
const sorts = (v: unknown): Sort[] => (Array.isArray(v) ? v.flatMap((s) => (isRec(s) && key(s.key) && (s.dir === "asc" || s.dir === "desc") ? [{ key: s.key, dir: s.dir } as Sort] : [])).slice(0, MOST_SORTS - 1) : []);

/** Whatever was stored, as a setup; undefined when it says nothing. */
export function readSetup(raw: unknown): TableSetup | undefined {
  if (!isRec(raw)) return undefined;
  const cols = keys(raw.cols, MOST_COLUMNS)?.filter((k) => k !== "title"), then = sorts(raw.then), folded = keys(raw.folded, MOST_FOLDED);
  const widths = isRec(raw.widths) ? Object.entries(raw.widths).flatMap(([k, w]) => (key(k) && typeof w === "number" && Number.isFinite(w) ? [[k, clampWidth(w)] as const] : [])).slice(0, MOST_COLUMNS) : [];
  const totals = isRec(raw.totals) ? Object.entries(raw.totals).flatMap(([k, t]) => (key(k) && TOTALS.some((x) => x.id === t) ? [[k, t as Total] as const] : [])).slice(0, MOST_COLUMNS) : [];
  return tidy({ ...(cols ? { cols } : {}), widths: Object.fromEntries(widths), then, ...(key(raw.group) ? { group: raw.group } : {}), totals: Object.fromEntries(totals), folded: folded ?? [] });
}
/** Without the parts that say nothing, or undefined when none is left. */
export function tidy(s: TableSetup): TableSetup | undefined {
  const some = (o: object | undefined): boolean => !!o && Object.keys(o).length > 0;
  const out: TableSetup = {
    ...(s.cols ? { cols: s.cols } : {}), ...(some(s.widths) ? { widths: s.widths } : {}), ...(s.then?.length ? { then: s.then } : {}), ...(s.group ? { group: s.group } : {}),
    ...(some(s.totals) ? { totals: s.totals } : {}), ...(s.group && s.folded?.length ? { folded: s.folded } : {}),
  };
  return some(out) ? out : undefined;
}
export const clampWidth = (w: number): number => Math.round(Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, w)));

// ---------------------------------------------------------------- columns

export interface GridColumn { key: string; name: string; type: "title" | "column" | "assignee" | "due" | "labels" | "milestone" | "field"; def?: FieldDef; /** Pixels when nobody chose. */ width: number }
/** What of the board decides the columns. */
export interface ColumnFacts { defs: readonly FieldDef[]; who: boolean; milestones: boolean; labels: boolean; /** The pane is slim: a milestone stands under the title instead. */ slim?: boolean }

/** The most custom fields that are there without being asked for; the others are in the task, and in Columns. */
const USUAL_FIELDS = 4;
const FIELD_WIDTH: Partial<Record<FieldDef["type"], number>> = { number: 104, checkbox: 96, date: 132, longtext: 240, multiselect: 190, tags: 190, person: 170, url: 170 };
export const TITLE: GridColumn = { key: "title", name: "Title", type: "title", width: 320 };

/** Every column this board can show after the title, in the usual order. */
export function allColumns(f: ColumnFacts): GridColumn[] {
  return [
    { key: "column", name: "Status", type: "column", width: 144 },
    ...(f.who ? [{ key: "assignee", name: "Assignee", type: "assignee", width: 170 } as const] : []),
    { key: "due", name: "Due", type: "due", width: 132 },
    ...(f.milestones ? [{ key: "milestone", name: "Milestone", type: "milestone", width: 160 } as const] : []),
    { key: "labels", name: "Labels", type: "labels", width: 180 },
    ...f.defs.map((def): GridColumn => ({ key: `field:${def.id}`, name: def.name, type: "field", def, width: FIELD_WIDTH[def.type] ?? 150 })),
  ];
}
/** The columns to draw after the title: the person's own choice, else the usual ones. */
export function chosenColumns(f: ColumnFacts, cols: readonly string[] | undefined): GridColumn[] {
  const all = allColumns(f);
  if (cols) return cols.flatMap((k) => all.find((c) => c.key === k) ?? []);
  let fields = 0;
  return all.filter((c) => (c.type === "field" ? ++fields <= USUAL_FIELDS : c.type === "labels" ? f.labels && !f.slim : c.type === "milestone" ? !f.slim : true));
}
/** `cols` with `k` moved to stand before `before` (null: last). */
export function moveColumn(cols: readonly string[], k: string, before: string | null): string[] {
  if (k === before) return [...cols];
  const rest = cols.filter((c) => c !== k), at = before === null ? -1 : rest.indexOf(before);
  return at < 0 ? [...rest, k] : [...rest.slice(0, at), k, ...rest.slice(at)];
}
/** `cols` with `k` a place further along, or back. */
export function stepColumn(cols: readonly string[], k: string, by: 1 | -1): string[] {
  const i = cols.indexOf(k), j = i + by, out = [...cols], other = out[j];
  if (i < 0 || other === undefined) return out;
  out[i] = other; out[j] = k;
  return out;
}

// ---------------------------------------------------------------- sorting by more than one

/** Shift and a press on a heading: it comes in after the sorts there are, turns round, then goes. */
export function alsoSort(all: readonly Sort[], k: string): Sort[] {
  const at = all.find((s) => s.key === k);
  if (!at) return all.length >= MOST_SORTS ? [...all] : [...all, { key: k, dir: "asc" }];
  return at.dir === "asc" ? all.map((s) => (s === at ? { key: k, dir: "desc" } : s)) : all.filter((s) => s !== at);
}

// ---------------------------------------------------------------- groups

/** What a task gets by being added to a group. */
export interface GroupGives { column?: string; assignee?: string; due?: string; milestoneId?: string; field?: { id: string; value: string | boolean } }
export interface TableGroup { id: string; label: string; color?: string; tasks: Task[]; /** Null: a task cannot be made to belong here. */ gives: GroupGives | null }
export interface GroupFacts { columns: readonly Column[]; people: Person[]; milestones: readonly Milestone[]; defs: readonly FieldDef[]; today: string; doneColumn: string | undefined; /** Something is left out, so columns without a task are too. */ filtered: boolean }

const GROUP_FIELDS: readonly FieldDef["type"][] = [...GROUPABLE, "checkbox"];
export const canGroup = (c: GridColumn): boolean => c.type === "column" || c.type === "assignee" || c.type === "due" || c.type === "milestone" || (c.type === "field" && !!c.def && GROUP_FIELDS.includes(c.def.type));

const DUE: { id: string; label: string; from: number; to: number; add: number | null }[] = [
  { id: "past", label: "Overdue", from: -Infinity, to: -1, add: null }, { id: "today", label: "Today", from: 0, to: 0, add: 0 }, { id: "tomorrow", label: "Tomorrow", from: 1, to: 1, add: 1 },
  { id: "week", label: "In the next 7 days", from: 2, to: 7, add: 7 }, { id: "later", label: "Later", from: 8, to: Infinity, add: null },
];
const daysTo = (day: string, today: string): number => Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);

/** The tasks, already in order, in groups by one column. Null when the board has no such column to group by. */
export function groupRows(tasks: readonly Task[], by: GridColumn, f: GroupFacts): TableGroup[] | null {
  if (!canGroup(by)) return null;
  const pick = (id: string, label: string, gives: GroupGives | null, has: (t: Task) => boolean, color?: string): TableGroup => ({ id: `${by.key}=${id}`, label, gives, tasks: tasks.filter(has), ...(color ? { color } : {}) });
  const used = (g: TableGroup): boolean => g.tasks.length > 0;
  if (by.type === "column") {
    const known = f.columns.map((c) => pick(c.id, c.name, { column: c.id }, (t) => t.column === c.id));
    return [...(f.filtered ? known.filter(used) : known), pick("?", "Unknown column", null, (t) => !f.columns.some((c) => c.id === t.column))].filter((g) => used(g) || g.gives);
  }
  if (by.type === "assignee") {
    const who = new Map(tasks.map((t) => [assigneeValue(t), assigneeName(t)]));
    const named = [...who].filter(([v]) => v).sort((a, b) => a[1].localeCompare(b[1], undefined, { sensitivity: "base", numeric: true }));
    return [...named.map(([v, name]) => pick(v, name, { assignee: v }, (t) => assigneeValue(t) === v)), pick("", "Unassigned", {}, (t) => !assigneeValue(t))].filter(used);
  }
  if (by.type === "milestone") {
    const known = orderMilestones([...f.milestones]);
    return [...known.map((m) => pick(m.id, m.title, m.status === "open" ? { milestoneId: m.id } : null, (t) => t.milestoneId === m.id)), pick("?", "A milestone that is not listed", null, (t) => !!t.milestoneId && !known.some((m) => m.id === t.milestoneId)),
      pick("", "No milestone", {}, (t) => !t.milestoneId)].filter(used);
  }
  if (by.type === "due") {
    const done = (t: Task) => t.column === f.doneColumn;
    return [...DUE.map((d) => pick(d.id, d.label, d.add === null ? null : { due: addDays(f.today, d.add) }, (t) => !done(t) && !!t.due && daysTo(t.due, f.today) >= d.from && daysTo(t.due, f.today) <= d.to)),
      pick("", "No date", {}, (t) => !done(t) && !t.due), pick("done", "Finished", null, done)].filter(used);
  }
  const def = by.def as FieldDef;
  if (def.type === "checkbox") {
    const on = (t: Task) => t.fields?.[def.id] === true;
    return [pick("yes", `${def.name}: yes`, { field: { id: def.id, value: true } }, on), pick("no", `${def.name}: no`, {}, (t) => !on(t))].filter(used);
  }
  return groupTasks(def, [...tasks], f.people).map((g) => ({ id: `${by.key}=${g.key}`, label: g.label, tasks: g.tasks, gives: g.key ? { field: { id: def.id, value: g.key } } : {}, ...(g.color ? { color: g.color } : {}) }));
}

// ---------------------------------------------------------------- totals

const round = (n: number): number => Math.round(n * 100) / 100;
/** The total under a number column, or null while no task has one. */
export function totalOf(tasks: readonly Task[], def: FieldDef, how: Total): number | null {
  const all = tasks.flatMap((t) => { const v = t.fields?.[def.id]; return typeof v === "number" && Number.isFinite(v) ? [v] : []; });
  if (how === "count") return all.length;
  if (!all.length) return null;
  if (how === "min" || how === "max") return all.reduce((a, b) => (how === "min" ? Math.min(a, b) : Math.max(a, b)));
  const sum = all.reduce((a, b) => a + b, 0);
  return round(how === "avg" ? sum / all.length : sum);
}
export const numberWords = (n: number): string => n.toLocaleString(undefined, { maximumFractionDigits: 2 });
