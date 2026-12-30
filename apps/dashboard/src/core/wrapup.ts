// Wrap up the day (Labs, `labsWrapup`). Pure: what the card says, worked out from answers the store already gathers or read-only
// actions of installed apps, and what is kept in storage. WrapUpCard.tsx draws it; wrapUpState.ts reads and writes. What got done
// is in finished.ts, what is still open and what becomes of it in settle.ts, the changes themselves in settleRun.ts.
//
// Requests and `agent.runs.list.v1` (the same latest 20 that Today reads) say what waits for the person. Schedule says two things:
//   `schedule.day.v1`          what is first tomorrow, with its title unless the person turned titles off in Schedule's settings. A
//                              Schedule without it is asked for `schedule.events.list.v1`: an event only the person can see then
//                              comes back without its title, and Schedule's own widget names it when it is among its rows.
//                              Asked for today too: a time of the person's own that is still to come, by a task's name, is that task's.
//   `schedule.about.today.v1`  which tasks had a time today that is over, with no other time planned (closeDay.ts).
// In an organisation's workspace the host lists no widget of an app for the person alone (Focus), so its part is left out there.
// An app that is not installed is left out. One that could not be read, or has not answered yet, is named in one quiet line,
// never shown as "nothing".
import { cut } from "./cut";
import type { RequestsResult } from "../client";
import type { OpenTarget, WidgetData } from "./types";
import { aheadOf, sameName, type Planned } from "./closeDay";
import { dayAfter, dayOf } from "./days";
import { finishedLines, focusTimes, tickedOf, type FinishedLine } from "./finished";
import { BOARD_APP, boardOf, dayIn, picksOf, settleItems, type Board, type Carried, type SettleItem } from "./settle";

export { dayAfter, dayOf };

const AGENT = "dev.mini.agent";
const SCHEDULE = "dev.mini.schedule";
const NOTES = "dev.mini.notes";
/** A to-do whose date is longer past than this is no part of today, as in Schedule's "Fit my tasks". */
export const TODO_DAYS = 14;

/** How many runs and tasks are asked for: at the limit the count is only a lower bound, and the words say so. */
export const RUNS_ASKED = 20;
export const TASKS_ASKED = 500;

export interface WrapSource {
  installed: boolean;
  privacy?: string;
  /** The action's answer, as it came: read defensively here. */
  out?: unknown;
  error?: string;
  /** Asked, and no answer yet. */
  waiting?: boolean;
  /** Set by the view when the audience may not see this app's widget in full. */
  hidden?: boolean;
}
export interface WrapInput {
  requests: RequestsResult | null;
  runs: WrapSource;
  focus: WrapSource;
  notes: WrapSource;
  board: WrapSource;
  schedule: WrapSource;
  /** `notes.todos.dated.v1`: the open to-dos in Notes with a date up to today. Nothing when this Notes cannot say. */
  dated?: unknown;
  /** `teamboard.today.list.v1`: what was picked for today. Nothing when it could not be told. */
  picks?: unknown;
  /** Times set aside today that are over. */
  passed?: readonly Planned[];
  /** `schedule.day.v1` for today. Nothing when Schedule does not give it. */
  day?: unknown;
  /** This Board can put a task in the plan of a later day. */
  canPick?: boolean;
  /** This Board has no action that changes a task. */
  fixed?: boolean;
  /** A team's board: its people see what changes. */
  team?: boolean;
  /** Tasks this card saw open earlier today. */
  seenOpen?: ReadonlySet<string>;
  /** What was settled, today and on the days before. */
  carried?: Carried;
  /** Schedule's "Up next" widget, read only when a Schedule without `schedule.day.v1` gives tomorrow's first event no title. */
  next?: WidgetData;
}

export interface WrapLine { id: string; icon: string; text: string; note?: string; open: OpenTarget }
export interface Wrap {
  finished: FinishedLine[]; finishedEmpty: string;
  /** Focus time that is not beside something finished. */
  focused: FinishedLine[];
  /** The person's tasks that were for today: each stands with a choice. */
  settle: SettleItem[];
  /** Times set aside today that are over. */
  passed: readonly Planned[];
  /** What else waits for them. */
  waits: WrapLine[];
  openEmpty: string;
  /** Null when there is nothing to say about tomorrow. */
  tomorrow: { lines: WrapLine[]; empty: string } | null;
  board: Board | null;
  /** Apps that could not be read, are slow or may not be shown, one sentence each. */
  notes: string[];
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown, max = 160): string => (typeof v === "string" ? cut(v.replace(/\s+/g, " ").trim(), max) : "");
const count = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function localTime(v: unknown): number | null {
  const m = typeof v === "string" ? /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(v) : null;
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5])).getTime() : null;
}
const clockOf = (ts: number) => new Date(ts).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

/** The open to-dos due by today, earliest first. `open`: its line, as Notes finds it again. */
function datedOf(out: unknown, today: string): { id: string; text: string; open: string }[] {
  return (isObj(out) && Array.isArray(out.todos) ? out.todos : []).filter(isObj).flatMap((t) => {
    const id = text(t.noteId, 200), words = text(t.text), due = text(t.due, 10);
    return id && words && due && due <= today ? [{ id, text: words, open: typeof t.open === "string" ? t.open : "" }] : [];
  });
}

interface Run { id: string; status: string; startedAt: number; endedAt: number }
function runsOf(out: unknown): Run[] | null {
  if (!isObj(out)) return null;
  const list = isObj(out) && Array.isArray(out.runs) ? out.runs : [];
  return list.filter(isObj).map((r) => ({ id: text(r.id, 200), status: text(r.status, 20), startedAt: count(r.startedAt), endedAt: count(r.endedAt) }));
}

interface First { id: string; /** The day Schedule opens it by. */ day: string; at: number; title: string; busy: boolean; /** Only the person sees it. */ own: boolean; /** From midnight to midnight, as in Schedule. */ whole: boolean; more: number; /** The whole days beside it, by name. */ allDay: string[] }
/**
 * The person's first event that starts tomorrow. One that began earlier and still runs is not "first tomorrow", and neither is one of
 * other people. A whole day has no hour: it is first only when nothing with a time is there.
 */
export function firstTomorrow(out: unknown, now: number): First | null {
  const day = dayAfter(now);
  const list = (isObj(out) && Array.isArray(out.events) ? out.events : []).filter(isObj).flatMap((e) => {
    const at = localTime(e.start), whole = String(e.start).endsWith("T00:00") && String(e.end).endsWith("T00:00");
    return at !== null && dayOf(at) === day && (e.mine ?? e.yours) !== false ? [{ id: text(e.id, 200), day: typeof e.day === "string" && DAY_RE.test(e.day) ? e.day : day, at, title: text(e.title) || "An event", busy: e.busy === true, own: e.private === true || e.busy === true, whole }] : [];
  }).sort((a, b) => a.at - b.at);
  const timed = list.filter((e) => !e.whole), whole = list.filter((e) => e.whole), first = timed[0] ?? whole[0];
  return first ? { ...first, more: Math.max(0, timed.length - 1), allDay: whole.filter((e) => e !== first).map((e) => e.title) } : null;
}
/** Schedule answers a read it cannot do with one plain sentence instead of an error. */
export const problemOf = (out: unknown): string => (isObj(out) ? text(out.problem) : "");

/** A line about one thing opens that thing; a line about several opens the app. */
const oneOf = <T extends { id: string }>(list: T[], params: (t: T) => Record<string, unknown>): { params?: Record<string, unknown> } => (list.length === 1 && list[0].id ? { params: params(list[0]) } : {});

const NAMES = { board: "Board", notes: "Notes", focus: "Focus", runs: "Agent", schedule: "Schedule" } as const;
type SourceId = keyof typeof NAMES;
const UNREADABLE = "Its answer could not be read.";

export function buildWrap(input: WrapInput, now: number): Wrap {
  const today = dayOf(now), tomorrow = dayAfter(now), carried = input.carried ?? [];
  const waits: WrapLine[] = [], next: WrapLine[] = [];
  const failed = new Map<string, string[]>(), hidden: string[] = [], slow: string[] = [], silent = new Set<SourceId>();
  const fail = (why: string, name: string) => failed.set(why, [...(failed.get(why) ?? []), name]);
  /** What `read` makes of the app's answer; otherwise the app goes in the notes (or nowhere, when it is not installed). */
  const from = <T,>(id: SourceId, read: (out: unknown) => T | null, problem?: (out: unknown) => string): T | null => {
    const s = input[id];
    if (!s.installed) return null;
    const got = s.hidden || s.waiting || s.error ? null : read(s.out), error = s.error ?? problem?.(s.out);
    if (got !== null && !error) return got;
    silent.add(id);
    if (s.hidden) hidden.push(NAMES[id]); else if (s.waiting) slow.push(NAMES[id]); else fail(error || UNREADABLE, NAMES[id]);
    return null;
  };

  const board = from("board", boardOf), ticked = from("notes", tickedOf), focus = from("focus", (o) => focusTimes(o, today)), runs = from("runs", runsOf);
  const picks = board ? picksOf(input.picks, today) : [];

  if (input.requests?.ok && input.requests.requests.length) waits.push({ id: "requests", icon: "bell", text: `${plural(input.requests.requests.length, "request")} waiting for your decision`, open: { app: "core", view: "requests", ...oneOf(input.requests.requests, (r) => ({ request: r.id })) } });
  else if (input.requests && !input.requests.ok && input.requests.reason === "error") fail(input.requests.message, "Requests");
  const asking = (runs ?? []).filter((r) => r.status === "waiting"), run = oneOf(asking, (r) => ({ runId: r.id }));
  if (asking.length) waits.push({ id: "waiting", icon: "agent", text: `${plural(asking.length, "agent run")} waiting for you`, open: { app: AGENT, view: run.params ? "run" : "main", ...run } });

  // One line for all of them: "nothing else is open for today" would not be true, and each is ticked in its own note.
  const todos = input.notes.installed && !input.notes.hidden && !silent.has("notes") ? datedOf(input.dated, today) : [];
  if (todos.length) waits.push({ id: "todos", icon: "note", text: `${plural(todos.length, "to-do")} due in Notes`, note: todos.slice(0, 2).map((t) => t.text).join(", "), open: { app: NOTES, view: "main", ...(todos.every((t) => t.id === todos[0]?.id) ? { params: { noteId: todos[0]?.id, ...(todos.length === 1 && todos[0]?.open ? { todo: todos[0].open } : {}) } } : {}) } });

  const { finished, focused } = finishedLines({
    now, board, wasOpen: new Set([...picks, ...(input.seenOpen ?? []), ...(dayIn(carried, today)?.moved ?? []).map((m) => m.id)]), focus: focus ?? [], ticked: ticked ?? [],
    // The list holds only the latest runs: when all of them started today there may be more.
    runs: { count: (runs ?? []).filter((r) => r.status === "done" && r.endedAt && dayOf(r.endedAt) === today).length, least: !!runs && runs.length >= RUNS_ASKED && runs.every((r) => dayOf(r.startedAt) === today) },
  });
  const passed = input.schedule.hidden ? [] : input.passed ?? [];
  const settle = board ? settleItems({ board: input.fixed ? { ...board, readOnly: true } : board, picks, passed, ahead: input.schedule.hidden ? [] : aheadOf(input.day, now), today, canPick: input.canPick === true, carried }) : [];

  const cut = !!board && board.held >= TASKS_ASKED;
  const then = (board?.tasks ?? []).filter((t) => !t.done && !t.bot && t.due === tomorrow);
  const events = from("schedule", (o) => o ?? null, problemOf);
  // Schedule says when it holds more events than it read: then one may be missing, and none found is not none there.
  const scheduleCut = isObj(events) && events.incomplete === true, f = firstTomorrow(events, now);
  const first = f ? (f.busy ? input.next?.items?.find((i) => i.time === f.at)?.title : undefined) ?? f.title : "";
  // The first thing tomorrow can be the time set aside for a task that is due then: that task is said once, with its time.
  const same = f?.own ? then.find((t) => sameName(first, t.title)) : undefined, rest = then.filter((t) => t !== same);
  const about = f ? [same ? "Due tomorrow" : "", f.more ? `${f.more} more after it` : "", !f.allDay.length ? "" : f.whole ? `${f.allDay.length} more all day` : `all day: ${f.allDay.join(", ")}`].filter(Boolean).join(", ") : "";
  if (f) next.push({ id: "first", icon: "cal", text: `${f.whole ? "All day" : clockOf(f.at)}: ${first}`, ...(about ? { note: about } : {}), open: { app: SCHEDULE, view: "main", ...(f.id ? { params: { eventId: f.id, day: f.day } } : {}) } });
  if (rest.length) next.push({ id: "due-tomorrow", icon: "kanban", text: `${cut ? "At least " : ""}${rest.length} ${same ? "more " : ""}${rest.length === 1 ? "task" : "tasks"} due tomorrow`, open: { app: BOARD_APP, view: "main", ...oneOf(rest, (t) => ({ task: t.id })) } });

  const unknown = (...ids: SourceId[]) => ids.some((id) => silent.has(id));
  const told = dayIn(carried, today);
  const notes = [...failed].map(([why, apps]) => `Couldn't read ${listWords(apps)}: ${why}`);
  if (slow.length) notes.push(`Still waiting for ${listWords(slow)}.`);
  if (cut) notes.push("The board holds more tasks than could be read, so some may be missing here.");
  if (scheduleCut) notes.push("Schedule holds more events than could be read, so one may be missing here.");
  if (hidden.length) notes.push(`Hidden while someone else may be looking: ${listWords(hidden)}.`);
  return {
    finished, focused, settle, passed, waits, board, notes,
    finishedEmpty: unknown("board", "notes", "focus", "runs") ? "Nothing to list yet. Not every app could be read." : "Nothing is recorded as finished today. A lot of good work leaves no record here.",
    openEmpty: unknown("board", "runs") || (input.requests && !input.requests.ok && input.requests.reason === "error") ? "Nothing to list. Not every app could be read." : told ? "Nothing else is open for today. Enjoy the rest of your day." : "Nothing was left open for today.",
    // With no Schedule and nothing due there is nothing to say about tomorrow, so the part is left out.
    tomorrow: next.length || events ? { lines: next, empty: scheduleCut ? "No event found for tomorrow." : "Nothing on your schedule tomorrow." } : null,
  };
}
const listWords = (a: string[]) => (a.length < 2 ? a.join("") : `${a.slice(0, -1).join(", ")} and ${a[a.length - 1]}`);

// ---------------------------------------------------------------- when it shows, and what is kept
export const WRAP_KEY = "wrapup.v1";
export const DEFAULT_HOUR = 16;
/** The hours offered on the card. */
export const HOURS = [14, 15, 16, 17, 18, 19, 20] as const;
export const NOTE_MAX = 200;
/** One line is written a day; lines not ticked off stay, up to this many (the oldest goes first). */
const NOTES_KEPT = 7;

/** `from`: the day it is for and first shows on, the next one the person works; the day after it was written when left out. */
export interface WrapNote { /** The day it was written on. */ day: string; text: string; from?: string }
export interface WrapRecord { from: number; /** The day "Done for today" was pressed. */ doneOn: string; notes: WrapNote[] }
export const emptyRecord = (): WrapRecord => ({ from: DEFAULT_HOUR, doneOn: "", notes: [] });
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const nextDay = (day: string): string => dayAfter(new Date(`${day}T12:00`).getTime());
/** The day a line is for. */
export const dayFor = (n: WrapNote): string => n.from ?? nextDay(n.day);

export function parseRecord(v: unknown): WrapRecord {
  const r = emptyRecord();
  if (!isObj(v)) return r;
  if ((HOURS as readonly unknown[]).includes(v.from)) r.from = v.from as number;
  if (typeof v.doneOn === "string" && DAY_RE.test(v.doneOn)) r.doneOn = v.doneOn;
  for (const n of Array.isArray(v.notes) ? v.notes : []) {
    if (!isObj(n) || typeof n.day !== "string" || !DAY_RE.test(n.day)) continue;
    r.notes = withNote(r.notes, n.day, typeof n.text === "string" ? n.text : "", typeof n.from === "string" && DAY_RE.test(n.from) ? n.from : undefined);
  }
  return r;
}

/** The notes with the one written on `day` set to `words` (none when empty), oldest first. `from`: the day it is for, when that is not simply the next. */
export function withNote(notes: WrapNote[], day: string, words: string, from?: string): WrapNote[] {
  const t = cut(words.replace(/\s+/g, " ").trim(), NOTE_MAX);
  const rest = notes.filter((n) => n.day !== day);
  return (t ? [...rest, { day, text: t, ...(from && from > nextDay(day) ? { from } : {}) }] : rest).sort((a, b) => a.day.localeCompare(b.day)).slice(-NOTES_KEPT);
}
/** Lines written on an earlier day, from the day they are for: they show until ticked off. */
export const notesDue = (r: WrapRecord, now: number): WrapNote[] => { const today = dayOf(now); return r.notes.filter((n) => dayFor(n) <= today); };

/** Whether the card has its hour: from `from` until midnight, local time. */
export type WrapPhase = "not-yet" | "open" | "folded";
export function phaseOf(r: WrapRecord, now: number): WrapPhase {
  if (new Date(now).getHours() < r.from) return "not-yet";
  return r.doneOn === dayOf(now) ? "folded" : "open";
}
/** "4 PM" or "16:00", as the person's own clock says it. */
export const hourWord = (h: number): string => new Date(2026, 0, 5, h).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
