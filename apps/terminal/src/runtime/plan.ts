// Labs: A time to run a command later. The plan (command, folder, when) stays in Terminal; Schedule gets one Only me event that says
// what it is for (`about`), and a press on that event opens Terminal with the plan's id. Pure: what is asked, how the answers are
// read, what may be planned, and the words. useRunTime.tsx sends the asks and PlanDialogs.tsx draws them.
import { secretsIn } from "../commandShare";
import { fileName } from "../paths";
import { MISLEADS, hasControl, keepableCommand } from "../setups";

export const TERMINAL_APP = "dev.mini.terminal";
export const SCHEDULE_APP = "dev.mini.schedule";
export const OPEN_TIME = "schedule.time.open.v1";
export const ADD_EVENT = "schedule.event.create.v1";
export const UNDO_EVENT = "schedule.event.undo.v1";
export const PLANNED = "schedule.about.list.v1";
const NEEDED = [OPEN_TIME, ADD_EVENT, UNDO_EVENT, PLANNED];

export const PLANS_KEY = "runtime/plans/v1";
export const PLANS_KEPT = 50;
const COMMAND_MAX = 1000;
const FOLDER_MAX = 1024;
const TITLE_MAX = 120;
const MIN = 60_000;

export interface Plan {
  id: string;
  command: string;
  /** "" is the folder a new terminal opens in. */
  cwd: string;
  /** When it was planned for. Schedule knows better once the event was moved. */
  start: number;
  minutes: number;
  /** The event, once Schedule said which it is; with `version` it can still be taken back. */
  eventId?: string;
  version?: number;
  /** The press on the event that was answered last (its `at`), so a window that comes back does not answer it again. */
  opened?: number;
}

const rec = (x: unknown): Record<string, unknown> => (typeof x === "object" && x !== null && !Array.isArray(x) ? x as Record<string, unknown> : {});
const num = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

/** Newest first. What storage holds is checked again: a command that may not be planned is not read back either. */
export function readPlans(raw: unknown): Plan[] {
  return (Array.isArray(raw) ? raw : []).flatMap((x): Plan[] => {
    const o = rec(x);
    if (typeof o.id !== "string" || !o.id || typeof o.command !== "string" || !plannable(o.command) || !num(o.start) || !num(o.minutes)) return [];
    return [{
      id: o.id, command: o.command.trim(), cwd: typeof o.cwd === "string" && o.cwd.length <= FOLDER_MAX && !hasControl(o.cwd) ? o.cwd : "", start: o.start, minutes: o.minutes,
      ...(typeof o.eventId === "string" ? { eventId: o.eventId } : {}), ...(num(o.version) ? { version: o.version } : {}), ...(num(o.opened) ? { opened: o.opened } : {}),
    }];
  }).slice(0, PLANS_KEPT);
}

export const withPlan = (list: readonly Plan[], p: Plan): Plan[] => [p, ...list.filter((x) => x.id !== p.id)].slice(0, PLANS_KEPT);

/** Why this can't be planned, or null when it can. An empty line has no words: the button waits. */
export function refusal(raw: string): string | null {
  const s = raw.trim();
  if (!s) return null;
  if (s.length > COMMAND_MAX) return "This command is too long to plan.";
  if (hasControl(s) || MISLEADS.test(s)) return "Only one line of plain text can be planned.";
  return keepableCommand(s) && secretsIn(s, "") === 0 ? null : "This looks like it holds a password or a key, so it can't be planned. Take that part out first.";
}
export const plannable = (raw: string | null | undefined): raw is string => !!raw?.trim() && refusal(raw) === null;

export const folderWords = (cwd: string): string => (cwd ? fileName(cwd) || cwd : "Default folder");

// ------------------------------------------------------------------ Schedule

/** Whether this Schedule can do it all, from the host's list of actions. */
export function canPlan(listing: unknown): boolean {
  const { actions } = rec(listing);
  const here = new Set((Array.isArray(actions) ? actions : []).map((a) => rec(a).id));
  return NEEDED.every((id) => here.has(id));
}

const STAMP = /^(\d{4})-(\d{2})-(\d{2})T([01]\d|2[0-3]):([0-5]\d)$/;
/** A local time as Schedule writes it, `YYYY-MM-DDTHH:mm`; null when there is no such time. */
export function instant(x: unknown): number | null {
  const m = typeof x === "string" ? STAMP.exec(x) : null;
  if (!m) return null;
  const at = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]));
  return at.getMonth() === Number(m[2]) - 1 && at.getDate() === Number(m[3]) && at.getHours() === Number(m[4]) ? at.getTime() : null;
}
const two = (n: number) => String(n).padStart(2, "0");
export const dayOf = (at: number): string => { const d = new Date(at); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; };
export const timeOf = (at: number): string => { const d = new Date(at); return `${two(d.getHours())}:${two(d.getMinutes())}`; };

/** The open times in Schedule's answer; null when it gave none that can be used. */
export function readTimes(out: unknown, now: number): { times: number[]; incomplete: boolean } | null {
  const { times, problem, incomplete } = rec(out);
  if (!Array.isArray(times) || problem !== undefined) return null;
  return { times: times.map((t) => instant(rec(t).start)).filter((t): t is number => t !== null && t >= now - MIN), incomplete: incomplete === true };
}

export interface OnSchedule { /** Plan id to when its event starts now. */ at: Map<string, number>; /** Every coming event was looked at, so one that is not here is not there. */ whole: boolean }
export function readOnSchedule(out: unknown): OnSchedule | null {
  const { events, incomplete } = rec(out);
  if (!Array.isArray(events)) return null;
  const at = new Map<string, number>();
  for (const e of events) {
    const { task, start } = rec(e), when = instant(start);
    if (typeof task === "string" && when !== null && !at.has(task)) at.set(task, when);
  }
  return { at, whole: incomplete !== true };
}

const eventTitle = (command: string): string => {
  const s = `Run ${command}`;
  return s.length > TITLE_MAX ? `${s.slice(0, TITLE_MAX - 1).replace(/[\ud800-\udbff]$/, "")}…` : s;
};

/** What Schedule gets: the command as the title, and the folder's name, never its path. */
export function eventInput(p: Plan): Record<string, unknown> {
  const title = eventTitle(p.command);
  return {
    title, date: dayOf(p.start), time: timeOf(p.start), minutes: p.minutes, about: { app: TERMINAL_APP, task: p.id, title },
    ...(p.cwd ? { notes: `In the folder ${folderWords(p.cwd)}.` } : {}),
  };
}

/** Schedule, on that day. `at` keeps a window that comes back from asking again. */
export const openDay = (start: number, now: number) => ({ app: SCHEDULE_APP, view: "main", params: { day: dayOf(start), at: now } });

// ------------------------------------------------------------------ how long, and when

export const LENGTHS = [5, 15, 30, 60];
/** The longest open time Schedule looks for: a working day. */
const LONGEST = 600;
export const roundedUp = (ms: number): number => Math.min(LONGEST, Math.max(5, Math.ceil(ms / MIN / 5) * 5));
export const lengthWords = (minutes: number): string => (minutes < 60 ? `${minutes} min` : minutes % 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${minutes / 60} h`);

const hour12 = (): boolean => { try { return new Intl.DateTimeFormat(undefined, { hour: "numeric" }).resolvedOptions().hour12 ?? true; } catch { return true; } };
export const clockWords = (at: number): string => new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", hour12: hour12() }).format(at).replace(/[\u202f\u00a0]/g, " ");
/** "Today", "Tomorrow", "Fri, Jan 9", or "Fri 9 Jan" where the day comes first. */
export function dayWords(at: number, now: number): string {
  const day = (t: number) => { const d = new Date(t); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000; };
  const away = day(at) - day(now);
  return away === 0 ? "Today" : away === 1 ? "Tomorrow" : away === -1 ? "Yesterday" : new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric" }).format(at);
}
export const whenWords = (at: number, now: number): string => `${dayWords(at, now)}, ${clockWords(at)}`;
/** "Planned for today, 4:30 PM". */
export const plannedWords = (at: number, now: number): string => `Planned for ${whenWords(at, now).replace(/^To/, "to")}`;

/** The plans to list, soonest first: those still to come, and today's and yesterday's, which may still be wanted. */
export function listed(plans: readonly Plan[], on: OnSchedule | null, now: number): Plan[] {
  const midnight = new Date(now);
  midnight.setHours(0, 0, 0, 0);
  const since = midnight.getTime() - 24 * 60 * MIN;
  return plans.map((p) => ({ ...p, start: on?.at.get(p.id) ?? p.start })).filter((p) => p.start >= since).sort((a, b) => a.start - b.start);
}
/** Its event was still to come, and Schedule, which looked at every one, does not have it. */
export const takenOff = (p: Plan, on: OnSchedule | null, now: number): boolean => !!on?.whole && p.start > now && !on.at.has(p.id);
