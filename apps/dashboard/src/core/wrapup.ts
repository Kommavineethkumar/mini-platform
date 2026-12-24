// Wrap up the day (Labs, `labsWrapup`). Pure: what the card says, worked out from answers the store already gathers or read-only
// actions of installed apps, and what is kept in storage. WrapUpCard.tsx draws it; wrapUpState.ts reads and writes.
//
// What each line rests on, so the words claim no more than the data shows:
//   Focus     `focus.session.digest.v1` {days: 1}: blocks completed today and their minutes.
//   Runs      `agent.runs.list.v1`, the same latest 20 that Today reads: runs whose status is done and that ended today.
//   Board     `teamboard.tasks.list.v1`: tasks carry when they last changed, not when they were completed, so the finished line
//             says "in Done, changed today" and nothing stronger. In a team workspace only tasks assigned to the person are asked for.
//             What can be done about them from the card is in closeDay.ts.
//   Schedule  `schedule.day.v1` for tomorrow, with titles unless the person turned them off in Schedule's settings. A Schedule
//             without it is asked for `schedule.events.list.v1`: an event only the person can see then comes back without its title,
//             and Schedule's own widget (which the Dashboard may show) names it when it is among its rows.
// In an organisation's workspace the host lists no widget of Focus, an app for the person alone, so its blocks are left out there too.
// An app that is not installed is left out. One that could not be read is named in one quiet line, never shown as "nothing".
import type { RequestsResult } from "../client";
import type { OpenTarget, WidgetData } from "./types";

const AGENT = "dev.mini.agent";
const FOCUS = "dev.mini.focus";
const BOARD = "dev.mini.teamboard";
const SCHEDULE = "dev.mini.schedule";

/** How many runs and tasks are asked for: at the limit the count is only a lower bound, and the words say so. */
export const RUNS_ASKED = 20;
export const TASKS_ASKED = 500;
export const TASK_LINES = 3;

export interface WrapSource {
  installed: boolean;
  privacy?: string;
  /** The action's answer, as it came: read defensively here. */
  out?: unknown;
  error?: string;
  /** Set by the view when the audience may not see this app's widget in full. */
  hidden?: boolean;
}
export interface WrapInput {
  requests: RequestsResult | null;
  runs: WrapSource;
  focus: WrapSource;
  board: WrapSource;
  schedule: WrapSource;
  /** Schedule's "Up next" widget, read only when a Schedule without `schedule.day.v1` gives tomorrow's first event no title. */
  next?: WidgetData;
}

export interface WrapLine { id: string; icon: string; text: string; note?: string; open: OpenTarget }
export interface WrapSection { id: "done" | "open" | "tomorrow"; title: string; lines: WrapLine[]; /** Said when there is no line. */ empty: string }
export interface Wrap { sections: WrapSection[]; /** Apps that could not be read or may not be shown, one sentence each. */ notes: string[] }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown, max = 160): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const count = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const pad = (n: number) => String(n).padStart(2, "0");

/** The local day of a moment, `YYYY-MM-DD`. */
export function dayOf(ts: number): string { const d = new Date(ts); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
/** The local day after the one `ts` is in, counted in calendar days (a clock change makes a day 23 or 25 hours long). */
export function dayAfter(ts: number): string { const d = new Date(ts); return dayOf(new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 12).getTime()); }

function localTime(v: unknown): number | null {
  const m = typeof v === "string" ? /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(v) : null;
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5])).getTime() : null;
}
const clockOf = (ts: number) => new Date(ts).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

interface Run { id: string; status: string; startedAt: number; endedAt: number }
function runsOf(out: unknown): Run[] {
  const list = isObj(out) && Array.isArray(out.runs) ? out.runs : [];
  return list.filter(isObj).map((r) => ({ id: text(r.id, 200), status: text(r.status, 20), startedAt: count(r.startedAt), endedAt: count(r.endedAt) }));
}

export interface Task { id: string; title: string; due: string; done: boolean; changed: number }
export function boardOf(out: unknown): { tasks: Task[]; doneName: string; capped: boolean } | null {
  if (!isObj(out) || !Array.isArray(out.tasks) || !isObj(out.board) || !Array.isArray(out.board.columns)) return null;
  const columns = out.board.columns.filter(isObj);
  const done = columns.find((c) => typeof c.id === "string" && c.id === (out.board as Record<string, unknown>).doneColumn) ?? columns[columns.length - 1];
  if (!done) return null;
  const tasks = out.tasks.filter(isObj).flatMap((t): Task[] => {
    const id = text(t.id, 200), title = text(t.title);
    if (!id || !title) return [];
    return [{ id, title, due: typeof t.due === "string" && /^\d{4}-\d{2}-\d{2}$/.test(t.due) ? t.due : "", done: t.columnId === done.id, changed: count(t.updatedAt) }];
  });
  return { tasks, doneName: text(done.name, 40) || "Done", capped: out.tasks.length >= TASKS_ASKED };
}

/** Open tasks due today or before, the oldest date first. */
export const dueOf = (tasks: Task[], today: string): Task[] => tasks.filter((t) => !t.done && t.due && t.due <= today).sort((a, z) => a.due.localeCompare(z.due));

interface First { id: string; at: number; title: string; busy: boolean; more: number }
/** The first event that starts tomorrow. One that began earlier and still runs is not "first tomorrow". */
export function firstTomorrow(out: unknown, now: number): First | null {
  const day = dayAfter(now);
  const list = (isObj(out) && Array.isArray(out.events) ? out.events : []).filter(isObj).flatMap((e) => {
    const at = localTime(e.start);
    return at !== null && dayOf(at) === day ? [{ id: text(e.id, 200), at, title: text(e.title) || "An event", busy: e.busy === true }] : [];
  }).sort((a, b) => a.at - b.at);
  return list.length ? { ...list[0], more: list.length - 1 } : null;
}
/** Schedule answers a read it cannot do with one plain sentence instead of an error. */
export const problemOf = (out: unknown): string => (isObj(out) ? text(out.problem) : "");

/** A line about one thing opens that thing; a line about several opens the app. */
const oneOf = <T extends { id: string }>(list: T[], params: (t: T) => Record<string, unknown>): { params?: Record<string, unknown> } => (list.length === 1 && list[0].id ? { params: params(list[0]) } : {});

const NAMES = { focus: "Focus", runs: "Agent", board: "Board", schedule: "Schedule" } as const;
type SourceId = keyof typeof NAMES;

export function buildWrap(input: WrapInput, now: number): Wrap {
  const today = dayOf(now), tomorrow = dayAfter(now);
  const done: WrapLine[] = [], open: WrapLine[] = [], next: WrapLine[] = [];
  const failed = new Map<string, string[]>(), hidden: string[] = [];
  /** True when the app may be read now; otherwise it goes in the notes (or nowhere, when it is not installed). */
  const usable = (id: SourceId): boolean => {
    const s = input[id];
    if (!s.installed) return false;
    if (s.hidden) { hidden.push(NAMES[id]); return false; }
    const error = s.error ?? (id === "schedule" ? problemOf(s.out) : id === "board" && !boardOf(s.out) ? "Its answer could not be read." : "");
    if (error) { failed.set(error, [...(failed.get(error) ?? []), NAMES[id]]); return false; }
    return true;
  };

  if (usable("focus")) {
    const totals = isObj(input.focus.out) && isObj(input.focus.out.totals) ? input.focus.out.totals : {};
    const n = count(totals.completed), min = count(totals.focusedMinutes);
    if (n) done.push({ id: "focus", icon: "clock", text: `${plural(n, "focus block")} finished`, ...(min ? { note: plural(min, "minute") } : {}), open: { app: FOCUS, view: "main" } });
  }

  if (input.requests?.ok && input.requests.requests.length) open.push({ id: "requests", icon: "bell", text: `${plural(input.requests.requests.length, "request")} waiting for your decision`, open: { app: "core", view: "requests", ...oneOf(input.requests.requests, (r) => ({ request: r.id })) } });
  else if (input.requests && !input.requests.ok && input.requests.reason === "error") failed.set(input.requests.message, [...(failed.get(input.requests.message) ?? []), "Requests"]);

  if (usable("runs")) {
    const runs = runsOf(input.runs.out);
    const n = runs.filter((r) => r.status === "done" && r.endedAt && dayOf(r.endedAt) === today).length;
    const waits = runs.filter((r) => r.status === "waiting"), waiting = waits.length, asks = oneOf(waits, (r) => ({ runId: r.id }));
    // The list holds only the latest runs: when all of them started today there may be more.
    const more = runs.length >= RUNS_ASKED && runs.every((r) => dayOf(r.startedAt) === today);
    if (n) done.push({ id: "runs", icon: "agent", text: `${more ? `At least ${n}` : n} agent ${n === 1 ? "run" : "runs"} finished`, open: { app: AGENT, view: "main" } });
    if (waiting) open.push({ id: "waiting", icon: "agent", text: `${plural(waiting, "agent run")} waiting for you`, open: { app: AGENT, view: asks.params ? "run" : "main", ...asks } });
  }

  if (usable("board")) {
    const b = boardOf(input.board.out);
    if (b) {
      const least = b.capped ? "At least " : "";
      const changed = b.tasks.filter((t) => t.done && t.changed && dayOf(t.changed) === today).length;
      if (changed) done.push({ id: "board", icon: "kanban", text: `${least}${plural(changed, "task")} in ${b.doneName}, changed today`, open: { app: BOARD, view: "main" } });
      const due = dueOf(b.tasks, today);
      for (const t of due.slice(0, TASK_LINES)) open.push({ id: `task:${t.id}`, icon: "kanban", text: t.title, note: t.due < today ? "Overdue" : "Due today", open: { app: BOARD, view: "main", params: { task: t.id } } });
      if (due.length > TASK_LINES) open.push({ id: "tasks-more", icon: "kanban", text: `${least}${plural(due.length - TASK_LINES, "more task")} due`, open: { app: BOARD, view: "main" } });
      const later = b.tasks.filter((t) => !t.done && t.due === tomorrow), then = later.length;
      if (then) next.push({ id: "due-tomorrow", icon: "kanban", text: `${least}${plural(then, "task")} due tomorrow`, open: { app: BOARD, view: "main", ...oneOf(later, (t) => ({ task: t.id })) } });
    }
  }

  let scheduleRead = false, scheduleCut = false;
  if (usable("schedule")) {
    scheduleRead = true;
    // Schedule says when it holds more events than it read: then one may be missing, and none found is not none there.
    scheduleCut = isObj(input.schedule.out) && input.schedule.out.incomplete === true;
    const f = firstTomorrow(input.schedule.out, now);
    if (f) {
      const named = f.busy ? input.next?.items?.find((i) => i.time === f.at)?.title : undefined;
      next.unshift({ id: "first", icon: "cal", text: `${clockOf(f.at)}: ${named ?? f.title}`, ...(f.more ? { note: `${f.more} more after it` } : {}), open: { app: SCHEDULE, view: "main", ...(f.id ? { params: { eventId: f.id, day: tomorrow } } : {}) } });
    }
  }

  const sections: WrapSection[] = [
    { id: "done", title: "Finished today", lines: done, empty: "Nothing recorded as finished today." },
    { id: "open", title: "Still open", lines: open, empty: "Nothing due or waiting for you." },
  ];
  // With no Schedule and nothing due there is nothing to say about tomorrow, so the part is left out.
  if (next.length || scheduleRead) sections.push({ id: "tomorrow", title: "First on Schedule tomorrow", lines: next, empty: scheduleCut ? "No event found for tomorrow." : "Nothing on your schedule tomorrow." });
  const notes = [...failed].map(([why, apps]) => `Couldn't read ${listWords(apps)}: ${why}`);
  if (scheduleCut) notes.push("Schedule holds more events than could be read, so one may be missing here.");
  if (hidden.length) notes.push(`Hidden while someone else may be looking: ${listWords(hidden)}.`);
  return { sections, notes };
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

export interface WrapNote { /** The day it was written on. */ day: string; text: string }
export interface WrapRecord { from: number; /** The day "Done for today" was pressed. */ doneOn: string; notes: WrapNote[] }
export const emptyRecord = (): WrapRecord => ({ from: DEFAULT_HOUR, doneOn: "", notes: [] });
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export function parseRecord(v: unknown): WrapRecord {
  const r = emptyRecord();
  if (!isObj(v)) return r;
  if ((HOURS as readonly unknown[]).includes(v.from)) r.from = v.from as number;
  if (typeof v.doneOn === "string" && DAY_RE.test(v.doneOn)) r.doneOn = v.doneOn;
  for (const n of Array.isArray(v.notes) ? v.notes : []) {
    if (!isObj(n) || typeof n.day !== "string" || !DAY_RE.test(n.day)) continue;
    r.notes = withNote(r.notes, n.day, typeof n.text === "string" ? n.text : "");
  }
  return r;
}

/** The notes with the one written on `day` set to `words` (none when empty), oldest first. */
export function withNote(notes: WrapNote[], day: string, words: string): WrapNote[] {
  const t = words.replace(/\s+/g, " ").trim().slice(0, NOTE_MAX);
  const rest = notes.filter((n) => n.day !== day);
  return (t ? [...rest, { day, text: t }] : rest).sort((a, b) => a.day.localeCompare(b.day)).slice(-NOTES_KEPT);
}
/** Lines written on an earlier day: they show until ticked off. */
export const notesDue = (r: WrapRecord, now: number): WrapNote[] => { const today = dayOf(now); return r.notes.filter((n) => n.day < today); };

/** Whether the card has its hour: from `from` until midnight, local time. */
export type WrapPhase = "not-yet" | "open" | "folded";
export function phaseOf(r: WrapRecord, now: number): WrapPhase {
  if (new Date(now).getHours() < r.from) return "not-yet";
  return r.doneOn === dayOf(now) ? "folded" : "open";
}
/** "4 PM" or "16:00", as the person's own clock says it. */
export const hourWord = (h: number): string => new Date(2026, 0, 5, h).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
