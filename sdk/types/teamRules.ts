// A team's rules, "When this happens, do this", as the core rooms `rules` and `ruleruns` hold them (docs/design/team-rules.md). Pure:
// what a rule may say, whether it fits what somebody just did, and what is kept of what it did.
//
// A rule belongs to one workspace or project and acts only there, on what somebody in it did. It runs in that person's own Mini and as
// them, so it can do nothing they could not. A rule never sets off a rule. Any teammate's Mini can write the rooms, so each part is
// checked, cut, and drawn as text.
import * as MINI from "./appIds.ts";
import type { CoreEntry } from "./coreRoom";
import { ID, actor, type Actor } from "./discussionIndex";
import { shortHash } from "./itemDiscussion";
import { QUESTION_MAX, readyQuestion } from "./itemQuestion";
import { dayAfter, eachWords, inDays, parseEach, type Each } from "./ruleDays";
import { oneLine } from "./oneLine";
import { isLine, lineWords, missingOther, otherFits, otherPeople, otherWords, parseLine, parseOther, withOther, withOtherPeople, type LineWhen, type OtherStep } from "./ruleAmounts";
import { missingRecord, namesWhoever, parseRecordStep, parseRecordWhen, recordPeople, recordStepWords, recordWhenWords, sameTable, tableHere, takesFrom, withRecordPeople, withTable, type RecordStep, type RecordWhen, type TableHere } from "./ruleRecords";
import { parseSharedKey, type RecordFields } from "./sharedItem";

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
/** As the board: it refuses a longer label. */
export const LABEL_MAX = 24;
/** What rules did is kept this long, and this many at most. */
export const RUNS_MAX = 100;
export const RUNS_MS = 30 * 864e5;
/** Of the last day more are kept, for the room to know what was done already. The room holds 2,000. */
const RUNS_DAY_MAX = 1000;
/** Of the runs for a finished set of tasks. */
const SETS_MAX = 40;
/** A task that became late longer ago than this is left alone: whoever comes back from a holiday does not set off a week of rules at once. */
export const LATE_DAYS = 7;
/** A Mini that has not looked for this many days cannot tell who is new: it only learns who is there. */
export const JOINED_DAYS = 21;
/** Of the runs for rows of a table: a busy one adds many in a week, and each device knows by itself which rows it has seen. */
export const ROWS_MAX = 600;
export const SAYS_MAX = 80;

export interface Column { id: string; name: string }
export type Milestone = Column;
/** A table a team shares, in the Tables app. */
export interface Table extends Column { columns: Column[] }
/** What a row has to say under one column of its table, however it is written there. */
export interface Says extends Column { is: string }
/** An app whose items a rule is for, with the name it had when the rule was written. */
export interface App { id: string; name: string }
/** The day a task is due starts a rule, and nobody does. */
export type DueDay = "soon" | "late";
/** Time that passes starts a rule: a day it is due, or days with nothing on the task. */
export type Day = DueDay | "still";
/** Something the whole team had open is over: a goal it worked toward, or a question it was asked. */
export type Ending = "reached" | "closed";
/** Days on which nothing happens to a task: to one somebody has, or to one nobody takes. */
export type Standing = "still" | "free";
/**
 * What starts a rule. About a task, `moved`: into this column, by hand; `given`: to this person, or to anybody. About any item a team
 * has, a note or a task: put on the team shelf, handed over, said to look good or to need changes, something decided about it, its
 * discussion resolved.
 *
 * `soon` and `late`: nobody does it. It is due the next day, or its day passed, it is not finished, and the Mini of whoever has it sees to
 * that. `still`: nor here: a task stood in this column for so many days with no change and no word from anybody. `free`: nor here: nobody took a task
 * in this column for so many days. `label`: only for tasks that have it. `app`: only for items of that app.
 *
 * `all`: somebody finishes the last open task of a set, the ones with a label or the ones in a milestone.
 *
 * `time`: a day comes, such as every Monday. The first Mini that is open here that day sees to it, once for the team.
 *
 * `reached`: somebody says a goal is reached. `closed`: a poll somebody answered closes, by hand or by itself. Whoever ended it has it seen to in their
 * Mini, or the first one that is open after that.
 *
 * `joined`: somebody new may work here. The first Mini that notices sees to it.
 *
 * `row`: a row was added to this table; or, with `where`, one of its rows says this under that column. The Mini of whoever wrote it sees to it, or the
 * first other one that notices.
 * `record`: somebody adds a record to an app made in Builder that shares them, or gives one of its fields this value (ruleRecords.ts), or one of
 * its numbers falls or rises to a line (ruleAmounts.ts).
 */
export type When =
  | { on: "done"; label?: string } | { on: "added"; label?: string } | { on: "moved"; column: Column; label?: string } | { on: "given"; to?: Actor; label?: string } | { on: DueDay; label?: string } | { on: Standing; column: Column; days: number; label?: string }
  | { on: "all"; label: string } | { on: "all"; milestone: Milestone } | ({ on: "time" } & Each) | { on: Ending } | { on: "joined" } | { on: "row"; table: Column; where?: Says }
  | { on: "kept" | "good" | "changes" | "decided" | "settled"; app?: App } | { on: "handed"; to?: Actor; app?: App } | RecordWhen | LineWhen;
/** Who gets a new task: nobody yet, whoever did what started the rule, or this person. */
export type For = "none" | "who" | Actor;
export type Step =
  | { do: "task"; title: string; to: For; /** The day it is due, counted from the day the rule runs. */ days?: number }
  | { do: "shelf" }
  | { do: "say"; text: string; to?: Actor }
  | { do: "give"; to: Actor }
  | { do: "move"; column: Column }
  | { do: "label"; label: string }
  /** For a task without one, counted from the day the rule runs. */
  | { do: "due"; days: number }
  /** Ask everybody how it went (lookBacks.ts). */
  | { do: "look" }
  /** Ask everybody one question with answers to pick (teamPolls.ts). It takes them for this many days. */
  | { do: "ask"; text: string; answers: string[]; days: number }
  | { do: "hand"; to: Actor }
  | { do: "note"; title: string }
  | { do: "event"; title: string; /** From 1, the next day. */ days: number; /** Minutes from midnight, on the clock of whoever set it off. */ at: number }
  /** Add a record to a made app, or change the one the rule is about, or the one its task was made from. */
  | RecordStep
  /** Change the record of another made app that this one names: a number up or down, once and as long as it is so, or a field (ruleAmounts.ts). */
  | OtherStep;
export type On = When["on"];
export type Do = Step["do"];
const TASK_ON: readonly On[] = ["done", "all", "moved", "added", "given", "soon", "late", "still", "free"];
/** Time that passes starts it, so it runs for whoever has the task. */
export const startsByDay = (on?: On): on is Day => on === "soon" || on === "late" || on === "still";
/** It is nobody's: a day comes, nobody takes a task, or the team reached a goal. So there is no "whoever did it" to give a task to. */
export const forNobody = (on?: On): boolean => on === "time" || on === "free" || on === "reached";
export const isEnding = (on?: On): on is Ending => on === "reached" || on === "closed";
export const isStanding = (on?: On): on is Standing => on === "still" || on === "free";
/** A task starts it, by the Portal's own word; anything else is an item in any app. */
export const startsWithTask = (on: On): boolean => TASK_ON.includes(on);
/** The team itself: its goals, its polls, who is in it, and what it writes in its tables. No item somebody did something about starts it, so no app can be named. */
export const aboutTeam = (on?: On): on is Ending | "joined" | "row" => isEnding(on) || on === "joined" || on === "row";
/** What a rule may do about what starts it: only a task has a column, and what was just handed over is not handed on. A set of tasks is no
 *  one item: what is done about it is new. A day is for work to come, and a look back for what is behind the team. Where a day starts it there is no item at all.
 *  A goal and a poll are the team's own, not items in an app: nothing is written on them, nor are they handed on. A poll that closes asks no new one. Somebody who joins gets first tasks, and a time to say hello. A row has no discussion and nobody has it, so what is done about it is new. A record is changed where the rule is about it, or about a task that was made from it. */
export const stepsFor = (on: On): readonly Do[] => (on === "time" ? ["task", "ask", "note", "event", "look", "record"] : on === "reached" ? ["look", "task", "ask", "note", "event", "record"] : on === "closed" || on === "joined" ? ["task", "note", "event", "record"] : on === "row" ? ["task", "note", "event"] : on === "all" ? ["look", "task", "say", "ask", "note", "event", "record"] : on === "record" ? ["task", "say", "hand", "shelf", "note", "event", "record", "set", "other"]
  : startsWithTask(on) ? (["task", "say", "give", "move", "label", "due", "shelf", "look", "note", "event", "record", "set"] as const).filter((d) => (d !== "due" || on === "added" || on === "moved" || on === "given") && (d !== "look" || on === "done"))
  : (["task", "say", "hand", "shelf", "note", "event", "record"] as const).filter((d) => !(on === "kept" && d === "shelf") && !(on === "handed" && d === "hand") && !(on === "settled" && d === "say")));
/** Its data is a person's own, also where the app is used in a team: nothing done there starts a rule. */
export const RULES_LEAVE: ReadonlySet<string> = new Set([MINI.vault, MINI.capital, MINI.spending, MINI.keepintouch, MINI.sysmon]);
/** How long the event is that a rule puts on the Schedule. */
export const EVENT_MINUTES = 30;
/** A question a rule asks takes answers this many days at most: longer, and several of a weekly one are open at one time. */
export const ASK_DAYS_MAX = 14;
/** The most days a rule waits before a task stands still. */
export const STILL_MAX = 14;
export interface RuleWords { when: When; does: Step[] }
export interface Rule extends RuleWords {
  id: string; on: boolean;
  /** Who added it, and who changed it or switched it last, by the Portal's word. */ by: Actor; changedBy: string;
  /** It says something this Mini does not know: it is shown, and does not run here. */ newer?: true;
  /** The first day it runs on, on the clock of whoever set it: elsewhere the day may not have begun when it was written. */ first?: string;
  pos: number; at: number; seq: number; value: unknown;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
export const ruleLine = oneLine;
const person = (v: unknown): Actor | null => (isObj(v) ? actor(v.id, v.name) : null);
const named = (v: unknown, or: string): Column | null => (isObj(v) && typeof v.id === "string" && v.id.length > 0 && v.id.length <= 128 ? { id: v.id, name: ruleLine(v.name, 80) || or } : null);
const column = (v: unknown): Column | null => named(v, "A column");

/** A label as the board keeps it. */
export const cleanLabel = (v: unknown): string => ruleLine(v, LABEL_MAX);
const sameLabel = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();
export const hasLabel = (labels: readonly string[] | undefined, label: string): boolean => !!labels?.some((l) => sameLabel(l, label));
const APP = /^[a-z0-9][a-z0-9.-]{2,99}$/i;
function parseWhen(v: unknown): When | null {
  if (isObj(v) && v.on === "all") {
    const label = cleanLabel(v.label), milestone = named(v.milestone, "A milestone");
    return v.app != null || (v.label != null && v.milestone != null) ? null : label ? { on: "all", label } : milestone && { on: "all", milestone };
  }
  if (isObj(v) && v.on === "record") return parseLine(v) ?? parseRecordWhen(v);
  if (isObj(v) && v.on === "time") { const each = parseEach(v); return each && v.label == null && v.app == null ? { on: "time", ...each } : null; }
  if (isObj(v) && v.on === "row") {
    const table = named(v.table, "A table"), col = named(v.where, "A column"), is = isObj(v.where) ? ruleLine(v.where.is, SAYS_MAX) : "";
    // A rule that said "only when it says this" and lost it would run for every row.
    return table && v.label == null && v.app == null && (v.where == null || (col && is)) ? { on: "row", table, ...(col ? { where: { ...col, is } } : {}) } : null;
  }
  if (isObj(v) && (v.on === "reached" || v.on === "closed" || v.on === "joined")) return v.label == null && v.app == null ? { on: v.on } : null;
  const w = parseOn(v);
  if (!w || !isObj(v) || (v.label == null && v.app == null)) return w;
  const label = cleanLabel(v.label), app = isObj(v.app) && typeof v.app.id === "string" && APP.test(v.app.id) && !RULES_LEAVE.has(v.app.id) ? { id: v.app.id, name: ruleLine(v.app.name, 60) || "one app" } : null;
  // A rule that said "only these" and lost it would run for all of them.
  if (v.app != null) return app && v.label == null && !startsWithTask(w.on) ? ({ ...w, app } as When) : null;
  return label && startsWithTask(w.on) ? ({ ...w, label } as When) : null;
}
function parseOn(v: unknown): When | null {
  if (!isObj(v)) return null;
  if (v.on === "done" || v.on === "added" || v.on === "soon" || v.on === "late" || v.on === "kept" || v.on === "good" || v.on === "changes" || v.on === "decided" || v.on === "settled") return { on: v.on };
  if (v.on === "moved") { const c = column(v.column); return c && { on: "moved", column: c }; }
  if (v.on === "still" || v.on === "free") { const c = column(v.column), days = whole(v.days, 1, STILL_MAX); return c && days !== null ? { on: v.on, column: c, days } : null; }
  if (v.on === "given" || v.on === "handed") { const to = person(v.to); return v.to != null && !to ? null : { on: v.on, ...(to ? { to } : {}) }; }
  return null;
}
const whole = (v: unknown, min: number, max: number): number | null => (typeof v === "number" && Number.isInteger(v) && v >= min && v <= max ? v : null);
function parseStep(v: unknown): Step | null {
  if (!isObj(v)) return null;
  if (v.do === "shelf" || v.do === "look") return { do: v.do };
  if (v.do === "due") { const days = whole(v.days, 0, DAYS_MAX); return days !== null ? { do: "due", days } : null; }
  if (v.do === "task") {
    const title = ruleLine(v.title, TITLE_MAX), to = v.to === "none" || v.to === "who" ? v.to : person(v.to);
    const days = whole(v.days, 0, DAYS_MAX);
    return title && to ? { do: "task", title, to, ...(days !== null ? { days } : {}) } : null;
  }
  if (v.do === "say") { const text = ruleLine(v.text, SAY_MAX), to = person(v.to); return text && (v.to == null || to) ? { do: "say", text, ...(to ? { to } : {}) } : null; }
  if (v.do === "give" || v.do === "hand") { const to = person(v.to); return to && { do: v.do, to }; }
  if (v.do === "note") { const title = ruleLine(v.title, TITLE_MAX); return title ? { do: "note", title } : null; }
  if (v.do === "event") { const title = ruleLine(v.title, TITLE_MAX), days = whole(v.days, 1, DAYS_MAX), at = whole(v.at, 0, 24 * 60 - 1); return title && days !== null && at !== null ? { do: "event", title, days, at } : null; }
  if (v.do === "ask") {
    const ready = readyQuestion(ruleLine(v.text, QUESTION_MAX), Array.isArray(v.answers) ? v.answers.filter((a) => typeof a === "string") : [], false), days = whole(v.days, 1, ASK_DAYS_MAX);
    return "question" in ready && days !== null ? { do: "ask", text: ready.question.text, answers: ready.question.answers, days } : null;
  }
  if (v.do === "label") { const label = cleanLabel(v.label); return label ? { do: "label", label } : null; }
  if (v.do === "move") { const c = column(v.column); return c && { do: "move", column: c }; }
  if (v.do === "record" || v.do === "set") return parseRecordStep(v);
  if (v.do === "other") return parseOther(v);
  return null;
}
export const isRecordStep = (s: Step): s is RecordStep => s.do === "record" || s.do === "set";
/** A rule about a record changes that one, and gives it something else than it waited for. A day has no name for what it adds. */
const recordFits = (w: When, s: RecordStep): boolean => (w.on === "record" || !takesFrom(s)) && !(forNobody(w.on) && namesWhoever(s)) && !(w.on === "time" && s.do === "record" && !s.title)
  && !(w.on === "record" && s.do === "set" && (!sameTable(w, s) || (w.is === "becomes" && w.field === s.field)));
/** The words of a rule as they may be kept, or null when something is missing. */
export function cleanRule(v: { when?: unknown; does?: unknown }): RuleWords | null {
  const when = parseWhen(v.when), all = Array.isArray(v.does) ? v.does : [], does = all.map(parseStep);
  return when && does.length > 0 && does.length <= STEPS_MAX && does.every((s) => s !== null && stepsFor(when.on).includes(s.do) && !(forNobody(when.on) && s.do === "task" && s.to === "who") && (!isRecordStep(s) || recordFits(when, s)) && (s.do !== "other" || (when.on === "record" && otherFits(when, s)))) ? { when, does: does as Step[] } : null;
}

export const ruleId = (id: string): string => `${RULE}${id}`;
/** `v: 2` when it says "only with this label" or "only in this app": a Mini from before would leave that out and run it for all, so to it the rule is a newer one. */
export const ruleValue = (r: RuleWords & { on: boolean; by: Actor; pos: number }, today?: string): Record<string, unknown> => ({ v: whenLabel(r.when) || whenApp(r.when) ? 2 : 1, when: r.when, does: r.does, on: r.on, by: r.by, pos: r.pos, ...(today ? firstFrom(r.when, today) : {}) });
/** With a rule for a day that comes: the first one after `today`, the day it is set or switched on. */
export const firstFrom = (when: When, today: string): { first?: string } => (when.on === "time" ? { first: dayAfter(when, today) } : {});
export function parseRule(e: CoreEntry): Rule | null {
  const id = e.id.startsWith(RULE) ? e.id.slice(RULE.length) : "", v = e.value;
  if (!ID.test(id) || !isObj(v) || typeof v.v !== "number") return null;
  const by = person(v.by) ?? { id: "", name: "A teammate" }, words = v.v === 1 || (v.v === 2 && isObj(v.when) && (v.when.label || v.when.app)) ? cleanRule(v) : null;
  const rest = { id, on: v.on === true, by, changedBy: e.by, pos: typeof v.pos === "number" && Number.isFinite(v.pos) ? v.pos : 0, at: e.at, seq: e.seq, value: v, ...(typeof v.first === "string" && /^[12]\d{3}-\d{2}-\d{2}$/.test(v.first) ? { first: v.first } : {}) };
  // A rule with a part left out would do something else than the team said.
  return words ? { ...words, ...rest } : { when: parseWhen(v.when) ?? { on: "added" }, does: [], newer: true, ...rest };
}
export const rulesOf = (entries: readonly CoreEntry[]): Rule[] => entries.flatMap((e) => parseRule(e) ?? []).sort((a, b) => a.pos - b.pos || a.id.localeCompare(b.id));

/** "Do not run rules for what I do": one entry for each person, and only their own word counts. */
export const offId = (person: string): string => `${OFF}${person}`;
export const offFor = (entries: readonly CoreEntry[], person: string): CoreEntry | undefined => entries.find((e) => e.id === offId(person) && e.by === person && isObj(e.value) && e.value.off === true);

// ---------------------------------------------------------------- in words

/** "a day", "3 days", "a week" */
export const forDays = (n: number): string => (n === 1 ? "a day" : n === 7 ? "a week" : n === 14 ? "2 weeks" : `${n} days`);
/** "a task is finished", "a task labelled Design is finished" */
export function whenWords(w: When): string {
  const label = whenLabel(w), task = label ? `a task labelled ${label}` : "a task", app = whenApp(w), it = app ? `something in ${app.name}` : "something";
  switch (w.on) {
    case "done": return `${task} is finished`;
    case "all": return `all tasks ${label ? `labelled ${label}` : `in the milestone ${whenMilestone(w)?.name ?? ""}`} are finished`;
    case "added": return `${task} is added`;
    case "moved": return `${task} is moved to ${w.column.name}`;
    case "given": return `${task} is given to ${w.to?.name ?? "somebody"}`;
    case "soon": return `${task} is due soon`;
    case "late": return `${task} is late`;
    case "still": return `nothing happens to ${task} in ${w.column.name} for ${forDays(w.days)}`;
    case "free": return `nobody takes ${task} in ${w.column.name} for ${forDays(w.days)}`;
    case "kept": return `${it} is put on the team shelf`;
    case "handed": return `${it} is handed to ${w.to?.name ?? "somebody"}`;
    case "good": return `somebody says that ${it} looks good`;
    case "changes": return `somebody asks for changes${app ? ` to ${it}` : ""}`;
    case "decided": return app ? `a decision is made about ${it}` : "something is decided in a discussion";
    case "time": return `a day comes, ${eachWords(w)}`;
    case "reached": return "a goal is reached";
    case "closed": return "a poll closes";
    case "joined": return "somebody joins";
    case "record": return isLine(w) ? lineWords(w) : recordWhenWords(w);
    case "row": return w.where ? `a row in ${w.table.name} says “${w.where.is}” under ${w.where.name}` : `a row is added to ${w.table.name}`;
    case "settled": return `a discussion${app ? ` about ${it}` : ""} is resolved`;
  }
}
/** "10:00", or "10:00 AM" where people write it so. */
export const clock = (minutes: number): string => new Date(2000, 0, 1, Math.floor(minutes / 60), minutes % 60).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
/** Whoever set the rule off. Nobody does anything to a task when a day passes: then it is whoever has it. A poll is whoever's who asked. When somebody joins it is they. A row was written by somebody. */
export const whoWords = (on?: On): string => (startsByDay(on) ? "whoever has it" : on === "closed" ? "whoever asked" : on === "joined" ? "whoever joined" : on === "row" ? "whoever wrote it" : "whoever did it");
/** "add a task “Check it” for Priya, due the next day" */
export function stepWords(s: Step, on?: On): string {
  switch (s.do) {
    case "task": return `add a task “${s.title}”${s.to === "none" ? "" : ` for ${s.to === "who" ? whoWords(on) : s.to.name}`}${s.days === undefined ? "" : `, due ${inDays(s.days)}`}`;
    case "shelf": return "put it on the team shelf";
    case "say": return `write “${s.text}” on ${on === "all" ? "the last one" : "it"}${s.to ? ` and tell ${s.to.name}` : ""}`;
    case "give": return `give it to ${s.to.name}`;
    case "move": return `move it to ${s.column.name}`;
    case "label": return `add the label ${s.label}`;
    case "due": return `make it due ${inDays(s.days)} if it has no day yet`;
    case "look": return `start a look back${on === "all" || on === "time" ? "" : " on it"}`;
    case "ask": return `ask everybody “${s.text}” and take answers for ${forDays(s.days)}`;
    case "hand": return `hand it to ${s.to.name}`;
    case "note": return `start a note “${s.title}”`;
    case "event": return `put “${s.title}” on the Schedule ${inDays(s.days)} at ${clock(s.at)}`;
    case "other": return otherWords(s, whoWords(on));
    case "record": case "set": return recordStepWords(s, on === "record", whoWords(on));
  }
}
const listed = (all: readonly string[]): string => (all.length < 2 ? all.join("") : `${all.slice(0, -1).join(", ")}${all.length > 2 || all.some((a) => a.includes(",")) ? "," : ""} and ${all.at(-1)}`);
/** "When a task is finished, add a task “Check it” for Priya and put it on the team shelf", "Every Monday, start a note “Plan”" */
export const ruleWords = (r: RuleWords): string => `${r.when.on === "time" ? eachWords(r.when).replace(/^./, (c) => c.toUpperCase()) : `When ${whenWords(r.when)}`}, ${listed(r.does.map((s) => stepWords(s, r.when.on)))}`;
/** The comment a rule writes. It goes out in the name of whoever set the rule off, to the board and to inboxes, so it starts with whose words
 *  they are: a teammate's rule never sounds like that person, nor gives their answer ("Looks good.", "I have this.") for them. */
export const saidBody = (s: { text: string; to?: Actor }): string => `${s.to ? `@{user:${s.to.id}} ` : ""}Team rule: ${s.text}`;
/** The name of a task a rule adds: the team's words, and what it is about. A long name is cut at its end, never the words. */
export function madeTitle(words: string, about: string, max: number): string {
  const all = [...`${words}: ${about}`];
  return all.length <= max ? all.join("") : `${all.slice(0, max - 1).join("").trimEnd()}…`;
}

/** Whom a step names. */
export const stepPeople = (s: Step): Actor[] => (isRecordStep(s) ? recordPeople(s) : s.do === "other" ? otherPeople(s) : [s.do === "give" || s.do === "say" || s.do === "hand" ? s.to : s.do === "task" && typeof s.to === "object" ? s.to : undefined].filter((p) => p !== undefined));
/** The step with each of them as they are called now. */
export const withPeople = (s: Step, who: (a: Actor) => Actor): Step => { const [p] = stepPeople(s); return !p ? s : isRecordStep(s) ? withRecordPeople(s, who) : s.do === "other" ? withOtherPeople(s, who) : ({ ...s, to: who(p) } as Step); };
/** What a rule names in apps made in Builder. */
export const recordParts = (r: RuleWords): (RecordWhen | LineWhen | RecordStep)[] => [...(r.when.on === "record" ? [r.when] : []), ...r.does.filter(isRecordStep)];
export const whenPerson = (w: When): Actor | undefined => (w.on === "given" || w.on === "handed" ? w.to : undefined);
/** The label a task has to have, if the rule asks for one. */
export const whenLabel = (w: When): string | undefined => ("label" in w ? w.label : undefined);
/** The milestone whose tasks have to be finished, if the rule asks for one. */
export const whenMilestone = (w: When): Milestone | undefined => ("milestone" in w ? w.milestone : undefined);
/** The column a task has to come to, or stand in. */
export const whenColumn = (w: When): Column | undefined => (w.on === "moved" || w.on === "still" || w.on === "free" ? w.column : undefined);
/** The table whose rows it is for. */
export const whenTable = (w: When): Column | undefined => (w.on === "row" ? w.table : undefined);
/** The app an item has to be in, if the rule asks for one. */
export const whenApp = (w: When): App | undefined => ("app" in w ? w.app : undefined);
/** What this board asks of every new task that a rule cannot say, in words. Null when there is nothing, or the rule adds none. */
export const askedOfNew = (needs: readonly string[] | undefined): string | null => (needs?.length ? `Every new task here needs ${new Intl.ListFormat("en").format(needs)}, which a rule cannot fill in.` : null);
/** What a rule names that is no longer here: its column, its milestone, its table, or somebody who has left. Null when it can do all it says. */
export function missingIn(r: RuleWords, place: { columns: readonly Column[]; people: readonly Actor[]; milestones?: readonly Milestone[]; tables?: readonly Table[]; /** The tables of made apps. Not there: they could not be read. */ made?: readonly TableHere[]; needs?: readonly string[] }): string | null {
  const cols = new Set(place.columns.map((c) => c.id)), who = new Set(place.people.map((p) => p.id));
  const named = [whenColumn(r.when), ...r.does.map((s) => (s.do === "move" ? s.column : undefined))].filter((c) => c !== undefined);
  const people = [whenPerson(r.when), ...r.does.flatMap(stepPeople)].filter((p) => p !== undefined);
  const c = named.find((x) => !cols.has(x.id)), p = people.find((x) => !who.has(x.id));
  const m = whenMilestone(r.when);
  if (m && place.milestones && !place.milestones.some((x) => x.id === m.id)) return `The milestone ${m.name} is no longer here.`;
  if (r.when.on === "row" && place.tables) {
    const { table, where } = r.when, here = place.tables.find((t) => t.id === table.id);
    if (!here) return `The table ${table.name} is no longer shared here.`;
    if (where && !here.columns.some((x) => x.id === where.id)) return `The column ${where.name} is no longer in ${here.name}.`;
  }
  const { made } = place, lost = made && (recordParts(r).map((x) => missingRecord(x, made, r.when.on === "record" ? r.when : null)).find((x) => x) || r.does.map((s) => (s.do === "other" && r.when.on === "record" ? missingOther(s, r.when, made) : null)).find((x) => x));
  if (lost) return lost;
  return c ? `${c.name} is no longer on the board.` : p ? `${p.name} is no longer here.` : r.does.some((s) => s.do === "task") ? askedOfNew(place.needs) : null;
}
/** The app of a rule that this person does not have, or that does not share its records any more: the rule waits for somebody who has it. */
export const waitsFor = (r: RuleWords, made: readonly TableHere[] | undefined): string | null => (made ? ([...recordParts(r), ...r.does.filter((s) => s.do === "other")].find((x) => !tableHere(x, made))?.app.name ?? null) : null);
/** The rule with the names its columns, people, milestone, table and app have now, for a list that says them. */
export function withNames<T extends RuleWords>(r: T, place: { columns: readonly Column[]; people: readonly Actor[]; apps?: readonly App[]; milestones?: readonly Milestone[]; tables?: readonly Table[]; made?: readonly TableHere[] }): T {
  const col = (c: Column): Column => place.columns.find((x) => x.id === c.id) ?? c, who = (a: Actor): Actor => place.people.find((x) => x.id === a.id) ?? a;
  const app = whenApp(r.when), m = whenMilestone(r.when);
  const made = place.made ?? [];
  const w: When = r.when.on === "record" ? withTable(r.when, made) : m ? { on: "all", milestone: place.milestones?.find((x) => x.id === m.id) ?? m } : app ? ({ ...r.when, app: place.apps?.find((x) => x.id === app.id) ?? app } as When) : r.when;
  return {
    ...r,
    when: w.on === "row" ? inTable(w, place.tables) : w.on === "moved" || w.on === "still" || w.on === "free" ? { ...w, column: col(w.column) } : (w.on === "given" || w.on === "handed") && w.to ? { ...w, to: who(w.to) } : w,
    does: r.does.map((s): Step => (s.do === "move" ? { do: "move", column: col(s.column) } : withPeople(isRecordStep(s) ? withTable(s, made) : s.do === "other" && r.when.on === "record" ? withOther(s, r.when, made) : s, who))),
  };
}

function inTable(w: Extract<When, { on: "row" }>, tables: readonly Table[] | undefined): When {
  const t = tables?.find((x) => x.id === w.table.id), col = t?.columns.find((c) => c.id === w.where?.id);
  return t ? { ...w, table: { id: t.id, name: t.name }, ...(w.where && col ? { where: { ...w.where, name: col.name } } : {}) } : w;
}

// ---------------------------------------------------------------- does it fit

/** What this person just did to a task, from the Portal's events of a few seconds, and the task as it is after them. */
export interface TaskDid {
  added: boolean; moved: boolean; given: boolean;
  now: { column: string; done: boolean; /** The person who has it. */ assignee: string | null; /** The bot that has it, by its address. */ bot?: string | null; /** Who has it in words alone, from before bots had an address. */ words?: string | null; labels?: readonly string[]; milestone?: string | null; /** The day it is due. */ due?: string | null; /** A rule added it. */ made?: boolean };
}
/** A rule for one label leaves every task without it. */
export const labelFits = (w: When, labels: readonly string[] | undefined): boolean => { const l = whenLabel(w); return !l || hasLabel(labels, l); };
/** A task that was moved on again before the rule looked is where it is now, so the rule for the column in between leaves it. */
export function fits(w: When, d: TaskDid): boolean {
  if (!labelFits(w, d.now.labels)) return false;
  switch (w.on) {
    case "added": return d.added;
    case "done": return d.moved && d.now.done;
    // Whether it was the last one is for the board to say (`wholeSet`).
    case "all": return d.moved && d.now.done && (whenMilestone(w)?.id ?? d.now.milestone) === d.now.milestone;
    case "moved": return d.moved && d.now.column === w.column.id;
    case "given": return d.given && d.now.assignee !== null && (!w.to || w.to.id === d.now.assignee);
    default: return false;
  }
}
/** The tasks of the set a rule is for, when all of them are finished; null while one is open. The board as the Portal answers it. */
export function wholeSet(w: When, raw: unknown): string[] | null {
  const r = isObj(raw) ? raw : {}, b = isObj(r.board) ? r.board : {}, flow = isObj(b.reviewWorkflow) ? b.reviewWorkflow : {}, last = Array.isArray(b.columns) ? b.columns.at(-1) : null;
  const end = typeof flow.doneColumn === "string" ? flow.doneColumn : isObj(last) ? last.id : null, label = whenLabel(w), of = whenMilestone(w)?.id;
  const set = (Array.isArray(r.tasks) ? r.tasks : []).filter(isObj).filter((t) => (of ? t.milestoneId === of : !!label && Array.isArray(t.labels) && hasLabel(t.labels.filter((l): l is string => typeof l === "string"), label)));
  return end && set.length && set.every((t) => t.column === end) ? set.flatMap((t) => text(t.id) ?? []).sort() : null;
}
/** What this person just did about an item a team has, a note or a page or a task, as Mini saw it done here. */
export type Moment =
  | { m: "kept" | "good" | "changes" | "settled" } | { m: "handed"; to: Actor } | { m: "decided"; /** The line that was written down. */ text: string };
export const fitsMoment = (w: When, d: Moment, app: string): boolean => w.on === d.m && (whenApp(w)?.id ?? app) === app && (w.on !== "handed" || !w.to || (d.m === "handed" && w.to.id === d.to.id));
/** What the list of tasks says is enough to know that this rule has nothing to do with this one: it has not the label, or all the rule gives is there. */
export const notForIt = (r: RuleWords, labels: readonly string[] | undefined): boolean => !!labels && (!labelFits(r.when, labels) || r.does.every((s) => s.do === "label" && hasLabel(labels, s.label)));
/**
 * A step that would change nothing is not done, and not told: the task is there already, or has this person already. Nor does a task that a
 * rule added get another one from a rule: "Check it" finished would be checked, and that again, with no end.
 */
export const needless = (s: Step, now: TaskDid["now"] | null): boolean => (!now ? false : s.do === "give" || s.do === "hand" ? s.to.id === now.assignee : s.do === "move" ? s.column.id === now.column : s.do === "label" ? hasLabel(now.labels, s.label) : s.do === "due" ? !!now.due : s.do === "task" && !!now.made);

// ---------------------------------------------------------------- what a rule did

/** The same rule has the same id whoever adds it, so two people who add it at once have it once. */
export const sameId = (r: RuleWords): string => shortHash(JSON.stringify([r.when, r.does]));

/** What to undo of a step: the task it added, the item it put on the shelf, or how the task was. */
export type Back =
  | { kind: "task"; id: string; /** As it was made: changed since, it stays. */ at: number }
  | { kind: "shelf" }
  /** Still as it was written, it goes, and with it what links it to the task. */
  | { kind: "note" | "event"; id: string; seq: number; link?: { id: string; seq: number } }
  | { kind: "give"; /** A person, or the address of a bot. */ was: string | null; to: string }
  | { kind: "move"; was: string; to: string }
  | { kind: "label"; label: string }
  | { kind: "due"; /** The day it was given. */ to: string }
  /** Until somebody has written in it. */
  | { kind: "look"; id: string }
  /** Until somebody has answered. */
  | { kind: "ask"; id: string }
  /** A record it added to a made app: nobody has changed it or said anything about it since. */
  | { kind: "record"; app: string; key: string; seq: number }
  /** A field of a record, while it is still what the rule gave it. */
  | { kind: "set"; app: string; key: string; field: string; was: RecordFields[string]; to: RecordFields[string] }
  /** What a number of another app's record went up or down by, as the book of it says (`move`, ruleAmounts.ts). It goes back by as much, whoever has changed it since. */
  | { kind: "count"; app: string; table: string; move: string };
export interface StepDone { /** What was done, or why it was not: "Added “Check it: Launch page” for Priya". */ words: string; ok: boolean; back?: Back }
export interface RunItem { app: string; key: string; title: string }
export interface Run {
  id: string; rule: string; /** What the rule said then. A rule that was changed or taken out keeps its history. */ words: string;
  item: RunItem; steps: StepDone[]; /** "doing": claimed; its Mini may have been closed in the middle. */ state: "doing" | "done" | "undone";
  /** It ran because the task was late, due soon or standing still, and `who` had it; or because nobody took it, a day came, a goal was reached, a poll closed, somebody joined or a row was written, in `who`'s Mini. They need not have done anything to set it off. */ day?: Day | "free" | "time" | "joined" | "row" | Ending;
  /** While it is "doing": which of the rule's steps comes next. */ next?: number;
  /** Since when nothing had happened to the task. */ since?: number;
  /** It was so before the rule was set, and whoever saved the rule had it do this once for what was there. */ asked?: true;
  /** All tasks of a set were finished. */ set?: true;
  who: Actor; at: number; seq: number;
}
/** The same thing done once has the same run in every Mini that hears of it, so only the first to write it goes on. */
export const runId = (rule: string, what: string): string => `${RUN}${shortHash(`${rule}\u0000${what}`)}`;
export const runValue = (r: Omit<Run, "id" | "seq">): Record<string, unknown> => ({ v: 1, rule: r.rule, words: r.words, item: r.item, steps: r.steps, state: r.state, who: r.who, at: r.at, ...(r.day ? { [r.day]: true } : {}), ...(r.since ? { since: r.since } : {}), ...(r.asked ? { asked: true } : {}), ...(r.set ? { set: true } : {}), ...(r.state === "doing" && r.next ? { next: r.next } : {}) });

const text = (v: unknown, max = 128): string | null => (typeof v === "string" && v.length > 0 && v.length <= max ? v : null);
function parseBack(v: unknown): Back | undefined {
  if (!isObj(v)) return undefined;
  if (v.kind === "shelf") return { kind: "shelf" };
  if (v.kind === "task") { const id = text(v.id); return id && typeof v.at === "number" ? { kind: "task", id, at: v.at } : undefined; }
  if (v.kind === "give") { const to = text(v.to); return to ? { kind: "give", was: text(v.was), to } : undefined; }
  if (v.kind === "note" || v.kind === "event") {
    const id = text(v.id), l = isObj(v.link) ? v.link : {}, link = text(l.id);
    return id && typeof v.seq === "number" ? { kind: v.kind, id, seq: v.seq, ...(link && typeof l.seq === "number" ? { link: { id: link, seq: l.seq } } : {}) } : undefined;
  }
  if (v.kind === "due") { const to = text(v.to); return to ? { kind: "due", to } : undefined; }
  if (v.kind === "record" || v.kind === "set") {
    const app = text(v.app), key = parseSharedKey(v.key), field = text(v.field, 40), one = (x: unknown): RecordFields[string] | undefined => (x === null || typeof x === "boolean" || typeof x === "number" || (typeof x === "string" && x.length <= 500) ? x : undefined);
    if (!app || !key) return undefined;
    if (v.kind === "record") return typeof v.seq === "number" ? { kind: "record", app, key, seq: v.seq } : undefined;
    const was = one(v.was), to = one(v.to);
    return field && was !== undefined && to !== undefined ? { kind: "set", app, key, field, was, to } : undefined;
  }
  if (v.kind === "count") { const app = text(v.app), table = text(v.table, 40), move = text(v.move); return app && table && move ? { kind: "count", app, table, move } : undefined; }
  if (v.kind === "look" || v.kind === "ask") { const id = text(v.id, 200); return id ? { kind: v.kind, id } : undefined; }
  if (v.kind === "label") { const label = cleanLabel(v.label); return label ? { kind: "label", label } : undefined; }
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
  const state = v.state === "undone" ? "undone" : v.state === "done" ? "done" : "doing";
  // Taking it back writes it again: it ran when it ran.
  return { id: e.id, rule: v.rule, words, item: { app, key, title }, steps, state, ...(v.late === true ? { day: "late" as const } : v.soon === true ? { day: "soon" as const } : v.time === true ? { day: "time" as const } : v.joined === true ? { day: "joined" as const } : v.row === true ? { day: "row" as const } : v.reached === true || v.closed === true ? { day: v.reached === true ? "reached" as const : "closed" as const } : v.still === true || v.free === true ? { day: v.still === true ? "still" as const : "free" as const, ...(typeof v.since === "number" && v.since > 0 ? { since: v.since } : {}) } : {}), ...(v.asked === true ? { asked: true as const } : {}), ...(v.set === true ? { set: true as const } : {}), ...(state === "doing" && typeof v.next === "number" && v.next > 0 && v.next < STEPS_MAX ? { next: v.next } : {}), who, at: state === "undone" && typeof v.at === "number" && v.at <= e.at && v.at > e.at - RUNS_MS ? v.at : e.at, seq: e.seq };
}
/** Newest first. */
export const runsOf = (entries: readonly CoreEntry[]): Run[] => entries.flatMap((e) => parseRun(e) ?? []).sort((a, b) => b.at - a.at || b.seq - a.seq);
/** A run that was begun and got no further for this long: Mini was closed, or its computer went to sleep. Whoever hears of the same thing again goes on with it. */
export const LEFT_MS = 5 * 60_000;
export const leftHalf = (r: Run, now: number): boolean => r.state === "doing" && now - r.at > LEFT_MS;
/** What was seen to, or is being seen to, by the names of the runs. */
export const seenTo = (entries: readonly CoreEntry[], now: number): Set<string> => new Set(runsOf(entries).filter((r) => !leftHalf(r, now)).map((r) => r.id));
/** What to take out with the next write, so that the room stays small. What is no run goes too. */
export function oldRuns(entries: readonly CoreEntry[], now: number): CoreEntry[] {
  // What was done about a late task stays until the task is too late for rules, or it would be done again; about one that is due soon, until
  // it is not; about one that stood still, for as long as that can be; about a day that came, until the next one; and about a goal or a poll, for as long as rules see to one that is over; about somebody who joined, for as long as a Mini can tell that they are new; and about a row, for as long as rules see to one. So does what was done in the last day, where a lot happens: a Mini that was away still sees to a day (teamRulesRun.ts).
  // And a set of tasks is finished once, also when one of them is opened and finished again days later.
  const all = runsOf(entries), sets = new Set(all.filter((r) => r.set).slice(0, SETS_MAX)), rows = new Set(all.filter((r) => r.day === "row").slice(0, ROWS_MAX));
  const known = new Set(all.filter((r, i) => (sets.has(r) && now - r.at < RUNS_MS) || (r.day && (r.day !== "row" || rows.has(r)) && now - r.at < (r.day === "soon" ? 3 : r.day === "joined" ? JOINED_DAYS + 1 : LATE_DAYS + 1 + (r.day === "still" || r.day === "free" ? STILL_MAX : 0)) * 864e5) || (i < RUNS_MAX - 10 && now - r.at < RUNS_MS) || (i < RUNS_DAY_MAX && now - r.at < 25 * 3600_000)).map((r) => r.id));
  return entries.filter((e) => !known.has(e.id)).sort((a, b) => a.at - b.at).slice(0, 40);
}

// ---------------------------------------------------------------- due soon, and late

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const dayFrom = (due: string, days: number): number => { const [y = 0, m = 1, d = 1] = due.split("-").map(Number); return new Date(y, m - 1, d + days).getTime(); };
/** When a task due on this day became late, on this person's clock, as the day after it began; or due soon, as the day before it did. */
export const daySince = (day: DueDay, due: string): number => dayFrom(due, day === "late" ? 1 : -1);
export interface TaskAt { /** Those it had when it was listed, where the list says. */ labels?: string[]; id: string; workspace: string; project: string | null }
export interface LateTask extends TaskAt { due: string }
/** One the Portal listed, when it is open and says where it is. */
function openAt(t: Record<string, unknown>): TaskAt | null {
  const scope = isObj(t.scope) ? t.scope : {}, ws = isObj(scope.workspace) ? text(scope.workspace.id) : null, project = isObj(scope.project) ? text(scope.project.id) : null, id = text(t.id);
  return t.done !== true && id && ws ? { id, workspace: ws, project, ...(Array.isArray(t.labels) ? { labels: t.labels.filter((l): l is string => typeof l === "string") } : {}) } : null;
}
const tasksIn = (raw: unknown): Record<string, unknown>[] => (isObj(raw) && Array.isArray(raw.tasks) ? raw.tasks.filter(isObj) : []);
/** Those of a person's tasks, as the Portal lists them (`GET /orgs/{org}/tasks`), that are late, or due soon, and that rules may still see to.
 *  Due soon is the day before and the day itself, for whoever opens Mini only then. The latest to become so first. */
export function dayTasks(day: DueDay, raw: unknown, now: number): LateTask[] {
  return tasksIn(raw).flatMap((t): LateTask[] => {
    const at = openAt(t);
    if (!at || typeof t.due !== "string" || !DAY.test(t.due)) return [];
    const since = daySince(day, t.due);
    return since <= now && now < (day === "late" ? since + LATE_DAYS * 864e5 : daySince("late", t.due)) ? [{ ...at, due: t.due }] : [];
  }).sort((a, b) => b.due.localeCompare(a.due) || a.id.localeCompare(b.id));
}

// ---------------------------------------------------------------- standing still

export interface StillTask extends TaskAt { column: string; /** When it was changed last. A comment is no change. */ at: number; comments: number }
/** Those of a person's tasks nobody changed for a day at least. The one that was changed last comes first. */
export const stillTasks = (raw: unknown, now: number): StillTask[] => tasksIn(raw).flatMap((t): StillTask[] => {
  const at = openAt(t), column = text(t.column);
  return at && column && typeof t.updatedAt === "number" && t.updatedAt > 0 && stillFrom(t.updatedAt, 1) <= now ? [{ ...at, column, at: t.updatedAt, comments: typeof t.commentCount === "number" ? t.commentCount : 0 }] : [];
}).sort((a, b) => b.at - a.at || a.id.localeCompare(b.id));
/** Those of a place nobody has, not a bot either, nor somebody it only names. The board as the Portal answers it. */
export const freeTasks = (raw: unknown, at: Omit<TaskAt, "id" | "labels">, now: number): StillTask[] =>
  stillTasks({ tasks: tasksIn(raw).filter((t) => !t.assignee && !t.assigneeLabel).map((t) => ({ ...t, commentCount: 0, scope: { workspace: { id: at.workspace }, project: at.project ? { id: at.project } : null } })) }, now);
/** When something nobody touched since `last` has stood still for so many days: the same hour, on this person's clock. */
export const stillFrom = (last: number, days: number): number => { const d = new Date(last); d.setDate(d.getDate() + days); return d.getTime(); };
/** Rules see to it for a week after that. What stood still for longer was left that way. */
export const stillNow = (last: number, days: number, now: number): boolean => { const from = stillFrom(last, days); return from <= now && now < from + LATE_DAYS * 864e5; };
/** What a rule did to a task that stood still is nothing that happened to it: a label from one rule does not start the days of another again, nor
 *  its own. Somebody new to it, or another column, does. `changed`: the last change the board knows of. A minute is more than a rule takes. */
export function lastTouched(changed: number, runs: readonly Run[], task: string): number {
  let at = changed;
  for (const r of runs) if ((r.day === "still" || r.day === "free") && r.since && r.state === "done" && r.item.key === task && !r.steps.some((s) => s.back?.kind === "move" || s.back?.kind === "give") && at > r.at - 60_000 && at <= r.at) at = r.since;
  return at;
}
export const undoable = (r: Run): boolean => r.state === "done" && r.steps.some((s) => s.ok && s.back);
