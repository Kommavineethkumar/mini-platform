// "Read to here" (Labs) with the person's Focus and Schedule: what is asked of them, how the answers are read and the words for a
// time. Pure; Sitting.tsx sends the asks, each on a press, save for the one that says when a planned sitting is now. What leaves
// is the title it has here (the PDF's title and the page), a length and a time: never the file, its path or its text.
import { line, rec, SCHEDULE_APP } from "../neighbours/client";
import { sittingTitle, taskOf, type Planned, type Sitting } from "./model";

export const READER_APP = "dev.mini.reader";
export const FOCUS_START = "focus.session.start.v1";
export const OPEN_TIME = "schedule.time.open.v1", ADD_EVENT = "schedule.event.create.v1", UNDO_EVENT = "schedule.event.undo.v1", PLANNED = "schedule.about.list.v1";
export const ASKED = [FOCUS_START, OPEN_TIME, ADD_EVENT, UNDO_EVENT, PLANNED] as const;
/** All of them, or no planning: an older Schedule has only some. */
export const canPlan = (here: ReadonlySet<string>): boolean => [OPEN_TIME, ADD_EVENT, UNDO_EVENT, PLANNED].every((id) => here.has(id));
export { SCHEDULE_APP };

/** Times offered at once. */
export const OFFERED = 3;
/** The lengths Focus takes. */
const FOCUS_MIN = 10, FOCUS_MAX = 180;
export const focusMinutes = (minutes: number): number => Math.min(FOCUS_MAX, Math.max(FOCUS_MIN, Math.ceil(minutes)));
/** Time set aside, in steps of 5 minutes, never less than the reading takes. */
export const planMinutes = (minutes: number): number => Math.min(600, Math.max(5, Math.ceil(minutes / 5) * 5));

export const focusInput = (title: string, label: string, minutes: number, workspace: string) =>
  ({ title: sittingTitle(title, label), minutes: focusMinutes(minutes), expectedWorkspace: workspace });
export const openInput = (minutes: number) => ({ minutes: planMinutes(minutes), limit: OFFERED });

export interface Slot { stamp: string; start: number; end: number }
export function addInput(s: Pick<Sitting, "id">, title: string, label: string, slot: Slot) {
  const said = sittingTitle(title, label);
  return { title: said, date: slot.stamp.slice(0, 10), time: slot.stamp.slice(11), minutes: Math.round((slot.end - slot.start) / 60_000), about: { app: READER_APP, task: taskOf(s), title: said } };
}
export const plannedInput = (s: Pick<Sitting, "id">) => ({ app: READER_APP, tasks: [taskOf(s)] });

// ------------------------------------------------------------------ answers

const STAMP = /^(\d{4})-(\d{2})-(\d{2})T([01]\d|2[0-3]):([0-5]\d)$/;
function instant(x: unknown): number | null {
  const m = typeof x === "string" ? STAMP.exec(x) : null;
  if (!m) return null;
  const at = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]));
  return at.getMonth() === Number(m[2]) - 1 && at.getDate() === Number(m[3]) ? at.getTime() : null;
}
function slotOf(x: unknown): Slot | null {
  const { start: from, end: to } = rec(x), start = instant(from), end = instant(to);
  return start !== null && end !== null && end > start ? { stamp: from as string, start, end } : null;
}
/** The open times in Schedule's answer, or null when it gave none that can be used. */
export function readTimes(out: unknown, now: number): Slot[] | null {
  const { times, problem } = rec(out);
  if (!Array.isArray(times) || problem !== undefined) return null;
  return times.map(slotOf).filter((s): s is Slot => s !== null && s.start >= now - 60_000).slice(0, OFFERED);
}

/** The event Schedule made, or its words for why it did not. */
export function readAdded(out: unknown, slot: Slot): Planned | string {
  const { created, id, version, message } = rec(out);
  if (created !== true || typeof id !== "string" || !id) return line(message) || "That time was not added. Try again.";
  return { id, start: slot.start, end: slot.end, ...(typeof version === "number" ? { version } : {}) };
}

/**
 * When it is planned now, going by Schedule: the same object while nothing changed, one with its new time (which can no longer be
 * taken back from here), or null for one that is off the schedule. An answer that cannot be used changes nothing.
 */
export function readPlanned(out: unknown, sitting: Pick<Sitting, "id">, had: Planned, now: number): Planned | null {
  const { events, incomplete } = rec(out);
  if (!Array.isArray(events)) return had;
  const mine = events.flatMap((e) => {
    const { task, eventId } = rec(e), slot = slotOf(e);
    return slot && task === taskOf(sitting) && typeof eventId === "string" && eventId && slot.end > now ? [{ id: eventId, start: slot.start, end: slot.end }] : [];
  }).sort((a, b) => a.start - b.start);
  const found = mine.find((e) => e.id === had.id) ?? mine[0];
  if (!found) return incomplete === true ? had : null;
  return found.id === had.id && found.start === had.start && found.end === had.end ? had : found;
}

/** Focus refuses a second block; the one that runs is never touched. */
export const alreadyRunning = (e: unknown): boolean => rec(e).code === "conflict" || /already active/i.test(e instanceof Error ? e.message : "");

// ------------------------------------------------------------------ words

const hour12 = (): boolean => { try { return new Intl.DateTimeFormat(undefined, { hour: "numeric" }).resolvedOptions().hour12 ?? true; } catch { return true; } };
const plain = (s: string): string => s.replace(/[\u2009\u202f\u00a0]/g, " ");
const midnight = (at: number): number => new Date(at).setHours(0, 0, 0, 0);

/** "Today 4:30 PM", "Tomorrow 9:00 AM", "Fri 9:00 AM", or "Fri, Jan 9, 9:00 AM" a week or more away. */
export function whenWords(at: number, now: number): string {
  const away = Math.round((midnight(at) - midnight(now)) / 86_400_000);
  const clock = plain(new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", hour12: hour12() }).format(at));
  if (away === 0) return `Today ${clock}`;
  if (away === 1) return `Tomorrow ${clock}`;
  const day = new Intl.DateTimeFormat(undefined, away > 1 && away < 7 ? { weekday: "short" } : { weekday: "short", month: "short", day: "numeric" }).format(at);
  return `${plain(day)}${away > 1 && away < 7 ? "" : ","} ${clock}`;
}
