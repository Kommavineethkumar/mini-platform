// "Next steps from a meeting" (`schedule.meeting.steps.v1`): the Agent reads what was written down and suggests tasks for the Board, time in
// Schedule and people for People. This checks what it suggests and answers with the way to open them as a list. Nothing is added by
// that: MeetingStepsDialog.tsx shows the list, the person ticks what is right and presses Add.
//
// Who a step is for goes by the ids of the brief (meetingBrief.ts). A name is taken only when one person on the event has it; else the
// list asks. A step says which words of the notes it comes from, and those are looked for: one that is not there is marked.
//
// Pure. What comes back in view params is another app's word and is read as strictly as the Agent's.
import { clean } from "./reminders";
import { dayFromKey, dayKey, type Person } from "./model";
import { foldName, type BoardPerson, whoIs } from "./meetingBrief";
import { minuteOfInput } from "./form";

const refuse = (message: string): Error => Object.assign(new Error(message), { code: "invalid_input" });

export const STEPS_MAX = 12, STEP_WORDS = 200;
const FROM_MAX = 200, NAME_MAX = 64, TITLE_MAX = 120, DEFAULT_MINUTES = 30;

export type StepKind = "task" | "event" | "person";
export interface MeetingStep {
  kind: StepKind;
  text: string;
  /** For a task: "me", or the id of somebody on the event. Left out when it is not known who. */
  who?: string;
  /** The name it was said with, for the list to ask about. */
  name?: string;
  due?: string;
  date?: string; time?: string; minutes?: number;
  /** The words of the notes it comes from. */
  from?: string;
  /** Those words are not in the notes. */
  unsure?: true;
}
/** What opens the list: small view params under one key. */
export interface MeetingSteps {
  v: 1;
  /** The event as its notes know it, and what to call it. */
  event: string; title: string; when: string;
  /** Only the person sees the event, so a task others read never names it. */
  onlyMe?: true;
  workspace: string; project?: string;
  steps: MeetingStep[];
}

const rec = (x: unknown): Record<string, unknown> | null => (typeof x === "object" && x !== null && !Array.isArray(x) ? (x as Record<string, unknown>) : null);
const line = (x: unknown, most: number): string => (typeof x === "string" ? clean(x, most) : "");
const isKind = (x: unknown): x is StepKind => x === "task" || x === "event" || x === "person";
/** The words alone, whatever marks stand around them; two texts without a letter are never the same. */
const bare = (s: string): string => foldName(s.replace(/[^\p{L}\p{N}]+/gu, " "));

/** One step as it may be shown, or why not. */
function stepOf(raw: unknown): MeetingStep | string {
  const r = rec(raw), text = line(r?.text, STEP_WORDS + 1);
  if (!r || !isKind(r.kind)) return "Every step needs a kind: task, event or person.";
  if (!text) return "Every step needs its words in text.";
  if (text.length > STEP_WORDS) return `Keep a step under ${STEP_WORDS} characters: “${text.slice(0, 40)}…”.`;
  const from = line(r.from, FROM_MAX), base = { kind: r.kind, text, ...(from ? { from } : {}), ...(r.unsure === true ? { unsure: true as const } : {}) };
  if (r.kind === "person") return base;
  if (r.kind === "event") {
    if (typeof r.date !== "string" || dayFromKey(r.date) === null) return `Give “${text}” a date as YYYY-MM-DD.`;
    if (typeof r.time !== "string" || !/^\d{2}:\d{2}$/.test(r.time) || minuteOfInput(r.time) === null) return `Give “${text}” a time as HH:mm.`;
    const minutes = r.minutes === undefined ? DEFAULT_MINUTES : r.minutes;
    if (typeof minutes !== "number" || !Number.isInteger(minutes) || minutes < 5 || minutes > 1440) return `“${text}” lasts between 5 minutes and a day.`;
    return { ...base, date: r.date, time: r.time, minutes };
  }
  if (r.due !== undefined && (typeof r.due !== "string" || dayFromKey(r.due) === null)) return `Give the day “${text}” is due as YYYY-MM-DD, or leave it out.`;
  const who = line(r.who, 200), name = line(r.name, NAME_MAX);
  return { ...base, ...(who ? { who } : {}), ...(name ? { name } : {}), ...(typeof r.due === "string" ? { due: r.due } : {}) };
}

export interface StepsAnswer {
  title: string; when: string; count: number;
  steps: { text: string; for: string }[];
  /** What was left out, or is for the person to settle, in sentences. */
  problems: string[];
  open: { app: string; view: string; params: { meetingSteps: MeetingSteps } };
  text: string;
  private?: true;
}

const FOR: Record<Exclude<StepKind, "task">, string> = { event: "Schedule, only you see it", person: "People" };
export const NOTHING_ADDED = "Nothing is added yet. The person sees these as a list, ticks what is right and presses Add. Do not add them yourself.";

/** Checks the suggested steps of one meeting. `notes`: the text of its notes, null when there are none to look in. */
export function offerSteps(input: unknown, o: { event: string; title: string; when: string; onlyMe: boolean; /** Only the person sees it, which every event of a personal workspace is. */ isPrivate: boolean; people: readonly Person[]; notes: string | null; workspace: string; project?: string | undefined }): StepsAnswer {
  const list = rec(input)?.steps;
  if (!Array.isArray(list) || !list.length) throw refuse("Give the next steps in steps: at least one.");
  if (list.length > STEPS_MAX) throw refuse(`Give at most ${STEPS_MAX} steps at a time, the ones that matter most.`);
  const problems: string[] = [], steps: MeetingStep[] = [], text = o.notes === null ? null : bare(o.notes);
  for (const raw of list) {
    const step = stepOf({ ...rec(raw), unsure: undefined, name: undefined });
    if (typeof step === "string") { problems.push(step); continue; }
    if (step.kind === "task" && step.who && step.who !== "me") {
      const said = step.who, byId = o.people.find((p) => p.id === said), named = o.people.filter((p) => foldName(p.name) === foldName(said));
      const is = byId ?? (named.length === 1 ? named[0] : undefined);
      if (is) { step.who = is.id; step.name = line(is.name, NAME_MAX); }
      else {
        delete step.who;
        // An id nobody has says nothing to a person.
        if (!/[:/@]|^[\w-]{16,}$/.test(said)) step.name = line(said, NAME_MAX);
        problems.push(named.length > 1 ? `${named.length} people on this meeting are called “${line(said, NAME_MAX)}”, so the person is asked which one “${step.text}” is for.` : `Nobody on this meeting is “${line(said, NAME_MAX)}”, so the person is asked who “${step.text}” is for.`);
      }
    }
    if (step.from && text !== null && !(bare(step.from) && text.includes(bare(step.from)))) { step.unsure = true; problems.push(`The words “${step.from.slice(0, 80)}” are not in the notes, so “${step.text}” is marked as not found there.`); }
    steps.push(step);
  }
  if (!steps.length) throw refuse(problems.join(" "));
  return {
    title: o.title, when: o.when, count: steps.length,
    steps: steps.map((s) => ({ text: s.text, for: s.kind !== "task" ? FOR[s.kind] : s.who === "me" ? "Board, for you" : s.name ? `Board, for ${s.name}` : "Board" })),
    problems, text: NOTHING_ADDED, ...(o.isPrivate ? { private: true as const } : {}),
    open: { app: "dev.mini.schedule", view: "main", params: { meetingSteps: { v: 1, event: o.event, title: o.title, when: o.when, ...(o.onlyMe ? { onlyMe: true as const } : {}), workspace: o.workspace, ...(o.project ? { project: o.project } : {}), steps } } },
  };
}

/** The list as it came in view params, or null when the view was opened for something else. Never throws. */
export function readMeetingSteps(params: unknown): MeetingSteps | null {
  const r = rec(rec(params)?.meetingSteps);
  if (r?.v !== 1 || !Array.isArray(r.steps) || typeof r.workspace !== "string") return null;
  const steps = r.steps.slice(0, STEPS_MAX).map(stepOf).filter((s): s is MeetingStep => typeof s !== "string");
  const project = line(r.project, 200);
  return steps.length ? { v: 1, event: line(r.event, 300), title: line(r.title, TITLE_MAX) || "a meeting", when: line(r.when, 120), ...(r.onlyMe === true ? { onlyMe: true as const } : {}), workspace: r.workspace, ...(project ? { project } : {}), steps } : null;
}

// ------------------------------------------------------------------ the list

/** Nobody was chosen: the person has to say who. */
export const ASK = "";
export interface StepRow {
  key: string;
  step: MeetingStep;
  on: boolean;
  text: string;
  /** "me", an id on the Board, or `ASK`. */
  who: string;
  due: string; date: string; time: string; minutes: number;
  /** There is an open task with these words already. */
  there: boolean;
}

/** The rows as they first show. A step that reaches somebody else, was not found in the notes or is there already waits for the person's own tick. */
export function rowsOf(m: MeetingSteps, o: { team: boolean; there: readonly BoardPerson[]; tasks: readonly string[] }): StepRow[] {
  const open = new Set(o.tasks.map(foldName));
  return m.steps.map((step, i): StepRow => {
    const found = step.kind === "task" && step.who && step.who !== "me" ? whoIs({ id: step.who, name: step.name ?? "" }, o.there) : null;
    const who = step.kind !== "task" ? "me" : step.who === "me" ? "me" : !o.team ? (step.name ? "other" : "me") : found && "is" in found ? found.is.id : ASK;
    const there = step.kind === "task" && open.has(foldName(boardTitle(step.text, who, step.name, o.team)));
    const on = step.kind !== "person" && !there && !step.unsure && (who === "me" || who === "other");
    return { key: `${i}`, step, on, text: step.text, who, due: step.due ?? "", date: step.date ?? "", time: step.time ?? "", minutes: step.minutes ?? DEFAULT_MINUTES, there };
  });
}

/** On a personal board there is nobody to give a task to: it says whose it is, as Notes and Schedule read it ("Asha: send the slides"). */
export const boardTitle = (text: string, who: string, name: string | undefined, team: boolean): string =>
  (!team && who === "other" && name ? `${name}: ${text}` : text).slice(0, STEP_WORDS);

/** Who a task may go to, in the order of the list: the person, those on the event, then the others on the Board. Two with one name are told apart by email. */
export function choices(m: MeetingSteps, there: readonly BoardPerson[], me: readonly string[]): { value: string; label: string }[] {
  const mine = (p: BoardPerson) => me.some((id) => id === p.id || id.endsWith(`/${p.id}`)), others = there.filter((p) => !mine(p));
  const first = new Set(m.steps.flatMap((s) => { const w = s.who && s.who !== "me" ? whoIs({ id: s.who, name: s.name ?? "" }, there) : null; return w && "is" in w ? [w.is.id] : []; }));
  const label = (p: BoardPerson) => (p.email && there.filter((x) => foldName(x.name) === foldName(p.name)).length > 1 ? `${p.name} (${p.email})` : p.name);
  return [{ value: "me", label: "You" }, ...[...others.filter((p) => first.has(p.id)), ...others.filter((p) => !first.has(p.id))].map((p) => ({ value: p.id, label: label(p) }))];
}

/** What the Board is given for a row. */
export function taskFor(r: Pick<StepRow, "text" | "who" | "due" | "step">, m: MeetingSteps, team: boolean): { title: string; notes?: string; assignee?: string; due?: string } {
  return {
    title: boardTitle(clean(r.text, STEP_WORDS), r.who, r.step.name, team),
    // Others read the Board: an event only the person sees is not named there.
    ...(m.onlyMe && team ? {} : { notes: `From “${m.title}”${m.when ? `, ${m.when}` : ""}.` }),
    ...(team ? { assignee: r.who === "me" ? "me" : `user:${r.who}` } : {}),
    ...(r.due ? { due: r.due } : {}),
  };
}
/** What Schedule is given for a row: always an Only me event. */
export const eventFor = (r: Pick<StepRow, "text" | "date" | "time" | "minutes">, m: MeetingSteps): Record<string, unknown> =>
  ({ title: clean(r.text, TITLE_MAX), date: r.date, time: r.time, minutes: r.minutes, notes: `From “${m.title}”${m.when ? `, ${m.when}` : ""}.` });

/** Why a row can't be added as it stands, or null. */
export function rowProblem(r: StepRow, now: number): string | null {
  if (!clean(r.text, STEP_WORDS)) return "Write what is to be done.";
  if (r.step.kind === "task") return r.who === ASK ? "Choose who does it." : null;
  if (r.step.kind !== "event") return null;
  if (dayFromKey(r.date) === null || minuteOfInput(r.time) === null) return "Choose a day and a time.";
  return r.date < dayKey(now) ? "That day has passed. Choose another." : null;
}

const count = (n: number, one: string): string => `${n} ${one}${n === 1 ? "" : "s"}`;
export const addSaid = (n: number): string => (n ? `Add ${count(n, "step")}` : "Add");
/** Who hears of the ticked rows, before the press: only the Board is read by others. */
export function reachSaid(rows: readonly StepRow[], label: (who: string) => string, team: boolean): string {
  const tasks = rows.filter((r) => r.on && r.step.kind === "task");
  if (!team || !tasks.length) return "Only you see what you add.";
  const names = [...new Set(tasks.filter((r) => r.who !== "me" && r.who !== ASK).map((r) => label(r.who)))];
  return names.length ? `${names.length > 2 ? `${names.slice(0, 2).join(", ")} and ${names.length - 2} more` : names.join(" and ")} will see their ${tasks.length === 1 ? "task" : "tasks"} on the Board, as everyone here does.` : "Everyone here can see the Board.";
}
/** What the Agent hands to People: the words, for the person to look over and save there. */
export const personLine = (r: Pick<StepRow, "text">): string => clean(r.text, STEP_WORDS);
