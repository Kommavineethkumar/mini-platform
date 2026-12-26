// Sorting and remembered choices for the table view. Pure.
import { assigneeKind, assigneeName, bare, valueWords } from "./core";
import type { Column, Ctx, FieldDef, Milestone, Person, Task } from "./core";
import type { TimelineGroup } from "./plan";
import { parseLook, type CardLook } from "./cardLook";
import { FOLDED_MAX } from "./rows";
import { readSetup, type TableSetup } from "./tableSetup";
import { readCalendar, type CalendarPrefs } from "./calendar";

/** `week` is Labs (week.ts): offered, and shown, only while its switch is on. `insights` shows how the work goes (insights.ts) and no cards, so no
 *  saved view is of that kind, and `v` does not stop there: it has a key of its own. */
export type ViewMode = "board" | "table" | "timeline" | "calendar" | "week" | "insights";
export const VIEW_ORDER: ViewMode[] = ["board", "table", "timeline", "calendar"];
/** The view `v` switches to: board, table, timeline, calendar (and the week, while it is on), and round again. */
export const nextView = (v: ViewMode, week = false): ViewMode => { const all: ViewMode[] = week ? [...VIEW_ORDER, "week"] : VIEW_ORDER; return all[(all.indexOf(v) + 1) % all.length] ?? "board"; };
export type SortDir = "asc" | "desc";
/** `title`, `column`, `assignee`, `due`, `milestone`, or `field:<field id>`. */
export interface Sort { key: string; dir: SortDir }
export interface ViewPrefs { view: ViewMode; sort: Sort | null; /** What the board's rows are made by (rows.ts: a field, or a person, label, milestone or due date), and how the timeline is, while the person chose one. */ group?: string; timeline?: TimelineGroup;
  /** How the cards look (cardLook.ts), the rows that are folded (rows.ts), and whether the rows with no task are shown. */ look?: CardLook; folded?: string[]; empties?: true; /** How the table is set up, once it is not the usual one. */ table?: TableSetup; /** How the calendar is, once it is not a month with the tasks without a date beside it. */ calendar?: CalendarPrefs }

const TIMELINE_GROUPS: readonly TimelineGroup[] = ["milestone", "status"];

export const DEFAULT_PREFS: ViewPrefs = { view: "board", sort: null };
/** The view and sort are remembered per board: the workspace's own, or one project's. */
export const prefsKey = (ctx: Pick<Ctx, "project">): string => `teamboard.view.${bare(ctx.project) || "workspace"}`;

/** What a person chose in Insights: the time, what the work is shown by, and from when a task is counted. */
export const insightsKey = (ctx: Pick<Ctx, "project">): string => `teamboard.insights.${bare(ctx.project) || "workspace"}`;

/** Whatever was stored, read forgivingly: anything unexpected falls back to the board. */
export function parsePrefs(raw: unknown): ViewPrefs {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_PREFS };
  const o = raw as { view?: unknown; sort?: unknown; group?: unknown; timeline?: unknown; look?: unknown; folded?: unknown; empties?: unknown; table?: unknown; calendar?: unknown };
  const s = o.sort as { key?: unknown; dir?: unknown } | null | undefined;
  const sort: Sort | null = s && typeof s.key === "string" && s.key && (s.dir === "asc" || s.dir === "desc") ? { key: s.key, dir: s.dir } : null;
  const table = readSetup(o.table), calendar = readCalendar(o.calendar), look = parseLook(o.look), folded = Array.isArray(o.folded) ? o.folded.filter((k): k is string => typeof k === "string" && k.length > 0 && k.length <= 400).slice(-FOLDED_MAX) : [];
  return { view: o.view === "table" || o.view === "timeline" || o.view === "calendar" || o.view === "week" || o.view === "insights" ? o.view : "board", sort,
    ...(typeof o.group === "string" && o.group && o.group.length <= 200 ? { group: o.group } : {}),
    ...(TIMELINE_GROUPS.includes(o.timeline as TimelineGroup) ? { timeline: o.timeline as TimelineGroup } : {}),
    ...(look ? { look } : {}), ...(folded.length ? { folded } : {}), ...(o.empties === true ? { empties: true as const } : {}), ...(table ? { table } : {}), ...(calendar ? { calendar } : {}) };
}

/** Click on a column header: ascending, then descending, then back to the board's own order. */
export function nextSort(cur: Sort | null, key: string): Sort | null {
  if (!cur || cur.key !== key) return { key, dir: "asc" };
  return cur.dir === "asc" ? { key, dir: "desc" } : null;
}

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
    case "labels": return t.labels.length ? [...t.labels].sort(collator.compare).join(", ") : null;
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

/** The table's rows. No sort: the board's own order (column, then position). Ties go by the next sort, then keep that order too. */
export function sortTasks(tasks: Task[], sort: Sort | readonly Sort[] | null, c: SortContext): Task[] {
  const out = [...tasks].sort(boardOrder(c.columns)), by = (sort === null ? [] : "key" in sort ? [sort] : sort);
  if (!by.length) return out;
  const keyed = by.map((s) => ({ sign: s.dir === "asc" ? 1 : -1, vals: new Map(out.map((t) => [t.id, sortValue(t, s.key, c)])) }));
  return out.sort((a, b) => {
    for (const { sign, vals } of keyed) {
      const x = vals.get(a.id) ?? null, y = vals.get(b.id) ?? null;
      if (x === null && y === null) continue;
      if (x === null) return 1;
      if (y === null) return -1;
      const r = typeof x === "number" && typeof y === "number" ? x - y : collator.compare(String(x), String(y));
      if (r) return r * sign;
    }
    return 0;
  });
}
