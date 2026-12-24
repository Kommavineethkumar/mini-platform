// Sorting and remembered choices for the table view. Pure.
import { assigneeKind, assigneeName, bare, valueWords } from "./core";
import type { Column, Ctx, FieldDef, Milestone, Person, Task } from "./core";

export type ViewMode = "board" | "table" | "timeline";
export const VIEW_ORDER: ViewMode[] = ["board", "table", "timeline"];
/** The view `v` switches to: board, table, timeline, and round again. */
export const nextView = (v: ViewMode): ViewMode => VIEW_ORDER[(VIEW_ORDER.indexOf(v) + 1) % VIEW_ORDER.length]!;
export type SortDir = "asc" | "desc";
/** `title`, `column`, `assignee`, `due`, `milestone`, or `field:<field id>`. */
export interface Sort { key: string; dir: SortDir }
export interface ViewPrefs { view: ViewMode; sort: Sort | null }

export const DEFAULT_PREFS: ViewPrefs = { view: "board", sort: null };
/** The view and sort are remembered per board: the workspace's own, or one project's. */
export const prefsKey = (ctx: Pick<Ctx, "project">): string => `teamboard.view.${bare(ctx.project) || "workspace"}`;

/** Whatever was stored, read forgivingly: anything unexpected falls back to the board. */
export function parsePrefs(raw: unknown): ViewPrefs {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_PREFS };
  const o = raw as { view?: unknown; sort?: unknown };
  const s = o.sort as { key?: unknown; dir?: unknown } | null | undefined;
  const sort: Sort | null = s && typeof s.key === "string" && s.key && (s.dir === "asc" || s.dir === "desc") ? { key: s.key, dir: s.dir } : null;
  return { view: o.view === "table" || o.view === "timeline" ? o.view : "board", sort };
}

/** Click on a column header: ascending, then descending, then back to the board's own order. */
export function nextSort(cur: Sort | null, key: string): Sort | null {
  if (!cur || cur.key !== key) return { key, dir: "asc" };
  return cur.dir === "asc" ? { key, dir: "desc" } : null;
}

/** What a sort goes by, in words. */
const SORT_NAMES: Record<string, string> = { column: "Status", due: "Due", title: "Title", assignee: "Assignee", milestone: "Milestone" };
export const sortName = (key: string, defs: readonly FieldDef[]): string => (key.startsWith("field:") ? defs.find((d) => `field:${d.id}` === key)?.name : SORT_NAMES[key]) ?? key;

export interface SortContext { columns: Column[]; defs: FieldDef[]; people: Person[]; milestones?: Milestone[] }

const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

/** What a task is sorted by for a key: a number, a string, or null (always last, either direction). */
function sortValue(t: Task, key: string, c: SortContext): string | number | null {
  switch (key) {
    case "title": return t.title;
    case "column": { const i = c.columns.findIndex((x) => x.id === t.column); return i < 0 ? c.columns.length : i; }
    case "assignee": return assigneeKind(t) ? assigneeName(t) : null;
    case "due": return t.due || null;
    case "milestone": return (t.milestoneId && c.milestones?.find((m) => m.id === t.milestoneId)?.title) || null;
    default: {
      if (!key.startsWith("field:")) return null;
      const def = c.defs.find((d) => d.id === key.slice(6));
      if (!def) return null;
      const v = t.fields?.[def.id];
      if (def.type === "number") return typeof v === "number" ? v : null;
      if (def.type === "checkbox") return v === true ? 1 : v === false ? 0 : null;
      if (def.type === "select") {
        // a select sorts by its option order, which is how a team ranks Priority or Status
        const i = def.options?.findIndex((o) => o.id === v) ?? -1;
        return i < 0 ? null : i;
      }
      const w = valueWords(def, v, c.people).join(", ");
      return w || null;
    }
  }
}

const boardOrder = (columns: Column[]) => (a: Task, b: Task) => {
  const ci = columns.findIndex((c) => c.id === a.column) - columns.findIndex((c) => c.id === b.column);
  return ci || a.order - b.order || a.createdAt - b.createdAt;
};

/** The table's rows. No sort: the board's own order (column, then position). Ties keep that order too. */
export function sortTasks(tasks: Task[], sort: Sort | null, c: SortContext): Task[] {
  const base = boardOrder(c.columns);
  const out = [...tasks].sort(base);
  if (!sort) return out;
  const sign = sort.dir === "asc" ? 1 : -1;
  const vals = new Map(out.map((t) => [t.id, sortValue(t, sort.key, c)]));
  return out.sort((a, b) => {
    const x = vals.get(a.id) ?? null, y = vals.get(b.id) ?? null;
    if (x === null && y === null) return 0;
    if (x === null) return 1;
    if (y === null) return -1;
    const r = typeof x === "number" && typeof y === "number" ? x - y : collator.compare(String(x), String(y));
    return r * sign;
  });
}
