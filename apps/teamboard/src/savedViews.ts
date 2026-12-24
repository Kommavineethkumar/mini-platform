// Your own views of the board (Labs, Board's own `labsSavedViews` setting, off by default): a name for what is on screen, the
// view, filters, search, grouping and sort together. Kept on this device per board. Pure: what a view holds, what it is called,
// which tasks it shows, and what to do when something it names has gone.
import { applyFieldFilter, applyFilter, bare, fieldChoices } from "./core";
import type { Ctx, FieldDef, Filter, Milestone, Person, Task } from "./core";
import { applyKind } from "./decisions";
import type { KindFilter } from "./decisions";
import { applyMilestone } from "./plan";
import { applyQuiet } from "./quiet";
import type { Sort, ViewMode } from "./table";
import { QUICK_FILTERS, applyQuick, searchTasks } from "./triage";
import type { Quick } from "./triage";

/** What is on screen. A field, a milestone and a sort carry the name they had, so a view can say what it misses once it is gone. */
export interface ViewState {
  view: ViewMode;
  who: Filter; kind: KindFilter; quick: Quick[]; quiet: boolean; query: string;
  field: { id: string; value: string; name: string; label: string } | null;
  milestone: { id: string; name: string } | null;
  /** Only the board groups its cards. */
  group: { id: string; name: string } | null;
  /** Only the table is sorted. */
  sort: (Sort & { name: string }) | null;
}
export interface SavedView { id: string; name: string; state: ViewState }

export const VIEWS_MAX = 20;
export const NAME_MAX = 40;
/** How many stand in the row under the toolbar. The rest are under More. */
export const VIEWS_SHOWN = 5;
export const viewsKey = (ctx: Pick<Ctx, "project">): string => `teamboard.views.${bare(ctx.project) || "workspace"}`;
export const EVERYTHING: ViewState = { view: "board", who: "everyone", kind: "all", quick: [], quiet: false, query: "", field: null, milestone: null, group: null, sort: null };

// ---------------------------------------------------------------- what is stored

const text = (v: unknown, max = 200): string => (typeof v === "string" ? v.slice(0, max) : "");
const object = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const oneOf = <T extends string>(v: unknown, all: readonly T[], usual: T): T => all.find((x) => x === v) ?? usual;
const named = (v: unknown): { id: string; name: string } | null => { const o = object(v), id = text(o.id); return id ? { id, name: text(o.name) || id } : null; };

function parseState(raw: unknown): ViewState {
  const o = object(raw), f = object(o.field), s = object(o.sort), key = text(s.key);
  return tidy({
    view: oneOf(o.view, ["board", "table", "timeline"], "board"), who: oneOf(o.who, ["everyone", "me", "agents"], "everyone"), kind: oneOf(o.kind, ["all", "tasks", "decisions"], "all"),
    quick: QUICK_FILTERS.map((q) => q.id).filter((q) => Array.isArray(o.quick) && o.quick.includes(q)), quiet: o.quiet === true, query: text(o.query),
    field: text(f.id) && text(f.value) ? { id: text(f.id), value: text(f.value), name: text(f.name) || text(f.id), label: text(f.label) || text(f.value) } : null,
    milestone: named(o.milestone), group: named(o.group), sort: key ? { key, dir: s.dir === "desc" ? "desc" : "asc", name: text(s.name) || key } : null,
  });
}
export function parseViews(raw: unknown): SavedView[] {
  const list = object(raw).views, seen = new Set<string>();
  return (Array.isArray(list) ? list : []).flatMap((v) => {
    const o = object(v), id = text(o.id, 60), name = cleanName(text(o.name));
    if (!id || !name || seen.has(id)) return [];
    seen.add(id);
    return [{ id, name, state: parseState(o.state) }];
  }).slice(0, VIEWS_MAX);
}
export const cleanName = (name: string): string => name.replace(/\s+/g, " ").trim().slice(0, NAME_MAX).trim();

// ---------------------------------------------------------------- what is on screen

/** Grouping counts on the board only, a sort in the table only, and the order the quick filters were pressed in never. */
export const tidy = (s: ViewState): ViewState => ({ ...s, query: s.query.trim(), quick: QUICK_FILTERS.map((q) => q.id).filter((q) => s.quick.includes(q)), group: s.view === "board" ? s.group : null, sort: s.view === "table" ? s.sort : null });
const key = (s: ViewState): string => JSON.stringify([s.view, s.who, s.kind, s.quick, s.quiet, s.query.toLowerCase(), s.field && [s.field.id, s.field.value], s.milestone?.id, s.group?.id, s.sort && [s.sort.key, s.sort.dir]]);
export const sameState = (a: ViewState, b: ViewState): boolean => key(tidy(a)) === key(tidy(b));
/** Something is on that a name could stand for: a filter, a search, a grouping or a sort. Another view alone is one press already. */
export const worthSaving = (s: ViewState): boolean => !sameState({ ...s, view: "board", sort: null, group: null }, EVERYTHING) || !!tidy(s).sort || !!tidy(s).group;

// ---------------------------------------------------------------- its name

const QUICK_WORDS: Record<Quick, string> = { overdue: "overdue", soon: "due soon", blocked: "blocked" };
const WHO_WORDS: Record<Filter, string> = { everyone: "", me: "mine", agents: "agents" };
/** What a view does, in a few words, the way it is suggested as its name: "Mine, due soon", "High, by Priority", "Overdue, table by due date". */
export function suggestName(state: ViewState, taken: readonly string[] = []): string {
  const s = tidy(state);
  const parts = [WHO_WORDS[s.who], s.kind === "decisions" ? "decisions" : s.kind === "tasks" ? "tasks" : "", ...s.quick.map((q) => QUICK_WORDS[q]), s.quiet ? "gone quiet" : "",
    s.field ? (/^(yes|no|none|not set)$/i.test(s.field.label) ? `${s.field.name}: ${s.field.label}` : s.field.label) : "", s.milestone?.name ?? "", s.query ? `“${s.query}”` : "",
    s.group ? `by ${s.group.name}` : "", s.sort ? `table by ${s.sort.name.toLowerCase()}` : s.view === "timeline" ? "timeline" : s.view === "table" ? "table" : ""].filter(Boolean);
  const words = parts.join(", ") || "Everything";
  let name = words.charAt(0).toUpperCase() + words.slice(1);
  // Too long: whole things go, or words when there is only one.
  if (name.length > NAME_MAX) { const start = name.slice(0, NAME_MAX - 1); name = `${start.replace(start.includes(", ") ? /, [^,]*$/ : /\s+\S*$/, "")}…`; }
  const used = new Set(taken.map((t) => t.toLowerCase()));
  for (let n = 2, base = name.slice(0, NAME_MAX - 3); used.has(name.toLowerCase()); n++) name = `${base} ${n}`;
  return name;
}

// ---------------------------------------------------------------- what it shows

export interface ViewBoard {
  tasks: Task[]; people: Person[]; defs: FieldDef[]; meId: string; today: string; doneColumn: string | undefined;
  /** The fields that can be filtered and grouped by here. */
  filterable: FieldDef[]; groupable: FieldDef[];
  /** Null while milestones could not be read: nothing is said to be gone then. */
  milestones: Milestone[] | null;
  /** The quiet cards, or null while "Gone quiet" is off. */
  quiet: ReadonlyMap<string, unknown> | null;
}

/** The view without what this board no longer has, and that by name. */
export function resolveView(state: ViewState, b: ViewBoard): { state: ViewState; gone: string[] } {
  const s = { ...state }, gone: string[] = [];
  if (s.field) {
    const { id, value, name, label } = s.field, def = b.filterable.find((d) => d.id === id);
    if (!def) { gone.push(name); s.field = null; }
    // A person who left can still be chosen while a task names them, and a value no task has is still a choice of its field.
    else if (!fieldChoices(def, b.tasks, b.people).some((c) => c.value === value) && !(def.type === "agent")) { gone.push(label); s.field = null; }
  }
  if (s.milestone && s.milestone.id !== "none" && b.milestones && !b.milestones.some((m) => m.id === s.milestone?.id)) { gone.push(s.milestone.name); s.milestone = null; }
  if (s.group && !b.groupable.some((d) => d.id === s.group?.id)) { gone.push(s.group.name); s.group = null; }
  if (s.sort?.key.startsWith("field:") && !b.defs.some((d) => `field:${d.id}` === s.sort?.key)) { gone.push(s.sort.name); s.sort = null; }
  if (s.quiet && !b.quiet) { gone.push("Gone quiet"); s.quiet = false; }
  return { state: s, gone };
}
export const goneWords = (gone: readonly string[]): string => {
  const names = gone.map((g) => `“${g}”`), last = names.at(-1) ?? "";
  return `${names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${last} are` : `${last} is`} not on this board any more, so this view works with the rest.`;
};

/** The tasks a view shows, through the board's own filters in the board's own order. Expects a resolved state. */
export function viewTasks(s: ViewState, b: ViewBoard): Task[] {
  const def = s.field ? b.filterable.find((d) => d.id === s.field?.id) : undefined;
  const found = applyMilestone(searchTasks(applyFieldFilter(applyKind(applyFilter(b.tasks, s.who, b.meId), s.kind), def, s.field?.value ?? "", b.people), s.query), s.milestone?.id ?? "");
  return applyQuiet(found, applyQuick(found, s.quick, b.today, b.doneColumn), s.quick.length > 0, s.quiet ? b.quiet : null);
}

// ---------------------------------------------------------------- the list

export const withView = (views: readonly SavedView[], v: SavedView): SavedView[] => (views.some((x) => x.id === v.id) ? views.map((x) => (x.id === v.id ? v : x)) : [...views, v]);
export const withoutView = (views: readonly SavedView[], id: string): SavedView[] => views.filter((v) => v.id !== id);
export function moveView(views: readonly SavedView[], id: string, by: 1 | -1): SavedView[] {
  const out = [...views], i = out.findIndex((v) => v.id === id), v = out[i], other = out[i + by];
  if (!v || !other) return out;
  out[i] = other; out[i + by] = v;
  return out;
}
/** Which stand in the row and which are under More. The one that is on is always in sight, in the last place if need be. */
export function splitViews(views: readonly SavedView[], room: number, on: string | null): { shown: SavedView[]; more: SavedView[] } {
  if (views.length <= room) return { shown: [...views], more: [] };
  const n = Math.max(1, room), at = views.findIndex((v) => v.id === on), active = views[at];
  const shown = active && at >= n ? [...views.slice(0, n - 1), active] : views.slice(0, n);
  return { shown, more: views.filter((v) => !shown.includes(v)) };
}
