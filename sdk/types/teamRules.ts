// A team's rules, "When this happens, do this", as the core rooms `rules` and `ruleruns` hold them (docs/design/team-rules.md). Pure:
// what a rule may say, whether it fits what somebody just did, and what is kept of what it did.
//
// A rule belongs to one workspace or project and acts only there, on what somebody in it did. It runs in that person's own Mini and as
// them, so it can do nothing they could not. A rule never sets off a rule. Any teammate's Mini can write the rooms, so each part is
// checked, cut, and drawn as text.
import type { CoreEntry } from "./coreRoom";
import { ID, actor, type Actor } from "./discussionIndex";
import { shortHash } from "./itemDiscussion";
import { parseSharedKey } from "./sharedItem";

export type { Actor } from "./discussionIndex";

const RULE = "rule-", OFF = "off-", RUN = "run-";
/** What the board and a task say after "via" for what a rule did. Seeing it, no rule starts. */
export const RULE_VIA = "Team rule";
/** More than this and nobody knows what happens by itself. */
export const RULES_MAX = 20;
export const STEPS_MAX = 3;
export const TITLE_MAX = 80;
export const SAY_MAX = 280;
export const DAYS_MAX = 60;
/** What rules did is kept this long, and this many at most. */
export const RUNS_MAX = 100;
export const RUNS_MS = 30 * 864e5;

export interface Column { id: string; name: string }
/** What starts a rule. `moved`: into this column, by hand. `given`: to this person, or to anybody. */
export type When =
  | { on: "done" } | { on: "added" } | { on: "moved"; column: Column } | { on: "given"; to?: Actor };
/** Who gets a new task: nobody yet, whoever did what started the rule, or this person. */
export type For = "none" | "who" | Actor;
export type Step =
  | { do: "task"; title: string; to: For; /** The day it is due, counted from the day the rule runs. */ days?: number }
  | { do: "shelf" }
  | { do: "say"; text: string; to?: Actor }
  | { do: "give"; to: Actor }
  | { do: "move"; column: Column };
export interface RuleWords { when: When; does: Step[] }
export interface Rule extends RuleWords {
  id: string; on: boolean;
  /** Who added it, and who changed it or switched it last, by the Portal's word. */ by: Actor; changedBy: string;
  /** It says something this Mini does not know: it is shown, and does not run here. */ newer?: true;
  pos: number; at: number; seq: number; value: unknown;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
/** One line without hidden characters, cut at `max`. */
export const ruleLine = (v: unknown, max: number): string => (typeof v === "string" ? [...v.replace(/[\s\p{Cc}\p{Cf}]+/gu, " ").trim()].slice(0, max).join("").trim() : "");
const person = (v: unknown): Actor | null => (isObj(v) ? actor(v.id, v.name) : null);
const column = (v: unknown): Column | null => (isObj(v) && typeof v.id === "string" && v.id.length > 0 && v.id.length <= 128 ? { id: v.id, name: ruleLine(v.name, 80) || "A column" } : null);

function parseWhen(v: unknown): When | null {
  if (!isObj(v)) return null;
  if (v.on === "done" || v.on === "added") return { on: v.on };
  if (v.on === "moved") { const c = column(v.column); return c && { on: "moved", column: c }; }
  if (v.on === "given") { const to = person(v.to); return v.to != null && !to ? null : { on: "given", ...(to ? { to } : {}) }; }
  return null;
}
function parseStep(v: unknown): Step | null {
  if (!isObj(v)) return null;
  if (v.do === "shelf") return { do: "shelf" };
  if (v.do === "task") {
    const title = ruleLine(v.title, TITLE_MAX), to = v.to === "none" || v.to === "who" ? v.to : person(v.to);
    const days = typeof v.days === "number" && Number.isInteger(v.days) && v.days >= 0 && v.days <= DAYS_MAX ? v.days : undefined;
    return title && to ? { do: "task", title, to, ...(days !== undefined ? { days } : {}) } : null;
  }
  if (v.do === "say") { const text = ruleLine(v.text, SAY_MAX), to = person(v.to); return text && (v.to == null || to) ? { do: "say", text, ...(to ? { to } : {}) } : null; }
  if (v.do === "give") { const to = person(v.to); return to && { do: "give", to }; }
  if (v.do === "move") { const c = column(v.column); return c && { do: "move", column: c }; }
  return null;
}
/** The words of a rule as they may be kept, or null when something is missing. */
export function cleanRule(v: { when?: unknown; does?: unknown }): RuleWords | null {
  const when = parseWhen(v.when), all = Array.isArray(v.does) ? v.does : [], does = all.map(parseStep);
  return when && does.length > 0 && does.length <= STEPS_MAX && does.every((s) => s !== null) ? { when, does: does as Step[] } : null;
}

export const ruleId = (id: string): string => `${RULE}${id}`;
export const ruleValue = (r: RuleWords & { on: boolean; by: Actor; pos: number }): Record<string, unknown> => ({ v: 1, when: r.when, does: r.does, on: r.on, by: r.by, pos: r.pos });
export function parseRule(e: CoreEntry): Rule | null {
  const id = e.id.startsWith(RULE) ? e.id.slice(RULE.length) : "", v = e.value;
  if (!ID.test(id) || !isObj(v) || typeof v.v !== "number") return null;
  const by = person(v.by) ?? { id: "", name: "A teammate" }, words = v.v === 1 ? cleanRule(v) : null;
  const rest = { id, on: v.on === true, by, changedBy: e.by, pos: typeof v.pos === "number" && Number.isFinite(v.pos) ? v.pos : 0, at: e.at, seq: e.seq, value: v };
  // A rule with a part left out would do something else than the team said.
  return words ? { ...words, ...rest } : { when: parseWhen(v.when) ?? { on: "added" }, does: [], newer: true, ...rest };
}
export const rulesOf = (entries: readonly CoreEntry[]): Rule[] => entries.flatMap((e) => parseRule(e) ?? []).sort((a, b) => a.pos - b.pos || a.id.localeCompare(b.id));

/** "Do not run rules for what I do": one entry for each person, and only their own word counts. */
export const offId = (person: string): string => `${OFF}${person}`;
export const offFor = (entries: readonly CoreEntry[], person: string): CoreEntry | undefined => entries.find((e) => e.id === offId(person) && e.by === person && isObj(e.value) && e.value.off === true);

// ---------------------------------------------------------------- in words

/** "a task is finished" */
export function whenWords(w: When): string {
  switch (w.on) {
    case "done": return "a task is finished";
    case "added": return "a task is added";
    case "moved": return `a task is moved to ${w.column.name}`;
    case "given": return w.to ? `a task is given to ${w.to.name}` : "a task is given to somebody";
  }
}
const inDays = (n: number): string => (n === 0 ? "due the same day" : n === 1 ? "due the next day" : n % 7 === 0 ? (n === 7 ? "due a week later" : `due ${n / 7} weeks later`) : `due ${n} days later`);
/** "add a task “Check it” for Priya, due the next day" */
export function stepWords(s: Step): string {
  switch (s.do) {
    case "task": return `add a task “${s.title}”${s.to === "none" ? "" : ` for ${s.to === "who" ? "whoever did it" : s.to.name}`}${s.days === undefined ? "" : `, ${inDays(s.days)}`}`;
    case "shelf": return "put it on the team shelf";
    case "say": return `write “${s.text}” on it${s.to ? ` and tell ${s.to.name}` : ""}`;
    case "give": return `give it to ${s.to.name}`;
    case "move": return `move it to ${s.column.name}`;
  }
}
const listed = (all: readonly string[]): string => (all.length < 2 ? all.join("") : `${all.slice(0, -1).join(", ")}${all.length > 2 ? "," : ""} and ${all.at(-1)}`);
/** "When a task is finished, add a task “Check it” for Priya and put it on the team shelf" */
export const ruleWords = (r: RuleWords): string => `When ${whenWords(r.when)}, ${listed(r.does.map(stepWords))}`;
/** The comment a rule writes. It goes out in the name of whoever set the rule off, to the board and to inboxes, so it starts with whose words
 *  they are: a teammate's rule never sounds like that person, nor gives their answer ("Looks good.", "I have this.") for them. */
export const saidBody = (s: { text: string; to?: Actor }): string => `${s.to ? `@{user:${s.to.id}} ` : ""}Team rule: ${s.text}`;
/** The name of a task a rule adds: the team's words, and what it is about. A long name is cut at its end, never the words. */
export function madeTitle(words: string, about: string, max: number): string {
  const all = [...`${words}: ${about}`];
  return all.length <= max ? all.join("") : `${all.slice(0, max - 1).join("").trimEnd()}…`;
}

/** What a rule names that is no longer here: its column, or somebody who has left. Null when it can do all it says. */
export function missingIn(r: RuleWords, place: { columns: readonly Column[]; people: readonly Actor[] }): string | null {
  const cols = new Set(place.columns.map((c) => c.id)), who = new Set(place.people.map((p) => p.id));
  const named = [r.when.on === "moved" ? r.when.column : null, ...r.does.map((s) => (s.do === "move" ? s.column : null))].filter((c) => c !== null);
  const people = [r.when.on === "given" ? r.when.to : null, ...r.does.map((s) => (s.do === "give" || s.do === "say" ? s.to : s.do === "task" && typeof s.to === "object" ? s.to : null))].filter((p) => p != null);
  const c = named.find((x) => !cols.has(x.id)), p = people.find((x) => !who.has(x.id));
  return c ? `${c.name} is no longer on the board.` : p ? `${p.name} is no longer here.` : null;
}
/** The rule with the names its columns and people have now, for a list that says them. */
export function withNames<T extends RuleWords>(r: T, place: { columns: readonly Column[]; people: readonly Actor[] }): T {
  const col = (c: Column): Column => place.columns.find((x) => x.id === c.id) ?? c, who = (a: Actor): Actor => place.people.find((x) => x.id === a.id) ?? a;
  return {
    ...r,
    when: r.when.on === "moved" ? { on: "moved", column: col(r.when.column) } : r.when.on === "given" && r.when.to ? { on: "given", to: who(r.when.to) } : r.when,
    does: r.does.map((s): Step => (s.do === "move" ? { do: "move", column: col(s.column) } : s.do === "give" ? { do: "give", to: who(s.to) } : s.do === "say" && s.to ? { ...s, to: who(s.to) } : s.do === "task" && typeof s.to === "object" ? { ...s, to: who(s.to) } : s)),
  };
}

// ---------------------------------------------------------------- does it fit

/** What this person just did to a task, from the Portal's events of a few seconds, and the task as it is after them. */
export interface TaskDid {
  added: boolean; moved: boolean; given: boolean;
  now: { column: string; done: boolean; /** The person who has it. */ assignee: string | null; /** The bot that has it, by its address. */ bot?: string | null };
}
/** A task that was moved on again before the rule looked is where it is now, so the rule for the column in between leaves it. */
export function fits(w: When, d: TaskDid): boolean {
  switch (w.on) {
    case "added": return d.added;
    case "done": return d.moved && d.now.done;
    case "moved": return d.moved && d.now.column === w.column.id;
    case "given": return d.given && d.now.assignee !== null && (!w.to || w.to.id === d.now.assignee);
  }
}
/** A step that would change nothing is not done, and not told: the task is there already, or has this person already. */
export const needless = (s: Step, now: TaskDid["now"]): boolean => (s.do === "give" ? s.to.id === now.assignee : s.do === "move" ? s.column.id === now.column : false);

// ---------------------------------------------------------------- what a rule did

/** What to undo of a step: the task it added, the item it put on the shelf, or how the task was. */
export type Back =
  | { kind: "task"; id: string; /** As it was made: changed since, it stays. */ at: number }
  | { kind: "shelf" }
  | { kind: "give"; /** A person, or the address of a bot. */ was: string | null; to: string }
  | { kind: "move"; was: string; to: string };
export interface StepDone { /** What was done, or why it was not: "Added “Check it: Launch page” for Priya". */ words: string; ok: boolean; back?: Back }
export interface RunItem { app: string; key: string; title: string }
export interface Run {
  id: string; rule: string; /** What the rule said then. A rule that was changed or taken out keeps its history. */ words: string;
  item: RunItem; steps: StepDone[]; /** "doing": claimed; its Mini may have been closed in the middle. */ state: "doing" | "done" | "undone";
  who: Actor; at: number; seq: number;
}
/** The same thing done once has the same run in every Mini that hears of it, so only the first to write it goes on. */
export const runId = (rule: string, what: string): string => `${RUN}${shortHash(`${rule}\u0000${what}`)}`;
export const runValue = (r: Omit<Run, "id" | "seq">): Record<string, unknown> => ({ v: 1, rule: r.rule, words: r.words, item: r.item, steps: r.steps, state: r.state, who: r.who, at: r.at });

const text = (v: unknown, max = 128): string | null => (typeof v === "string" && v.length > 0 && v.length <= max ? v : null);
function parseBack(v: unknown): Back | undefined {
  if (!isObj(v)) return undefined;
  if (v.kind === "shelf") return { kind: "shelf" };
  if (v.kind === "task") { const id = text(v.id); return id && typeof v.at === "number" ? { kind: "task", id, at: v.at } : undefined; }
  if (v.kind === "give") { const to = text(v.to); return to ? { kind: "give", was: text(v.was), to } : undefined; }
  if (v.kind === "move") { const to = text(v.to), was = text(v.was); return to && was ? { kind: "move", was, to } : undefined; }
  return undefined;
}
export function parseRun(e: CoreEntry): Run | null {
  const v = e.value;
  if (!e.id.startsWith(RUN) || !isObj(v) || v.v !== 1 || !isObj(v.item)) return null;
  const key = parseSharedKey(v.item.key), app = text(v.item.app), title = ruleLine(v.item.title, 200), who = person(v.who), words = ruleLine(v.words, 1000);
  // The Portal says who wrote it: nobody can put a run down to somebody else.
  if (!key || !app || !title || !who || who.id !== e.by || typeof v.rule !== "string" || !words) return null;
  const steps = (Array.isArray(v.steps) ? v.steps.slice(0, STEPS_MAX) : []).flatMap((s): StepDone[] => {
    const said = isObj(s) ? ruleLine(s.words, 400) : "", back = isObj(s) ? parseBack(s.back) : undefined;
    return said ? [{ words: said, ok: isObj(s) && s.ok === true, ...(back ? { back } : {}) }] : [];
  });
  return { id: e.id, rule: v.rule, words, item: { app, key, title }, steps, state: v.state === "undone" ? "undone" : v.state === "done" ? "done" : "doing", who, at: e.at, seq: e.seq };
}
/** Newest first. */
export const runsOf = (entries: readonly CoreEntry[]): Run[] => entries.flatMap((e) => parseRun(e) ?? []).sort((a, b) => b.at - a.at || b.seq - a.seq);
/** What to take out with the next write, so that the room stays small. What is no run goes too. */
export function oldRuns(entries: readonly CoreEntry[], now: number): CoreEntry[] {
  const known = new Set(runsOf(entries).slice(0, RUNS_MAX - 10).filter((r) => now - r.at < RUNS_MS).map((r) => r.id));
  return entries.filter((e) => !known.has(e.id)).sort((a, b) => a.at - b.at).slice(0, 40);
}
export const undoable = (r: Run): boolean => r.state === "done" && r.steps.some((s) => s.ok && s.back);
