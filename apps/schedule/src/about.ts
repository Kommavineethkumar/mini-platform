// What an event was set aside for (`about` in model.ts): the coming events for a task of another app
// (schedule.about.list.v1), the words an event says it with, and what another app may open Schedule with. Pure.
//
// Such an event is an Only me event. The answer goes only to the app whose task it is, or to the person themselves, and it
// names nothing that app did not hand over itself: its own task ids, the event's id and its times. Board, whose "Plan today" holds
// to-dos from Notes beside its tasks, may name those too, by their note and words. The Dashboard's wrap-up of
// the day gets less still (schedule.about.today.v1): which Board tasks had a time today that is over, and that time.
import { localStamp } from "./agentEvents";
import { newDraft, type Draft, type Visibility } from "./form";
import { NOTES_APP } from "./meetingNotes";
import { DAY_MINUTES, KIND_ICON, KIND_LABEL, LIMITS, MINUTE, addDays, atMinute, dayFromKey, expandEvents, isAbout, startOfDay, type EventAbout, type ScheduleEvent, type Stored } from "./model";
import { clean } from "./reminders";

export const ABOUT_LIST_ACTION = "schedule.about.list.v1";

/** How many tasks one ask names, how many days ahead are looked at, and how many times come back for one task. */
export const MAX_TASKS = 100;
export const AHEAD_DAYS = 366;
export const PER_TASK = 10;

export interface PlannedEvents { events: { task: string; eventId: string; start: string; end: string; /** One time of an event that repeats. */ repeats?: true }[]; incomplete?: boolean; /** "Time for your dates" (Labs) is on: the app may offer to set time aside for its own dates. */ dates?: true }

/** Who is asking, as the host says it (never as the input says it). */
export interface Asker { kind: string; appId?: string | undefined }

/** The app itself, or the person. Never another app, and never an assistant working for either. */
export const mayAskAbout = (actor: Asker | undefined, app: unknown, task?: string): boolean =>
  !task && typeof app === "string" && (actor?.kind === "user" || (actor?.kind === "app" && actor.appId === app));

/** An assistant at work for the person: a run of the Agent, or one connected from outside. */
export const isAssistant = (actor: Asker | undefined, task?: string): boolean => !!task || actor?.kind === "agent" || actor?.kind === "external";

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

/** The to-dos in Notes that Board asks about, by the name they go by here, each with the ids Board knows it by (which come back as `task`). */
function todosAsked(o: Record<string, unknown>): Map<string, string[]> {
  const by = new Map<string, string[]>();
  for (const x of o.app === BOARD_APP && Array.isArray(o.todos) ? o.todos.slice(0, MAX_TASKS) : []) {
    if (!isRecord(x) || !isTaskId(x.id) || typeof x.noteId !== "string" || typeof x.text !== "string") continue;
    const key = todoKey(x.noteId, x.text);
    by.set(key, [...(by.get(key) ?? []), x.id]);
  }
  return by;
}

/** The events set aside for these tasks that are on now or still to come, soonest first. */
export function plannedFor(events: Stored[], input: unknown, now: number, incomplete = false): PlannedEvents {
  const o = isRecord(input) ? input : {};
  const wanted = new Set((Array.isArray(o.tasks) ? o.tasks : []).filter((x): x is string => typeof x === "string").slice(0, MAX_TASKS));
  // Only from where nobody else writes: an event of a shared schedule never says what this person planned.
  const todos = todosAsked(o);
  const askedOf = (e: ScheduleEvent): string[] => [...new Set([
    ...(e.about && e.about.app === o.app ? refsOf(e.about).map((r) => r.task).filter((t) => wanted.has(t)) : []),
    ...(todos.size ? todosOf(e).flatMap((t) => todos.get(t.key) ?? []) : []),
  ])];
  const mine = events.filter((e) => e.private && askedOf(e.value).length > 0);
  const count = new Map<string, number>();
  return {
    events: expandEvents(mine, { start: now, end: addDays(startOfDay(now), AHEAD_DAYS) })
      .sort((a, b) => a.value.start - b.value.start || (a.id < b.id ? -1 : 1))
      .flatMap((x) => askedOf(x.value).map((task) => ({ x, task })))
      .flatMap(({ x, task }) => {
        const n = (count.get(task) ?? 0) + 1;
        count.set(task, n);
        return n > PER_TASK ? [] : [{ task, eventId: x.eventId, start: localStamp(x.value.start), end: localStamp(x.value.end), ...(x.repeating ? { repeats: true as const } : {}) }];
      }),
    ...(incomplete ? { incomplete: true } : {}),
  };
}

// ------------------------------------------------------------------ for the Dashboard's wrap-up of the day

export const ABOUT_TODAY_ACTION = "schedule.about.today.v1";
const DASHBOARD_APP = "dev.mini.dashboard";
export const BOARD_APP = "dev.mini.teamboard";
/** How many tasks one answer names. */
export const MAX_TODAY = 50;

export interface PlannedToday { tasks: { task: string; start: string; end: string }[]; incomplete?: boolean }

/** The Dashboard itself, or the person. Never another app, and never an assistant working for either. */
export const mayAskToday = (actor: Asker | undefined, task?: string): boolean =>
  !task && (actor?.kind === "user" || (actor?.kind === "app" && actor.appId === DASHBOARD_APP));

/**
 * The Board tasks whose time today is over, each with the last such time. A task that has a time still running or to come is
 * left out: it is planned. Whether it is done is Board's to say, so that is not claimed here.
 */
export function plannedToday(events: Stored[], now: number, incomplete = false): PlannedToday {
  const mine = events.filter((e) => e.private && e.value.about?.app === BOARD_APP);
  const over = new Map<string, { start: number; end: number }>(), planned = new Set<string>();
  const today = startOfDay(now);
  for (const { value: e } of expandEvents(mine, { start: today, end: addDays(today, AHEAD_DAYS) })) {
    const task = e.about?.task;
    if (!task) continue;
    if (e.end > now) planned.add(task);
    else if (e.start >= today && e.start >= (over.get(task)?.start ?? 0)) over.set(task, { start: e.start, end: e.end });
  }
  return {
    tasks: [...over].filter(([task]) => !planned.has(task)).sort((a, b) => a[1].start - b[1].start).slice(0, MAX_TODAY)
      .map(([task, t]) => ({ task, start: localStamp(t.start), end: localStamp(t.end) })),
    ...(incomplete ? { incomplete: true } : {}),
  };
}

// ------------------------------------------------------------------ in the event's dialog

/** The apps whose things an event can open, as a person says them. An event for any other app but Reader says nothing about it. */
export const CANVAS_APP = "dev.mini.canvas", TERMINAL_APP = "dev.mini.terminal", CARDS_APP = "dev.mini.flashcards";
const APPS: ReadonlyMap<string, { thing: string; place: string }> = new Map([
  [BOARD_APP, { thing: "task", place: "on Board" }],
  [CANVAS_APP, { thing: "note", place: "on Canvas" }],
  [TERMINAL_APP, { thing: "command", place: "in Terminal" }],
  [CARDS_APP, { thing: "review", place: "in Flashcards" }],
]);

/** What the event was set aside for, in one word: "task", "note" for a shape on a Canvas board, "command" for one Terminal keeps, "review" of flashcards, or "PDF" for one Reader made. */
export const aboutThing = (about: Pick<EventAbout, "app"> | undefined): string => (about?.app === READER_APP ? "PDF" : about && APPS.get(about.app)?.thing) ?? "task";

/** Reader's events are for several things, told apart by how their id begins (`<what>:<id>`). One not known here says nothing. */
const READER_APP = "dev.mini.reader";
const FROM_READER: Record<string, string> = { pass: "For words in Reader:", sit: "For reading in Reader:" };

export const aboutSaid = (about: EventAbout | undefined): string | null => {
  if (about?.app === READER_APP) {
    const what = about.task.slice(0, Math.max(0, about.task.indexOf(":")));
    return Object.hasOwn(FROM_READER, what) ? FROM_READER[what] ?? null : null;
  }
  if (about?.app === "dev.mini.capital") return "From Capital:";
  const app = about && APPS.get(about.app);
  return app ? `For a ${app.thing} ${app.place}:` : null;
};

/** The Board task a block of time is for, or null. */
export const boardTaskOf = (e: ScheduleEvent): string | null => (e.about?.app === BOARD_APP ? e.about.task : null);

const isProject = (x: unknown): x is string => typeof x === "string" && /^[\w.-]{0,100}$/.test(x);
/** The project an app said its task is in, as `about` keeps it; nothing when it said none, or something that cannot be one. */
export const projectIn = (x: unknown): { project?: string } => (isProject(x) ? { project: x } : {});

export interface TaskPlace { account?: string; org?: string; workspace: string; project?: string }
/**
 * Where to open the Board task a block is for, when that is not the board of the project open here: Only me events are the
 * workspace's, so a block of one project's task is on screen in all of them. Null: here will do, or the block does not say.
 */
export function taskPlace(about: EventAbout, here: TaskPlace | null | undefined): TaskPlace | null {
  const { app, project } = about;
  if (app !== BOARD_APP || !here?.account || !isProject(project) || project === (here.project ?? "").split("/").at(-1)) return null;
  return { account: here.account, ...(here.org ? { org: here.org } : {}), workspace: here.workspace, ...(project ? { project } : {}) };
}

/** One thing an event is for, as it is stored. */
export interface Ref { app: string; task: string; title: string; /** For a Board task, the project it is in, where that is known. */ project?: string }
/** The same with the name it goes by here: a Board task's own id, or a to-do's note and words. */
export interface Thing extends Ref { key: string }

/** How many things one block can be for. */
export const TOGETHER = 4;
/** Everything an `about` names, what is not a thing left out. */
const refsOf = (about: EventAbout): Ref[] => {
  const also: unknown = about.also;
  return [about, ...(Array.isArray(also) ? also : []).slice(0, TOGETHER - 1).map((x: unknown) => (isRecord(x) ? { app: about.app, task: x.task, title: x.title } : null)).filter(isAbout)]
    .map(({ app, task, title }) => ({ app, task, title }));
};
/** The words of a to-do as they are kept and compared: one line, cut to what a title holds. */
export const todoWords = (s: unknown): string => clean(s, LIMITS.title).trim();
/** Notes numbers a to-do by its line, which moves as the note is written in: its note and its words name it instead. The words are only here as a sum, since this is also a key lengths are remembered under. */
export function todoKey(noteId: string, words: string): string {
  let h = 0xcbf29ce484222325n;
  for (const c of todoWords(words)) h = BigInt.asUintN(64, (h ^ BigInt(c.codePointAt(0) ?? 0)) * 0x100000001b3n);
  return `notes~${noteId}~${h.toString(36)}`;
}
/** The Board tasks and the to-dos in Notes that an event sets time aside for; none for any other event. */
export function thingsOf(e: Pick<ScheduleEvent, "about">): Thing[] {
  if (!e.about || (e.about.app !== BOARD_APP && e.about.app !== NOTES_APP)) return [];
  const seen = new Set<string>();
  return refsOf(e.about).map((r) => ({ ...r, key: r.app === NOTES_APP ? todoKey(r.task, r.title) : r.task })).filter((t) => !seen.has(t.key) && seen.add(t.key));
}
/** The to-dos in Notes an event is for. */
export const todosOf = (e: Pick<ScheduleEvent, "about">): Thing[] => thingsOf(e).filter((t) => t.app === NOTES_APP);

/** The icon of an event: the app its task or to-do lives in, before the kind it was stored as. Time for a phone call is no build session. */
export const iconFor = (e: Pick<ScheduleEvent, "about" | "kind">): string => { const app = thingsOf(e)[0]?.app; return app === NOTES_APP ? "note" : app === BOARD_APP ? "kanban" : KIND_ICON[e.kind]; };
/** The same in words. */
export const kindSaid = (e: Pick<ScheduleEvent, "about" | "kind">): string => { const app = thingsOf(e)[0]?.app; return app === NOTES_APP ? "Time for a to-do" : app === BOARD_APP ? "Time for a task" : KIND_LABEL[e.kind]; };

/** Whether a value can name a Board task: what `about` can hold. */
export const isTaskId = (x: unknown): x is string => isAbout({ app: BOARD_APP, task: x, title: "Task" });

// ------------------------------------------------------------------ what another app opens Schedule with

/** View params come back with a restored window: what was asked for this long ago is not asked for again. */
const ASK_LASTS = 2 * MINUTE;
export const askedNow = (at: unknown, now: number): boolean => typeof at === "number" && Math.abs(now - at) <= ASK_LASTS;

/** `{ day: "YYYY-MM-DD", at }`: show that day. */
export function dayAsked(params: unknown, now: number): number | null {
  return isRecord(params) && typeof params.day === "string" && askedNow(params.at, now) ? dayFromKey(params.day) : null;
}

export interface PlanAsk { about: EventAbout; start: number; minutes: number }

/**
 * `{ planFor: { app, task, title, minutes, start?, project? }, at }`: open the New event form for a task, filled in and not saved.
 * `start` is a local time (`YYYY-MM-DDTHH:mm`); without one the form starts at the next half hour, like any new event.
 */
export function planAsked(params: unknown, now: number): PlanAsk | null {
  if (!isRecord(params) || !isRecord(params.planFor) || !askedNow(params.at, now)) return null;
  const p = params.planFor;
  const about = { app: p.app, task: p.task, title: clean(p.title, LIMITS.title), ...projectIn(p.project) };
  if (!isAbout(about)) return null;
  const minutes = typeof p.minutes === "number" && Number.isInteger(p.minutes) && p.minutes >= LIMITS.minMinutes && p.minutes < DAY_MINUTES ? p.minutes : 60;
  const m = typeof p.start === "string" ? /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):([0-5]\d)$/.exec(p.start) : null;
  const day = m?.[1] ? dayFromKey(m[1]) : null;
  const at = m && day !== null ? atMinute(day, Number(m[2]) * 60 + Number(m[3])) : null;
  return { about, minutes, start: at !== null && at > now ? at : nextHalfHour(now) };
}

const HALF_HOUR = 30 * MINUTE;
const nextHalfHour = (now: number): number => {
  const day = startOfDay(now);
  return day + Math.ceil((now + 1 - day) / HALF_HOUR) * HALF_HOUR;
};

/** The form's fields for it: the task's title as a build session, which is what the River makes of a task too. */
export const planDraft = (ask: PlanAsk, now: number, visibility: Visibility): Draft =>
  ({ ...newDraft(now, { start: ask.start, end: ask.start + ask.minutes * MINUTE }, visibility), title: ask.about.title, kind: "build" });
