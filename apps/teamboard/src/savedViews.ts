// Views a board keeps: what somebody set up for a stand-up or a review (filters, grouping, table or timeline) put away under a
// name, for everyone on that board to open with one press. They are in one room of the board's own place, `board.views`, one entry
// each, with that place's permissions; on a personal board the room is this device's and the views are the person's own.
//
// Only what means the same to everybody is kept. "Me" is kept as "whoever opens it". Following, Quiet, Since your last visit, the
// person's own project and what a link brought are theirs alone, and stay out of a view.
// Pure: useSavedViews.ts keeps them, SavedViewsControl.tsx draws them.
import { fieldChoices, type FieldDef, type Filter, type Milestone, type Person, type Task } from "./core";
import { isPlainLook, lookKey, lookWords, parseLook, type CardLook } from "./cardLook";
import type { KindFilter } from "./decisions";
import { VIEW_ORDER, type Sort, type ViewMode } from "./table";
import { readSetup, tidy, type TableSetup } from "./tableSetup";
import { QUICK_FILTERS, type Quick } from "./triage";

export const VIEWS_ROOM = "board.views";
export const MAX_VIEWS = 20, NAME_MAX = 60, WORDS_MAX = 200;
const LABEL_MAX = 120, ID_MAX = 200, VIEW_ID = /^view\.[a-z0-9][a-z0-9-]{5,39}$/;
export const newViewId = (random: () => string = () => crypto.randomUUID()): string => `view.${random().toLowerCase()}`;

const line = (t: string, most: number): string => t.replace(/\s+/g, " ").trim().slice(0, most).replace(/[\uD800-\uDBFF]$/, "").trim();
export const cleanName = (t: string): string => line(t, NAME_MAX);

/** What the board shows now, or would show: ids only, as the board holds them. */
export interface Showing { who: Filter; kind: KindFilter; quick: readonly Quick[]; words: string; field: { id: string; value: string } | null; milestone: string; group: string; as: ViewMode; /** How the cards look. Left out: as each person has them. */ look?: CardLook | undefined; /** How the table is set up, while it is what shows. Undefined: as whoever opens it has it. */ table?: TableShowing | undefined; /** The calendar shows a week, not a month. */ calendar?: "week" | undefined }
/** The table's sorts, the first one first, and the rest of its setup but what is folded, which is each person's own. */
export interface TableShowing { sorts: Sort[]; setup: Omit<TableSetup, "also" | "folded"> }

/** What a view keeps. The names are for saying what it was once the thing itself is gone. */
export interface Shows {
  who?: "me" | "agents"; kind?: "tasks" | "decisions"; quick?: Quick[]; words?: string;
  field?: { id: string; name: string; value: string; label: string };
  milestone?: { id: string; name: string };
  group?: { id: string; name: string };
  /** How the cards look, with the name of what colours them. */
  look?: CardLook & { colorName?: string };
  as: ViewMode;
  table?: TableShowing;
  /** The calendar shows a week. Left out: a month. */
  calendar?: "week";
}
export interface ViewBy { id: string; name: string }
/** `at`: when what it shows was last saved (ms), so a name alone does not change it. */
export interface ViewEntry { v: 1; name: string; by: ViewBy; at: number; shows: Shows }
export interface SavedView extends ViewEntry { id: string }

/** What of the board a view is read against. `milestonesRead` is false while they could not be read, so none is called gone. */
export interface BoardFacts { filterDefs: readonly FieldDef[]; groupDefs: readonly Pick<FieldDef, "id" | "name">[]; milestones: readonly Pick<Milestone, "id" | "title">[]; milestonesRead: boolean; tasks: Task[]; people: Person[] }

/** What a view keeps of the table as this person has it; undefined while it is the usual one. */
export function tableShowing(sort: Sort | null, setup: TableSetup | undefined): TableShowing | undefined {
  const { also = [], folded: _, ...rest } = setup ?? {}, sorts = sort ? [sort, ...also] : also;
  return sorts.length || Object.keys(rest).length ? { sorts: [...sorts], setup: rest } : undefined;
}
const readTable = (raw: unknown): TableShowing | undefined => {
  if (!isRec(raw)) return undefined;
  const all = Array.isArray(raw.sorts) ? raw.sorts : [], first = readSetup({ also: all.slice(0, 1) })?.also?.[0] ?? null;
  return tableShowing(first, tidy({ ...readSetup(raw.setup), also: first ? readSetup({ also: all.slice(1) })?.also ?? [] : [] }));
};

/** Nothing is left out, there are no rows and the cards look as they always do: there is no view to save. */
export const isPlain = (s: Showing): boolean => s.who === "everyone" && s.kind === "all" && !s.quick.length && !s.words.trim() && !s.field && !s.milestone && !s.group && (!s.look || isPlainLook(s.look)) && !(s.as === "table" && s.table);
const inOrder = (quick: readonly Quick[]): Quick[] => QUICK_FILTERS.flatMap((q) => (quick.includes(q.id) ? [q.id] : []));
/** The same text for two boards that show the same. */
export const showingKey = (s: Showing): string => JSON.stringify([s.who, s.kind, inOrder(s.quick), line(s.words, WORDS_MAX), s.field ? [s.field.id, s.field.value] : null, s.milestone, s.group, s.as, ...(s.look && !isPlainLook(s.look) ? [lookKey(s.look)] : []), ...(s.as === "table" && s.table ? [s.table.sorts, Object.entries(s.table.setup).sort(([a], [b]) => (a < b ? -1 : 1))] : []), ...(s.as === "calendar" && s.calendar ? [s.calendar] : [])]);

const choiceLabel = (def: FieldDef, value: string, b: BoardFacts): string | undefined => fieldChoices(def, b.tasks, b.people).find((c) => c.value === value)?.label;
const labelOf = (text: string | undefined, or: string): string => line(text ?? "", LABEL_MAX) || or;

/** What a view of the board as it shows now keeps. */
export function takeView(s: Showing, b: BoardFacts): Shows {
  const def = s.field && b.filterDefs.find((f) => f.id === s.field?.id), group = b.groupDefs.find((f) => f.id === s.group), words = line(s.words, WORDS_MAX), quick = inOrder(s.quick);
  return {
    ...(s.who !== "everyone" ? { who: s.who } : {}), ...(s.kind !== "all" ? { kind: s.kind } : {}), ...(quick.length ? { quick } : {}), ...(words ? { words } : {}),
    ...(def && s.field ? { field: { id: def.id, name: labelOf(def.name, "a field"), value: s.field.value, label: labelOf(choiceLabel(def, s.field.value, b), "a choice") } } : {}),
    ...(s.milestone ? { milestone: { id: s.milestone, name: s.milestone === "none" ? "No milestone" : labelOf(b.milestones.find((m) => m.id === s.milestone)?.title, "a milestone") } } : {}),
    ...(group ? { group: { id: group.id, name: labelOf(group.name, "a field") } } : {}),
    ...(s.look && !isPlainLook(s.look) ? { look: { ...s.look, hide: [...s.look.hide], ...(s.look.color ? { colorName: labelOf(b.groupDefs.find((f) => f.id === s.look?.color)?.name, "a field") } : {}) } } : {}),
    as: s.as,
    ...(s.as === "table" && s.table ? { table: s.table } : {}), ...(s.as === "calendar" && s.calendar ? { calendar: s.calendar } : {}),
  };
}

/** What a view shows on the board as it is now, and in words what it named that is not here any more. */
export function readView(v: Shows, b: BoardFacts): { showing: Showing; gone: string[] } {
  const gone: string[] = [], { field: f, milestone: m, group: g } = v;
  const def = f && b.filterDefs.find((d) => d.id === f.id);
  let field: Showing["field"] = null;
  if (f && !def) gone.push(`the field “${f.name}”`);
  // The agents to choose from are those with a task now: one with none is not gone.
  else if (f && def && def.type !== "agent" && choiceLabel(def, f.value, b) === undefined) gone.push(`${def.name} “${f.label}”`);
  else if (f) field = { id: f.id, value: f.value };
  const here = !m || m.id === "none" || !b.milestonesRead || b.milestones.some((x) => x.id === m.id);
  if (m && !here) gone.push(`the milestone “${m.name}”`);
  const grouped = !g || b.groupDefs.some((d) => d.id === g.id);
  if (g && !grouped) gone.push(`grouping by “${g.name}”`);
  let look = parseLook(v.look);
  if (look?.color && !b.groupDefs.some((d) => d.id === look?.color)) { gone.push(`colours by “${v.look?.colorName ?? "a field"}”`); look = { ...look, color: "" }; }
  return { showing: { who: v.who ?? "everyone", kind: v.kind ?? "all", quick: v.quick ?? [], words: v.words ?? "", field, milestone: m && here ? m.id : "", group: g && grouped ? g.id : "", as: v.as, ...(look ? { look } : {}), ...(v.as === "table" && v.table ? { table: readTable(v.table) } : {}), ...(v.as === "calendar" && v.calendar === "week" ? { calendar: v.calendar } : {}) }, gone };
}

const join = (parts: readonly string[]): string => parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
/** "Left out, not on this board any more: the milestone “Beta”." */
export const goneWords = (gone: readonly string[]): string => (gone.length ? `Left out, not on this board any more: ${join(gone)}.` : "");

/** What a view shows, in one line: "Each person’s own tasks · Overdue or Blocked · Grouped by Area". */
export function viewWords(v: Shows, team: boolean, b?: BoardFacts): string {
  const def = v.field && b?.filterDefs.find((d) => d.id === v.field?.id);
  const parts = [
    v.who === "me" ? (team ? "Each person’s own tasks" : "Your own tasks") : v.who === "agents" ? "Agents’ tasks" : "",
    v.kind === "tasks" ? "Tasks only" : v.kind === "decisions" ? "Decisions only" : "",
    QUICK_FILTERS.filter((q) => v.quick?.includes(q.id)).map((q) => q.label).join(" or "),
    v.field ? `${def?.name ?? v.field.name}: ${(def && b && choiceLabel(def, v.field.value, b)) ?? v.field.label}` : "",
    v.milestone ? (v.milestone.id === "none" ? "No milestone" : b?.milestones.find((m) => m.id === v.milestone?.id)?.title ?? v.milestone.name) : "",
    v.words ? `Search “${v.words}”` : "",
    v.group ? `Rows by ${b?.groupDefs.find((d) => d.id === v.group?.id)?.name ?? v.group.name}` : "",
    v.look ? lookWords(v.look, b?.groupDefs.find((d) => d.id === v.look?.color)?.name ?? v.look.colorName) : "",
    v.as === "table" ? (v.table ? "As a table, with its columns and sorting" : "As a table") : v.as === "timeline" ? "As a timeline" : v.as === "calendar" ? (v.calendar ? "As a calendar, by week" : "As a calendar") : "",
  ].filter(Boolean);
  return parts.join(" · ") || "Every task";
}

const isRec = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown, most: number): v is string => typeof v === "string" && v.length > 0 && v.length <= most;
const named = (v: unknown): boolean => isRec(v) && str(v.id, ID_MAX) && str(v.name, LABEL_MAX);
function showsProblem(v: unknown): string | null {
  if (!isRec(v)) return "shows is an object";
  if (!VIEW_ORDER.includes(v.as as ViewMode)) return "as is board, table, timeline or calendar";
  if (v.who !== undefined && v.who !== "me" && v.who !== "agents") return "who is me or agents";
  if (v.kind !== undefined && v.kind !== "tasks" && v.kind !== "decisions") return "kind is tasks or decisions";
  if (v.quick !== undefined && !(Array.isArray(v.quick) && v.quick.length > 0 && v.quick.length <= QUICK_FILTERS.length && v.quick.every((q) => QUICK_FILTERS.some((x) => x.id === q)))) return "quick is a list of quick filters";
  if (v.words !== undefined && !(str(v.words, WORDS_MAX) && line(v.words, WORDS_MAX) === v.words)) return `words are 1 to ${WORDS_MAX} characters on one line`;
  if (v.field !== undefined && !(isRec(v.field) && named(v.field) && str(v.field.value, ID_MAX) && str(v.field.label, LABEL_MAX))) return "field is {id, name, value, label}";
  if (v.milestone !== undefined && !named(v.milestone)) return "milestone is {id, name}";
  if (v.group !== undefined && !named(v.group)) return "group is {id, name}";
  if (v.table !== undefined && !(isRec(v.table) && v.as === "table" && JSON.stringify(v.table).length <= 8_000)) return "table is {sorts, setup}, for a view shown as a table";
  if (v.look !== undefined && !parseLook(v.look)) return "look is how the cards look";
  if (v.calendar !== undefined && !(v.calendar === "week" && v.as === "calendar")) return "calendar is week, for a view shown as a calendar";
  return v.table || v.who || v.kind || v.quick || v.words || v.field || v.milestone || v.group || v.look ? null : "a view filters or groups something, or says how the cards look";
}
/** Why this is not an entry of the room, or null. Asked of what is written and of what is read. */
export function viewProblem(id: string, value: unknown): string | null {
  if (!VIEW_ID.test(id)) return "a view's id is view.<id>";
  if (!isRec(value) || value.v !== 1) return "a view is an object with v: 1";
  if (!str(value.name, NAME_MAX) || cleanName(value.name) !== value.name) return `a name is 1 to ${NAME_MAX} characters on one line`;
  const by = value.by;
  if (!isRec(by) || !str(by.id, ID_MAX) || typeof by.name !== "string" || by.name.length > LABEL_MAX) return "by is who saved it: {id, name}";
  if (typeof value.at !== "number" || !Number.isFinite(value.at) || value.at < 0) return "at is a time in milliseconds";
  return showsProblem(value.shows);
}

/** The views of a room, by name. */
export const readViews = (entries: Iterable<{ id: string; value: unknown }>): SavedView[] =>
  [...entries].flatMap(({ id, value }) => (viewProblem(id, value) ? [] : [{ ...(value as ViewEntry), id }]))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }) || a.at - b.at || (a.id < b.id ? -1 : 1));
export const nameTaken = (name: string, views: readonly SavedView[], but?: string): boolean => views.some((v) => v.id !== but && v.name.toLocaleLowerCase() === cleanName(name).toLocaleLowerCase());

export const VIEWS_FULL = `There are ${MAX_VIEWS} saved views here, as many as Board keeps. Remove one first.`;
export const VIEWS_OFFLINE = "You are offline. Saved views can be changed when you are back online.";
export const VIEW_GONE = "That view is not here any more.";
export const VIEW_CHANGED = "Somebody changed this view meanwhile, so yours was not saved over it. Open it again, or save yours under a new name.";
export const VIEW_FAILED = "The view was not changed. Check your connection and try again.";
