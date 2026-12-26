// What came of a meeting: what was decided, and who does what next, in the room of its agenda (talk.ts). Pure: OutcomeRows.tsx and
// TalkView.tsx draw it. Four more kinds of entry, each for one time of an event, as a point is:
//
//   o~<start>~<key>~<author>   the outcome of the point p~<key>~<author>, or, where there is no such point, a decision of its own
//   s~<key>~<author>           a next step: what, who does it and by when
//   k~<key>~<author>           that step on the Board: being made, or made and which task it is
//   d~<key>~<author>           that step is done (nextSteps.ts, Labs): anyone who may write says so, and takes it back
//
// An outcome is the meeting's own record: anyone who may write puts it right, and `by` says who did last. `start` is in its id, so
// a point that is brought to the next time can come to something there too, and the first time keeps its own. It holds the
// point's words, so it can still be read once the point itself is gone. A step is its author's, like a point: only an entry whose
// id ends in the person the Portal recorded counts.
import { dayFromKey, type Person } from "./model";
import { BATCH_MAX, DAY, KEEP_LEFT_DAYS, NAME_MAX, POINT_MAX, cut, isPlace, isRecord, oneLine, type Home, type Place, type TalkEntry, type TalkPoint } from "./talk";

/** As long as the title of a task may be, so a step always fits one. */
export const LINE_MAX = 200;
export const STEPS_MAX = 40;
/** Decisions of their own; a point's outcome always fits. */
export const DECISIONS_MAX = 40;
/** Someone started making the task and never finished (their window closed): after this the next press may. */
export const MAKING_MS = 3 * 60_000;

export interface Outcome extends Place { text: string; at: number; name: string; /** The words of the point it is about. */ about?: string }
export interface Step extends Place { text: string; at: number; name: string; who: Person; /** `YYYY-MM-DD`. */ due?: string }
export type StepTask = { state: "making"; name: string } | { state: "made"; name: string; task: string };
export interface StepDone { done: true; at: number; name: string }
export type LeftValue = Outcome | Step | StepTask | StepDone;
export type LeftOp = { op: "set"; id: string; value: LeftValue; ifSeq?: number } | { op: "del"; id: string; ifSeq?: number };

const LEFT_ID = /^[oskd]~/;
export const isLeftId = (id: string): boolean => LEFT_ID.test(id);
const isLine = (x: unknown, max: number): x is string => typeof x === "string" && x.length <= max && !!oneLine(x);
const isName = (x: unknown): x is string => typeof x === "string" && x.length <= NAME_MAX;

export function leftProblem(id: string, value: unknown): string | null {
  if (!isRecord(value) || !isName(value.name)) return "This is not something a meeting leaves behind.";
  if (id.startsWith("k~")) {
    return value.state === "making" || (value.state === "made" && typeof value.task === "string" && value.task.length > 0 && value.task.length <= 200) ? null : "This task is not valid.";
  }
  if (id.startsWith("d~")) return value.done === true && Number.isFinite(value.at) ? null : "This tick is not valid.";
  if (!isLine(value.text, LINE_MAX) || !isPlace(value) || !Number.isFinite(value.at)) return "This line is not valid.";
  if (id.startsWith("o~")) return OUTCOME_ID.test(id) && (value.about === undefined || isLine(value.about, POINT_MAX)) ? null : "This outcome is not valid.";
  const { who, due } = value;
  return isRecord(who) && typeof who.id === "string" && who.id.length > 0 && who.id.length <= 200 && isLine(who.name, NAME_MAX)
    && (due === undefined || (typeof due === "string" && dayFromKey(due) !== null)) ? null : "This step is not valid.";
}

const OUTCOME_ID = /^o~([0-9a-z]{1,12})~(?=[A-Za-z0-9-]{8,64}~.)/;
const STEP_ID = /^s~[A-Za-z0-9-]{8,64}~/;
const isStepOf = (id: string, by: string): boolean => !!by && STEP_ID.exec(id)?.[0].length === id.length - by.length && id.endsWith(by);
/** `point`: the point's id, or a new one for a decision that is about none. */
export const outcomeId = (point: string, start: number): string => `o~${Math.abs(start).toString(36)}~${point.slice(2)}`;
export const pointOf = (outcome: string): string => `p~${outcome.replace(OUTCOME_ID, "")}`;
export const stepId = (key: string, author: string): string => `s~${key}~${author}`;
export const taskId = (step: string): string => `k${step.slice(1)}`;
export const doneId = (step: string): string => `d${step.slice(1)}`;

export interface Decided { id: string; /** The point it is about; nobody's when there is none. */ point: string; text: string; about: string | null; by: string; name: string; at: number; seq: number; pending: boolean }
/** A step's task as the Board has it now. */
export interface TaskOn { column: string; done: boolean; due: string | null }
export interface NextStep {
  id: string; text: string; who: Person; due: string | null; by: string; name: string; at: number; seq: number; pending: boolean;
  /** `making`: somebody is on it right now. */
  task: { state: "making"; name: string } | { state: "made"; id: string; /** Where it stands on the Board (stepStands.ts); left out while that is not known. */ on?: TaskOn } | null;
  /** Who said that it is done, and when. */
  done: { by: string; name: string; at: number } | null;
}
export interface Left { outcomes: readonly Decided[]; steps: readonly NextStep[] }
export const NOTHING: Left = { outcomes: [], steps: [] };
export const isEmpty = (left: Left): boolean => left.outcomes.length + left.steps.length === 0;

/** Whether a place taken for a task is free again. */
export const abandoned = (e: Pick<TalkEntry, "value" | "at">, now: number): boolean => (e.value as StepTask).state === "making" && e.at !== undefined && e.at + MAKING_MS < now;

const inOrder = <T extends { at: number; id: string }>(a: T, b: T): number => a.at - b.at || (a.id < b.id ? -1 : 1);

/** What one time of an event left behind; `all`: every time that left something; `from`: whether that day of a series or a later one left anything. */
export interface LeftReader { (event: string, day: string): Left; from: (event: string, day: string) => boolean; all: () => { event: string; day: string; left: Left }[] }
/** What each time of each event left behind. `stands`: how the tasks stand on the Board, where that is known. Anything malformed, or a step written under another person's id, is left out. */
export function readLeft(entries: readonly TalkEntry[], homes: (place: Place) => Home | null, names: ReadonlyMap<string, string>, now: number, stands?: ReadonlyMap<string, TaskOn>): LeftReader {
  const meetings = new Map<string, { outcomes: Map<string, Decided>; steps: NextStep[] }>();
  const at = (place: Place): { outcomes: Map<string, Decided>; steps: NextStep[] } | null => {
    const home = homes(place);
    if (!home?.on) return null;
    const key = `${home.event}@${home.day}`, had = meetings.get(key) ?? { outcomes: new Map<string, Decided>(), steps: [] };
    meetings.set(key, had);
    return had;
  };
  const good = entries.filter((e) => isLeftId(e.id) && leftProblem(e.id, e.value) === null);
  const tasks = new Map(good.filter((e) => e.id.startsWith("k~")).map((e) => [e.id, e]));
  const ticks = new Map(good.filter((e) => e.id.startsWith("d~")).map((e) => [e.id, e]));
  const madeTask = (id: string): NextStep["task"] => { const on = stands?.get(id); return { state: "made", id, ...(on ? { on } : {}) }; };
  const nameOf = (id: string, kept: string) => names.get(id) || cut(kept, NAME_MAX) || "Someone";
  for (const e of good) {
    const said = { id: e.id, by: e.by, seq: e.seq, pending: !!e.pending };
    if (e.id.startsWith("o~")) {
      const v = e.value as Outcome, point = pointOf(e.id), here = at(v), had = here?.outcomes.get(point);
      // Two can meet when their event moved in between: the later one is what was meant.
      if (here && (!had || had.seq < e.seq)) here.outcomes.set(point, { ...said, point, text: oneLine(v.text), about: v.about ? oneLine(v.about) : null, name: nameOf(e.by, v.name), at: v.at });
    } else if (e.id.startsWith("s~") && isStepOf(e.id, e.by)) {
      const v = e.value as Step, task = tasks.get(taskId(e.id)), t = task?.value as StepTask | undefined;
      const tick = ticks.get(doneId(e.id)), d = tick?.value as StepDone | undefined;
      at(v)?.steps.push({
        ...said, text: oneLine(v.text), who: { id: v.who.id, name: nameOf(v.who.id, v.who.name) }, due: v.due ?? null, name: nameOf(e.by, v.name), at: v.at,
        task: !task || !t || abandoned(task, now) ? null : t.state === "made" ? madeTask(t.task) : { state: "making", name: nameOf(task.by, t.name) },
        done: tick && d ? { by: tick.by, name: nameOf(tick.by, d.name), at: d.at } : null,
      });
    }
  }
  const read = new Map([...meetings].map(([key, m]) => [key, { outcomes: [...m.outcomes.values()].sort(inOrder), steps: m.steps.sort(inOrder) }]));
  return Object.assign((event: string, day: string) => read.get(`${event}@${day}`) ?? NOTHING, {
    all: () => [...read].map(([key, left]) => { const at = key.lastIndexOf("@"); return { event: key.slice(0, at), day: key.slice(at + 1), left }; }),
    from: (event: string, day: string) => [...read.keys()].some((k) => k.startsWith(`${event}@`) && k.slice(event.length + 1) >= day),
  });
}

/** This person's entries that nobody needs any more: a long time after their day, of an event that is gone, or a task or tick of no step. */
export function staleLeft(entries: readonly TalkEntry[], me: string, now: number, homes: (place: Place) => Home | null, exists: (event: string) => boolean): string[] {
  const ids = new Set(entries.map((e) => e.id));
  return entries.filter((e) => {
    if (e.by !== me || e.pending || !isLeftId(e.id) || leftProblem(e.id, e.value) !== null) return false;
    if (/^[kd]~/.test(e.id)) return !ids.has(`s${e.id.slice(1)}`);
    const place = e.value as Outcome | Step, home = homes(place);
    return (!home && !exists(place.event)) || (home?.start ?? place.start) + KEEP_LEFT_DAYS * DAY < now;
  }).map((e) => e.id).slice(0, BATCH_MAX);
}

// ------------------------------------------------------------------ words

/** The outcomes that have no point of theirs in the list: decisions of their own, and those whose point is gone or was brought on. */
export const looseOf = (outcomes: readonly Decided[], points: readonly TalkPoint[]): Decided[] => {
  const here = new Set(points.map((p) => p.id));
  return outcomes.filter((o) => !here.has(o.point));
};

/** Why a line cannot be kept, or null. */
export const lineProblem = (text: string): string | null => (oneLine(text).length > LINE_MAX ? `Keep it under ${LINE_MAX} characters.` : null);

const dayFmt = new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric" });
export const dueSaid = (due: string): string => { const at = dayFromKey(due); return at === null ? due : dayFmt.format(at); };

/** Whether it is done: somebody ticked it off here, or its task is finished on the Board. */
export const stepDone = (s: Pick<NextStep, "task" | "done">): boolean => !!s.done || (s.task?.state === "made" && !!s.task.on?.done);
/** By when: once it is a task, the day the task has. */
export const stepDue = (s: Pick<NextStep, "task" | "due">): string | null => (s.task?.state === "made" && s.task.on ? s.task.on.due : s.due);
/** "On the Board: Doing"; "On the Board" while it is not known how the task stands. */
export const taskSaid = (on: TaskOn | undefined): string => (on?.done ? "Done on the Board" : on?.column ? `On the Board: ${on.column}` : "On the Board");
/** Whose it is and how it stands, in one line: "You, by Fri, Feb 9", "Ben, on the Board: Doing", "Ben, done". */
export function stepSaid(s: NextStep, me: string): string {
  const who = s.who.id === me ? "You" : s.who.name, due = stepDue(s);
  if (stepDone(s)) return `${who}, done`;
  const task = s.task?.state === "made" ? taskSaid(s.task.on) : "";
  return `${who}${due ? `, by ${dueSaid(due)}` : ""}${task ? `, ${task[0]?.toLowerCase()}${task.slice(1)}` : ""}`;
}

/** The whole of it as plain text, in the order it is shown. */
export function summaryText(o: { title: string; when: string; points: readonly TalkPoint[]; left: Left; over: boolean }): string {
  const { outcomes, steps } = o.left, of = new Map(outcomes.map((d) => [d.point, d]));
  const decided = (about: string | null, d: Decided) => (about ? `- ${about}\n  ${d.text}` : `- ${d.text}`);
  const open = o.over ? o.points.filter((p) => !p.done && !of.has(p.id)) : [];
  const part = (head: string, lines: string[]) => (lines.length > 0 ? [`${head}\n${lines.join("\n")}`] : []);
  return [
    `${o.title}\n${o.when}`,
    ...part("What came of it", [
      ...o.points.flatMap((p) => { const d = of.get(p.id); return d ? [decided(p.text, d)] : []; }),
      ...looseOf(outcomes, o.points).map((d) => decided(d.about, d)),
    ]),
    ...part("Next steps", steps.map((s) => `- ${s.text} (${stepSaid(s, "")})`)),
    ...part("Still open", open.map((p) => `- ${p.text}`)),
  ].join("\n\n");
}

/** What someone else just wrote down, said once; empty when there is nothing to say. */
export function leftNews(before: Left, after: Left, me: string): string {
  const had = new Map(before.outcomes.map((d) => [d.id, d.text])), was = new Set(before.steps.map((s) => s.id));
  const wrote = after.outcomes.filter((d) => d.by !== me && had.get(d.id) !== d.text), added = after.steps.filter((s) => s.by !== me && !was.has(s.id));
  const [one] = wrote, [step] = added;
  return [
    !one ? "" : wrote.length === 1 ? `${one.name} wrote down: “${cut(one.text, 80)}”.` : `${wrote.length} outcomes were written down.`,
    !step ? "" : added.length === 1 ? `${step.name} added a next step for ${step.who.id === me ? "you" : step.who.name}: “${cut(step.text, 80)}”.` : `${added.length} next steps were added.`,
  ].filter(Boolean).join(" ");
}
