// Automatic steps: "when this happens to a task, do that", kept by the board for everyone on it (one room, `board.steps`, with that
// board's permissions; on a personal board the room is this device's). Pure: what a step is, when it applies, what it changes, the
// words for it and what to start from. useAutoSteps.ts keeps and runs them, AutoSteps.tsx draws them.
//
// Three things keep them safe. A step starts from a change somebody made in Board, and the window that made it is the one that runs
// it, so it runs once however many people look on. What a step changes never starts another step. And a date, which nobody "makes"
// happen, is claimed in the room before anything is changed.
import { assigneeName, assigneeValue, fieldChoices, isEmptyValue, type BoardData, type Column, type FieldDef, type FieldValue, type Person, type Task } from "./core";
import { addDays, isDay, shortDay } from "./plan";
import { changesOf, type CellSet } from "./tableCells";
import { token } from "./mentionPick";

export const STEPS_ROOM = "board.steps";
export const MAX_STEPS = 20, MAX_ACTS = 3, MAX_RAN = 60, SOON_MAX = 30, DUE_MAX = 365;
const TEXT_MAX = 500, LABEL_MAX = 40, NAME_MAX = 120, ID_MAX = 200;
/** A claim is kept this long after its day: by then the task has another date or the step has run. */
const CLAIM_DAYS = 45;

/** The names are for saying what a step was about once the thing itself is gone. */
export type When =
  | { k: "added" } | { k: "moved"; to: string; name: string } | { k: "label"; label: string }
  /** `to`: "" for anybody, else a person as the assignee picker has them. */
  | { k: "person"; to: string; name: string }
  | { k: "soon"; days: number } | { k: "over" };
export type Only = { k: "label"; label: string } | { k: "person"; /** "" is nobody. */ to: string; name: string } | { k: "nodate" } | { k: "field"; id: string; name: string; value: string; label: string };
export type Act =
  | { k: "move"; to: string; name: string }
  /** `to`: "" takes the person off, "doer" is whoever made the change, else a person. */
  | { k: "assign"; to: string; name: string }
  | { k: "due"; /** Days from the day it runs; null takes the date off. */ days: number | null }
  | { k: "label"; label: string } | { k: "unlabel"; label: string }
  | { k: "field"; id: string; name: string; value: string; label: string }
  | { k: "comment"; text: string }
  /** `to`: "holder" is whoever has the task, else a person. */
  | { k: "tell"; to: string; name: string; text: string };
export interface StepBody { when: When; only?: Only; acts: Act[] }
export interface By { id: string; name: string }
export interface StepEntry extends StepBody { t: "step"; v: 1; on: boolean; /** When it was last switched on (ms), and that day: dates that came before it are left alone. */ since: number; day: string; by: By; at: number }
export interface Step extends StepEntry { id: string }

export type RanEnd = "done" | "part" | "not" | "back";
/** One time a step ran. `set` and `back` are what it gave the task and what the task had. */
export interface RanEntry { t: "ran"; v: 1; step: string; says: string; task: string; title: string; did: string[]; why: string; end: RanEnd; set: CellSet; back: CellSet; by: By; at: number }
export interface Ran extends RanEntry { id: string }
interface ClaimEntry { t: "claim"; v: 1; day: string; at: number }
export type Entry = StepEntry | RanEntry | ClaimEntry;

// ---------------------------------------------------------------- what is kept

const isRec = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown, most: number): v is string => typeof v === "string" && v.length > 0 && v.length <= most;
const any = (v: unknown, most: number): v is string => typeof v === "string" && v.length <= most;
const whole = (v: unknown, from: number, to: number): v is number => Number.isInteger(v) && Number(v) >= from && Number(v) <= to;
const by = (v: unknown): v is By => isRec(v) && str(v.id, ID_MAX) && any(v.name, NAME_MAX);
const fieldOk = (o: Record<string, unknown>): boolean => str(o.id, ID_MAX) && any(o.name, NAME_MAX) && str(o.value, ID_MAX) && any(o.label, NAME_MAX);

function whenOk(v: unknown): v is When {
  if (!isRec(v)) return false;
  switch (v.k) {
    case "added": case "over": return true;
    case "moved": return str(v.to, ID_MAX) && any(v.name, NAME_MAX);
    case "label": return str(v.label, LABEL_MAX);
    case "person": return any(v.to, ID_MAX) && any(v.name, NAME_MAX);
    case "soon": return whole(v.days, 0, SOON_MAX);
    default: return false;
  }
}
function onlyOk(v: unknown): v is Only {
  if (!isRec(v)) return false;
  return v.k === "nodate" || (v.k === "label" && str(v.label, LABEL_MAX)) || (v.k === "person" && any(v.to, ID_MAX) && any(v.name, NAME_MAX)) || (v.k === "field" && fieldOk(v));
}
function actOk(v: unknown): v is Act {
  if (!isRec(v)) return false;
  switch (v.k) {
    case "move": return str(v.to, ID_MAX) && any(v.name, NAME_MAX);
    case "assign": return any(v.to, ID_MAX) && any(v.name, NAME_MAX);
    case "due": return v.days === null || whole(v.days, 0, DUE_MAX);
    case "label": case "unlabel": return str(v.label, LABEL_MAX);
    case "field": return fieldOk(v);
    case "comment": return str(v.text, TEXT_MAX);
    case "tell": return str(v.to, ID_MAX) && any(v.name, NAME_MAX) && any(v.text, TEXT_MAX);
    default: return false;
  }
}
export const stepId = (random: () => string = () => crypto.randomUUID()): string => `step.${random().toLowerCase()}`;
export const ranId = (random: () => string = () => crypto.randomUUID()): string => `ran.${random().toLowerCase()}`;
export const claimId = (step: string, task: string, day: string): string => `claim.${step.replace(/^step\./, "")}.${task}.${day}`;

/** Why this is not an entry of the room, or null. Asked of what is written and of what is read. */
export function entryProblem(id: string, v: unknown): string | null {
  if (!isRec(v) || v.v !== 1 || typeof v.at !== "number" || !Number.isFinite(v.at)) return "an entry is an object with v: 1 and a time";
  if (v.t === "claim") return id.startsWith("claim.") && isDay(v.day as string) ? null : "a claim is claim.<step>.<task>.<day>";
  if (!by(v.by)) return "by is who did it: {id, name}";
  if (v.t === "step") {
    if (!/^step\.[a-z0-9][a-z0-9-]{3,60}$/.test(id)) return "a step's id is step.<id>";
    if (typeof v.on !== "boolean" || typeof v.since !== "number" || !isDay(v.day as string)) return "a step is on or off, since a day";
    if (!whenOk(v.when)) return "when is what starts it";
    if (v.only !== undefined && !onlyOk(v.only)) return "only is what the task must be like";
    return Array.isArray(v.acts) && v.acts.length > 0 && v.acts.length <= MAX_ACTS && v.acts.every(actOk) ? null : `acts is 1 to ${MAX_ACTS} things to do`;
  }
  if (v.t === "ran") return id.startsWith("ran.") && str(v.step, ID_MAX) && any(v.says, 1_000) && str(v.task, ID_MAX) && any(v.title, 500) && Array.isArray(v.did) && v.did.length <= 9 && v.did.every((d) => any(d, 300))
    && any(v.why, 1_000) && ["done", "part", "not", "back"].includes(v.end as string) && isRec(v.set) && isRec(v.back) ? null : "what ran says which step, on which task and what it did";
  return "an entry is a step, a claim or what ran";
}

type Row = { id: string; value: unknown };
export const readSteps = (rows: Iterable<Row>): Step[] => [...rows].flatMap(({ id, value }) => (entryProblem(id, value) === null && (value as Entry).t === "step" ? [{ ...(value as StepEntry), id }] : [])).sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
/** The newest first. */
export const readRan = (rows: Iterable<Row>): Ran[] => [...rows].flatMap(({ id, value }) => (entryProblem(id, value) === null && (value as Entry).t === "ran" ? [{ ...(value as RanEntry), id }] : [])).sort((a, b) => b.at - a.at || (a.id < b.id ? 1 : -1));
/** What no longer needs keeping: the oldest of what ran, and claims long past their day, but for a task that still has that date. */
export function stale(rows: Iterable<Row>, today: string, tasks: readonly Pick<Task, "id" | "due">[]): string[] {
  const all = [...rows], old = addDays(today, -CLAIM_DAYS), dated = new Set(tasks.map((t) => `${t.id}.${t.due}`));
  return [...readRan(all).slice(MAX_RAN).map((r) => r.id), ...all.flatMap(({ id, value }) => ((value as Entry | null)?.t === "claim" && (value as ClaimEntry).day < old && !dated.has(id.split(".").slice(2).join(".")) ? [id] : []))];
}

// ---------------------------------------------------------------- when a step applies

export interface Facts { columns: readonly Column[]; people: Person[]; defs: readonly FieldDef[]; tasks: Task[]; today: string; doneColumn: string | undefined; personal: boolean }
export const factsOf = (d: BoardData, today: string, doneColumn: string | undefined): Facts => ({ columns: d.board.columns, people: d.people, defs: (d.board.fields ?? []).filter((f) => !f.hidden), tasks: d.tasks, today, doneColumn, personal: !!d.board.personal });

/** A change of a task that somebody made and the board has confirmed. `was` is the task before it; null for a new one. */
export interface Happened { task: Task; was: Task | null }

const has = (t: Pick<Task, "labels">, label: string): boolean => t.labels.some((l) => l.toLowerCase() === label.toLowerCase());
const fieldIs = (v: FieldValue | undefined, value: string): boolean => (Array.isArray(v) ? v.includes(value) : value === "true" || value === "false" ? (v === true) === (value === "true") : v === value);
export function fits(only: Only | undefined, t: Task): boolean {
  if (!only) return true;
  if (only.k === "label") return has(t, only.label);
  if (only.k === "person") return assigneeValue(t) === only.to;
  return only.k === "nodate" ? !t.due : fieldIs(t.fields?.[only.id], only.value);
}
/** The day a date step is about for this task, or null when its day has not come, or its work is done. */
export function dateDay(when: When, t: Task, f: Pick<Facts, "today" | "doneColumn">): string | null {
  if ((when.k !== "soon" && when.k !== "over") || !t.due || !isDay(t.due) || t.column === f.doneColumn) return null;
  if (when.k === "over") return t.due < f.today ? addDays(t.due, 1) : null;
  return t.due >= f.today && t.due <= addDays(f.today, when.days) ? addDays(t.due, -when.days) : null;
}
/** Whether what happened starts this step. */
export function starts(s: StepBody, h: Happened, f: Pick<Facts, "today" | "doneColumn">): boolean {
  const { task: t, was } = h, w = s.when;
  if (!fits(s.only, t)) return false;
  switch (w.k) {
    case "added": return was === null;
    case "moved": return t.column === w.to && (was === null || was.column !== w.to);
    case "label": return has(t, w.label) && (was === null || !has(was, w.label));
    case "person": { const now = assigneeValue(t); return !!now && (w.to === "" || now === w.to) && (was === null || assigneeValue(was) !== now); }
    // Somebody just gave it a date that is this close, or past: its day may have gone by already.
    default: return dateDay(w, t, f) !== null && (was === null || was.due !== t.due || was.column !== t.column) && (was === null || dateDay(w, was, f) === null);
  }
}
/** The tasks whose day came since the step was switched on, for a board that is open. */
export function dueNow(s: Step, f: Pick<Facts, "tasks" | "today" | "doneColumn">): { task: Task; day: string }[] {
  if (!s.on || (s.when.k !== "soon" && s.when.k !== "over")) return [];
  return f.tasks.flatMap((task) => { const day = dateDay(s.when, task, f); return day !== null && day > s.day && fits(s.only, task) ? [{ task, day }] : []; });
}
/** The tasks that are as the step waits for right now: what trying it shows. A new task cannot be one of them. */
export function likeNow(s: StepBody, f: Facts): Task[] {
  const w = s.when;
  return f.tasks.filter((t) => fits(s.only, t) && (w.k === "added" ? false : w.k === "moved" ? t.column === w.to : w.k === "label" ? has(t, w.label) : w.k === "person" ? !!assigneeValue(t) && (w.to === "" || assigneeValue(t) === w.to) : dateDay(w, t, f) !== null));
}

// ---------------------------------------------------------------- what it changes

/** What the step gives this task: one save, one move and what is written under it. `did` says each part in the past tense. */
export interface Doing { set: CellSet; comments: { text: string; did: string; /** It is for whoever runs it: said here, since nobody is told of their own comment. */ self?: true }[]; /** Why a part cannot be done. */ not: string[] }
export function doingOf(s: StepBody, t: Task, f: Facts, doer: By): Doing {
  const set: CellSet = {}, comments: Doing["comments"] = [], not: string[] = [], gone = missing({ when: { k: "added" }, acts: s.acts }, f);
  let labels: string[] | undefined;
  if (gone.length) return { set: {}, comments: [], not: [`${gone[0]}.`] };
  for (const a of s.acts) {
    switch (a.k) {
      case "move": set.column = a.to; break;
      case "assign": {
        const to = a.to === "doer" ? `user:${doer.id}` : a.to;
        if (a.to === "doer" && !f.personal && !f.people.some((p) => p.id === doer.id)) { not.push("Whoever changed it is not on this board."); break; }
        set.assignee = to; break;
      }
      case "due": set.due = a.days === null ? null : addDays(f.today, a.days); break;
      case "label": if (!has({ labels: labels ?? t.labels }, a.label)) labels = [...(labels ?? t.labels), a.label]; break;
      case "unlabel": if (has({ labels: labels ?? t.labels }, a.label)) labels = (labels ?? t.labels).filter((l) => l.toLowerCase() !== a.label.toLowerCase()); break;
      case "field": {
        const def = f.defs.find((d) => d.id === a.id), was = t.fields?.[a.id];
        set.fields = { ...set.fields, [a.id]: def?.type === "checkbox" ? a.value === "true" : def?.type === "multiselect" || def?.type === "tags" ? (fieldIs(was, a.value) ? was ?? null : [...(Array.isArray(was) ? was : []), a.value]) : a.value };
        break;
      }
      case "comment": comments.push({ text: a.text, did: "commented" }); break;
      case "tell": {
        const holder = assigneeValue(t), id = a.to === "holder" ? (set.assignee ?? holder).replace(/^user:/, "") : a.to.replace(/^user:/, ""), p = f.people.find((x) => x.id === id);
        if (!p) { not.push(a.to === "holder" ? "No person has it, so nobody was told." : `${a.name} is not on this board.`); break; }
        const words = a.text.trim() || tellWords(s.when);
        comments.push(p.id === doer.id ? { text: words, did: `told ${p.name}`, self: true } : { text: `${token(p.id)} ${words}`, did: `told ${p.name}` });
        break;
      }
    }
  }
  if (labels) set.labels = labels;
  return { set: changesOf(t, set) ?? {}, comments, not };
}
/** What a person is told when nobody wrote anything else. */
export function tellWords(w: When): string {
  switch (w.k) {
    case "added": return "This task was added.";
    case "moved": return `This task is in ${w.name} now.`;
    case "label": return `This task is marked “${w.label}” now.`;
    case "person": return "This task has somebody now.";
    case "soon": return w.days === 0 ? "This task is due today." : "This task is due soon.";
    case "over": return "This task is past its date.";
  }
}
/** What was changed, a few words each: "moved to Doing", "due Jan 2". */
export function didWords(set: CellSet, was: Task, f: Pick<Facts, "columns" | "people" | "defs" | "tasks">): string[] {
  const out: string[] = [];
  if (set.column !== undefined) out.push(`moved to ${f.columns.find((c) => c.id === set.column)?.name ?? "another column"}`);
  if (set.assignee !== undefined) out.push(set.assignee ? `given to ${f.people.find((p) => `user:${p.id}` === set.assignee)?.name ?? "you"}` : `taken from ${assigneeName(was)}`);
  if (set.due !== undefined) out.push(set.due ? `due ${shortDay(set.due)}` : "date taken off");
  if (set.labels !== undefined) {
    for (const l of set.labels) if (!has(was, l)) out.push(`label “${l}” added`);
    for (const l of was.labels) if (!has({ labels: set.labels }, l)) out.push(`label “${l}” taken off`);
  }
  for (const [id, v] of Object.entries(set.fields ?? {})) { const def = f.defs.find((d) => d.id === id); if (def) out.push(`${def.name}: ${valueName(def, v, f)}`); }
  return out;
}
const valueName = (def: FieldDef, v: FieldValue, f: Pick<Facts, "tasks" | "people">): string => def.type === "checkbox" ? (v === true ? "yes" : "no") : isEmptyValue(v) ? "empty" : (Array.isArray(v) ? v : [v]).map((x) => fieldChoices(def, f.tasks, f.people).find((c) => c.value === x)?.label ?? String(x)).join(", ");

/** The parts of a step that this board does not have any more, in words. A step with one of them does not run. */
export function missing(s: StepBody, f: Pick<Facts, "columns" | "people" | "defs" | "personal">): string[] {
  const column = (id: string, name: string) => (f.columns.some((c) => c.id === id) ? [] : [`The column “${name}” is not on this board any more`]);
  const person = (to: string, name: string) => (!to.startsWith("user:") || f.people.some((p) => `user:${p.id}` === to) ? [] : [`${name} is not on this board any more`]);
  const field = (id: string, name: string) => (f.defs.some((d) => d.id === id) ? [] : [`The field “${name}” is not on this board any more`]);
  const w = s.when, o = s.only;
  return [
    ...(w.k === "moved" ? column(w.to, w.name) : w.k === "person" ? person(w.to, w.name) : []),
    ...(o?.k === "person" ? person(o.to, o.name) : o?.k === "field" ? field(o.id, o.name) : []),
    ...s.acts.flatMap((a) => (a.k === "move" ? column(a.to, a.name) : a.k === "assign" || a.k === "tell" ? person(a.to, a.name) : a.k === "field" ? field(a.id, a.name) : [])),
  ];
}
/** Why it cannot be kept as it is, or null: a step that would undo what starts it says nothing to anybody. */
export function bodyProblem(s: StepBody): string | null {
  const w = s.when;
  if (w.k === "label" && !w.label.trim()) return "Name the label that starts it.";
  if (s.only?.k === "label" && !s.only.label.trim()) return "Name the label the task must have.";
  if (!s.acts.length) return "Choose something for it to do.";
  for (const a of s.acts) {
    if ((a.k === "label" || a.k === "unlabel") && !a.label.trim()) return "Name the label to add or take off.";
    if (a.k === "comment" && !a.text.trim()) return "Write the comment it adds.";
    if (w.k === "moved" && a.k === "move" && a.to === w.to) return `A task that comes to ${w.name} is there already. Choose another column.`;
    if (w.k === "label" && a.k === "label" && a.label.trim().toLowerCase() === w.label.trim().toLowerCase()) return "The task has that label already. Choose another one.";
  }
  const kinds = s.acts.filter((a) => a.k === "move" || a.k === "assign" || a.k === "due").map((a) => a.k);
  return new Set(kinds).size < kinds.length ? "It does the same thing twice. Take one of them away." : null;
}

// ---------------------------------------------------------------- words

const days = (n: number): string => (n === 1 ? "1 day" : `${n} days`);
export function whenWords(w: When): string {
  switch (w.k) {
    case "added": return "a task is added";
    case "moved": return `a task comes to ${w.name}`;
    case "label": return `a task gets the label “${w.label}”`;
    case "person": return w.to ? `a task is given to ${w.name}` : "a task is given to somebody";
    case "soon": return w.days === 0 ? "a task is due today" : w.days === 1 ? "a task is due tomorrow" : `a task is due in ${w.days} days`;
    case "over": return "a task is past its date";
  }
}
export function onlyWords(o: Only): string {
  switch (o.k) {
    case "label": return `it has the label “${o.label}”`;
    case "person": return o.to ? `${o.name} has it` : "nobody has it";
    case "nodate": return "it has no date";
    case "field": return `${o.name} is ${o.label}`;
  }
}
export function actWords(a: Act): string {
  switch (a.k) {
    case "move": return `move it to ${a.name}`;
    case "assign": return a.to === "" ? "take its person off" : a.to === "doer" ? "give it to whoever did that" : `give it to ${a.name}`;
    case "due": return a.days === null ? "take its date off" : a.days === 0 ? "make it due that day" : `make it due ${days(a.days)} later`;
    case "label": return `add the label “${a.label}”`;
    case "unlabel": return `take the label “${a.label}” off`;
    case "field": return `set ${a.name} to ${a.label}`;
    case "comment": return `comment “${a.text.length > 60 ? `${a.text.slice(0, 59).trimEnd()}…` : a.text}”`;
    case "tell": return `tell ${a.to === "holder" ? "whoever has it" : a.name}`;
  }
}
const list = (parts: readonly string[]): string => (parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`);
/** "When a task comes to Done, and nobody has it, give it to whoever did that." */
export const stepWords = (s: StepBody): string => `When ${whenWords(s.when)}${s.only ? `, and ${onlyWords(s.only)}` : ""}, ${list(s.acts.map(actWords))}.`;
export const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

// ---------------------------------------------------------------- ready-made ones

export interface Ready { id: string; title: string; body: StepBody }
/** Steps that make sense on this board as it is: its own columns by name, and nothing about people where there is only one. */
export function readyMade(f: Pick<Facts, "columns" | "doneColumn" | "personal">, reviewColumn?: string): Ready[] {
  const at = (id: string | undefined) => f.columns.find((c) => c.id === id), done = at(f.doneColumn), first = f.columns[0], middle = f.columns.filter((c) => c.id !== first?.id && c.id !== done?.id);
  const working = middle[0], review = at(reviewColumn) ?? middle.find((c) => /review|check|approv/i.test(c.name));
  const out: Ready[] = [];
  const add = (id: string, title: string, body: StepBody) => out.push({ id, title, body });
  if (!f.personal && working) add("mine", "Whoever starts it, has it", { when: { k: "moved", to: working.id, name: working.name }, only: { k: "person", to: "", name: "" }, acts: [{ k: "assign", to: "doer", name: "" }] });
  add("date", "Every new task gets a date", { when: { k: "added" }, only: { k: "nodate" }, acts: [{ k: "due", days: 7 }] });
  add("urgent", "Urgent means today", { when: { k: "label", label: "Urgent" }, acts: [{ k: "due", days: 0 }] });
  if (!f.personal) add("soon", "Remind whoever has it, a day before", { when: { k: "soon", days: 1 }, acts: [{ k: "tell", to: "holder", name: "", text: "" }] });
  else if (working) add("today", `What is due today goes to ${working.name}`, { when: { k: "soon", days: 0 }, acts: [{ k: "move", to: working.id, name: working.name }] });
  add("late", "Mark what is late", { when: { k: "over" }, acts: [{ k: "label", label: "Late" }] });
  if (done) add("tidy", `Tidy up in ${done.name}`, { when: { k: "moved", to: done.id, name: done.name }, acts: [{ k: "unlabel", label: "Urgent" }, { k: "unlabel", label: "Late" }] });
  if (!f.personal && review && review.id !== working?.id) add("review", `Two days for ${review.name}`, { when: { k: "moved", to: review.id, name: review.name }, acts: [{ k: "due", days: 2 }] });
  return out;
}

/** The same step whatever its place, state or names: to not offer what is there already. */
export const bodyKey = (s: StepBody): string => JSON.stringify([s.when, s.only ?? null, s.acts]);
export const bodyOf = ({ when, only, acts }: StepBody): StepBody => ({ when, ...(only ? { only } : {}), acts });
