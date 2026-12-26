// Rows across the board: the same columns, cut into one row for each person, label, milestone, due date or value of a field.
// Pure: which rows there are and which tasks each holds, what a task becomes when it is put in another row, and the words for it.
// LaneBoard.tsx draws them, and Board.tsx saves the change together with the move, so one Undo takes back both.
import { LABEL_FILTER, assigneeFromValue, assigneeKind, assigneeName, assigneeValue, isEmptyValue, optionById, type FieldDef, type FieldType, type Milestone, type Person, type Task } from "./core";
import { byName, namesById } from "./boardPeople";
import { addDays, isDay, orderMilestones, shortDay, weekStart } from "./plan";
import type { TaskPatch } from "./portal";

export const BY_PERSON = "mini:person", BY_LABEL = LABEL_FILTER, BY_MILESTONE = "mini:milestone", BY_DUE = "mini:due";
/** Fields with one value for a task, so that a task has one row. */
export const ROW_FIELDS: readonly FieldType[] = ["select", "person", "agent", "checkbox"];

/** What rows can be made by. `def` is set for a field of the board. No field's id starts with "mini:". */
export interface RowBy { id: string; name: string; def?: FieldDef }

/** What this board can be split by. What nobody uses here is left out, unless it is `now`. */
export function rowChoices(b: { defs: readonly FieldDef[]; tasks: readonly Task[]; milestones: readonly Pick<Milestone, "id">[]; personal: boolean; now?: string }): RowBy[] {
  const on = (id: string, there: boolean): boolean => there || b.now === id;
  return [
    ...(on(BY_PERSON, !b.personal || b.tasks.some((t) => !!assigneeValue(t))) ? [{ id: BY_PERSON, name: "Person" }] : []),
    ...(on(BY_LABEL, b.tasks.some((t) => t.labels.length > 0)) ? [{ id: BY_LABEL, name: "Label" }] : []),
    ...(on(BY_MILESTONE, b.milestones.length > 0) ? [{ id: BY_MILESTONE, name: "Milestone" }] : []),
    { id: BY_DUE, name: "Due date" },
    ...b.defs.filter((d) => ROW_FIELDS.includes(d.type)).map((d) => ({ id: d.id, name: d.name, def: d })),
  ];
}

/** How a row is marked beside its name. */
export type LaneMark = { kind: "person"; name: string } | { kind: "agent" } | { kind: "color"; color: string | undefined } | { kind: "tone"; name: string } | { kind: "milestone" } | { kind: "due"; tone: "overdue" | "today" | "soon" | "none" } | { kind: "yes" } | { kind: "none" };
export interface Lane {
  /** "" is the row of what has no value. */
  key: string; label: string; mark: LaneMark; tasks: Task[];
  /** Why a card from another row cannot be put here, or null. */
  shut: string | null;
  /** A milestone's own day. */
  due?: string | null;
}

export interface RowFacts { people: readonly Person[]; milestones: readonly Milestone[]; today: string; meId: string; doneColumn: string | undefined; /** Every task of the board, for the labels it has. */ tasks: readonly Task[] }

const labelKey = (l: string): string => l.trim().toLowerCase();
/** A task with several labels stands in the row of its first. */
const firstLabel = (t: Pick<Task, "labels">): string => t.labels.map(labelKey).find(Boolean) ?? "";

const DUE_ROWS = [["overdue", "Overdue", "overdue"], ["today", "Today", "today"], ["week", "This week", "soon"], ["next", "Next week", "soon"], ["later", "Later", "soon"], ["", "No due date", "none"], ["past", "Earlier", "none"]] as const;
/** The row a day is in. A finished task is never overdue: it is only earlier. */
export function dueRow(due: string | null | undefined, today: string, done: boolean): string {
  if (!isDay(due)) return "";
  if (due < today) return done ? "past" : "overdue";
  if (due === today) return "today";
  const monday = weekStart(today);
  return due < addDays(monday, 7) ? "week" : due < addDays(monday, 14) ? "next" : "later";
}
/** The day a task gets in a row of days: today, else that week's Friday, or its last day when Friday has gone. Undefined where none fits. */
export function dayOfRow(row: string, today: string): string | null | undefined {
  const monday = weekStart(today), friday = addDays(monday, 4), sunday = addDays(monday, 6);
  switch (row) {
    case "": return null;
    case "today": return today;
    case "week": return friday > today ? friday : sunday > today ? sunday : undefined;
    case "next": return addDays(friday, 7);
    case "later": return addDays(friday, 14);
    default: return undefined;
  }
}

/** The row a task is in. */
export function laneKeyOf(by: RowBy, t: Task, f: Pick<RowFacts, "today" | "doneColumn">): string {
  switch (by.id) {
    case BY_PERSON: return assigneeValue(t);
    case BY_LABEL: return firstLabel(t);
    case BY_MILESTONE: return t.milestoneId ?? "";
    case BY_DUE: return dueRow(t.due, f.today, t.column === f.doneColumn);
    default: {
      const v = t.fields?.[by.id];
      if (by.def?.type === "checkbox") return v === true ? "yes" : "";
      return isEmptyValue(v) ? "" : String(v);
    }
  }
}

const AGENT_SHUT = "Open the task to hand it to an agent", GONE_SHUT = "This choice is not on the board any more";
type Row = Omit<Lane, "tasks">;

/** The rows there can be, in the order they stand, before the ones only a task names. */
function known(by: RowBy, f: RowFacts): Row[] {
  if (by.id === BY_PERSON) {
    const names = namesById(f.people, f.meId), all = [...f.people].sort((a, b) => Number(b.id === f.meId) - Number(a.id === f.meId) || byName(a, b));
    return all.map((p) => ({ key: `user:${p.id}`, label: names.get(p.id) ?? p.name, mark: { kind: "person", name: p.name }, shut: null }));
  }
  if (by.id === BY_LABEL) {
    const seen = new Map<string, string>();
    for (const t of f.tasks) for (const l of t.labels) if (labelKey(l) && !seen.has(labelKey(l))) seen.set(labelKey(l), l.trim());
    return [...seen].map(([key, label]): Row => ({ key, label, mark: { kind: "tone", name: label }, shut: null })).sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: "base", numeric: true }));
  }
  if (by.id === BY_MILESTONE) return orderMilestones([...f.milestones]).map((m) => ({ key: m.id, label: m.title, mark: { kind: "milestone" }, shut: null, due: m.dueDate }));
  if (by.id === BY_DUE) return DUE_ROWS.map(([key, label, tone]) => ({ key, label, mark: { kind: "due", tone }, shut: dayOfRow(key, f.today) === undefined ? (key === "week" ? "This week is over" : "Give the task a date that is still to come") : null }));
  const { def } = by;
  if (def?.type === "select") return (def.options ?? []).map((o) => ({ key: o.id, label: o.label, mark: { kind: "color", color: o.color }, shut: null }));
  if (def?.type === "person") return [...f.people].sort(byName).map((p) => ({ key: p.id, label: p.name, mark: { kind: "person", name: p.name }, shut: null }));
  if (def?.type === "checkbox") return [{ key: "yes", label: def.name, mark: { kind: "yes" }, shut: null }];
  if (def?.type === "agent") return [...new Set(f.tasks.map((t) => t.fields?.[by.id]).filter((v): v is string => typeof v === "string" && v !== ""))].sort((a, b) => a.localeCompare(b)).map((key) => ({ key, label: key, mark: { kind: "agent" }, shut: null }));
  return [];
}
/** A row nobody listed: a bot, somebody who left, an option that was removed. */
function stray(by: RowBy, key: string, t: Task): Row {
  if (by.id === BY_PERSON) {
    const agent = assigneeKind(t) !== "user", name = assigneeName(t);
    return { key, label: name, mark: agent ? { kind: "agent" } : { kind: "person", name }, shut: agent ? AGENT_SHUT : `${name} is not on this board any more` };
  }
  return { key, label: by.id === BY_MILESTONE ? "Another milestone" : by.def?.type === "person" ? "Someone who left" : (by.def && optionById(by.def, key)?.label) ?? "Another choice", mark: { kind: "none" }, shut: GONE_SHUT };
}
const NONE: Record<string, string> = { [BY_PERSON]: "Unassigned", [BY_LABEL]: "No label", [BY_MILESTONE]: "No milestone" };
export const noneLabel = (by: RowBy): string => NONE[by.id] ?? (by.def?.type === "checkbox" ? `Not ${by.name.toLowerCase()}` : `No ${by.name.toLowerCase()}`);

/** Every row, also the empty ones, with what is shown of the board in each. What has no value stands last. */
export function lanesOf(by: RowBy, shown: readonly Task[], f: RowFacts): Lane[] {
  const held = new Map<string, Task[]>();
  for (const t of shown) { const k = laneKeyOf(by, t, f), list = held.get(k); if (list) list.push(t); else held.set(k, [t]); }
  const rows = known(by, f), there = new Set(rows.map((r) => r.key));
  for (const [key, [first]] of held) if (key && first && !there.has(key)) rows.push(stray(by, key, first));
  if (by.id !== BY_DUE) rows.push({ key: "", label: noneLabel(by), mark: { kind: "none" }, shut: by.def?.required && by.def.type !== "checkbox" ? `Every task here needs a ${by.name.toLowerCase()}` : null });
  return rows.map((r) => ({ ...r, tasks: held.get(r.key) ?? [] }));
}

/** What a task becomes in a row: what is saved, how the board shows it until that is confirmed, and the words for it. */
export interface RowChange { patch: Pick<TaskPatch, "assignee" | "assigneeLabel" | "labels" | "milestoneId" | "due" | "fields">; shows: Partial<Pick<Task, "assignee" | "assigneeLabel" | "labels" | "milestoneId" | "due" | "fields">>; said: string }

const giveTo = (value: string, label: string | null, said: string): RowChange => {
  const assignee = assigneeFromValue(value);
  return { patch: { assignee, ...(value.startsWith("bot:") && label ? { assigneeLabel: label } : {}) }, shows: { assignee: typeof assignee === "string" ? assignee : null, assigneeLabel: value ? label : null }, said };
};

/** Null: it is in that row already, or the row takes nothing. */
export function toLane(by: RowBy, lane: Pick<Lane, "key" | "label" | "shut" | "mark">, t: Task, f: Pick<RowFacts, "today" | "doneColumn">): RowChange | null {
  const from = laneKeyOf(by, t, f), { key } = lane;
  if (lane.shut || key === from) return null;
  switch (by.id) {
    case BY_PERSON: return giveTo(key, lane.mark.kind === "person" ? lane.mark.name : lane.label, key ? `Assigned to ${lane.label}` : "Unassigned");
    case BY_LABEL: {
      // The label of the row it leaves goes, the others stay. Without any label there is no row but the last.
      const rest = t.labels.filter((l) => labelKey(l) !== from && labelKey(l) !== key), labels = key ? [lane.label, ...rest] : [];
      return { patch: { labels }, shows: { labels }, said: key ? `Labelled ${lane.label}` : t.labels.length > 1 ? "Labels removed" : "Label removed" };
    }
    case BY_MILESTONE: return { patch: { milestoneId: key || null }, shows: { milestoneId: key || null }, said: key ? `In ${lane.label}` : "No milestone" };
    case BY_DUE: {
      const due = dayOfRow(key, f.today);
      return due === undefined ? null : { patch: { due }, shows: { due }, said: due ? `Due ${shortDay(due)}` : "No due date" };
    }
    default: {
      const value = by.def?.type === "checkbox" ? (key === "yes" ? true : null) : key || null;
      const fields = { ...t.fields };
      if (value === null) delete fields[by.id]; else fields[by.id] = value;
      return { patch: { fields: { [by.id]: value } }, shows: { fields }, said: by.def?.type === "checkbox" ? lane.label : key ? `${by.name}: ${lane.label}` : `${lane.label}` };
    }
  }
}

/** The change that gives a task what `change` took: only that, so what somebody edited meanwhile stays. */
export function rowBack(change: RowChange, was: Task): RowChange {
  const { shows } = change;
  if ("assignee" in shows) return giveTo(assigneeValue(was), was.assigneeLabel, "");
  if (shows.labels) return { patch: { labels: was.labels }, shows: { labels: was.labels }, said: "" };
  if ("milestoneId" in shows) return { patch: { milestoneId: was.milestoneId ?? null }, shows: { milestoneId: was.milestoneId ?? null }, said: "" };
  if ("due" in shows) return { patch: { due: was.due }, shows: { due: was.due }, said: "" };
  const [id] = Object.keys(change.patch.fields ?? {});
  if (id === undefined) return { patch: {}, shows: {}, said: "" };
  const value = was.fields?.[id];
  return { patch: { fields: { [id]: value ?? null } }, shows: { fields: { ...was.fields } }, said: "" };
}

/** Whether a task still has what `change` gave it. */
export function stillIn(change: RowChange, t: Task): boolean {
  const { shows, patch } = change;
  if ("assignee" in shows) return (t.assignee ?? null) === (shows.assignee ?? null) && (!!t.assignee || (t.assigneeLabel ?? null) === (shows.assigneeLabel ?? null));
  if (shows.labels) return shows.labels.map(labelKey).join("\n") === t.labels.map(labelKey).join("\n");
  if ("milestoneId" in shows) return (t.milestoneId ?? null) === (shows.milestoneId ?? null);
  if ("due" in shows) return (t.due ?? null) === (shows.due ?? null);
  return Object.entries(patch.fields ?? {}).every(([id, v]) => (isEmptyValue(t.fields?.[id]) ? null : t.fields?.[id]) === (v ?? null));
}

/** Where a card goes in the whole of a column, given the cards of the row there: before `before`, else after the row's last. Undefined: it stays where it is, or goes to the end. */
export function placeInColumn(full: readonly Task[], cell: readonly Task[], id: string, before: string | null): number | undefined {
  const rest = full.filter((t) => t.id !== id), own = cell.filter((t) => t.id !== id);
  if (before) { const at = rest.findIndex((t) => t.id === before); return at < 0 ? undefined : at; }
  const last = own.at(-1);
  if (last) { const at = rest.findIndex((t) => t.id === last.id); return at < 0 ? undefined : at + 1; }
  const here = full.findIndex((t) => t.id === id);
  return here < 0 ? undefined : here;
}

/** Folded rows are kept by what they are rows of, the last ones only. */
export const foldKey = (by: string, lane: string): string => `${by}/${lane}`;
export const FOLDED_MAX = 200;
export const toggleFold = (folded: readonly string[], key: string): string[] => (folded.includes(key) ? folded.filter((k) => k !== key) : [...folded, key].slice(-FOLDED_MAX));
