// When a runbook (runbook.ts) is going to be done: one plan for each person, in the room beside the ticks, and what Schedule is asked
// about the event that person made for it. Pure; onSchedule.ts asks. A plan is what its writer told the team. Schedule is another
// app with its own yes, so an event that was moved or deleted there changes no plan by itself.
import { isRec, plainName, readAt } from "./commandShare";
import { bookId, isBookKey } from "./runbook";

const HOUR = 3_600_000, DAY = 24 * HOUR;
/** A plan can be this far ahead, as in Schedule. */
export const PLAN_AHEAD = 366 * DAY;
/** How long one that is past, for a runbook nobody went through since, still says so. */
export const PLAN_KEPT = 7 * DAY;

/** `when`: a moment, so everyone reads it on their own clock. */
export interface Plan { v: 1; kind: "plan"; by: string; at: number; when: number }

export function readPlan(v: unknown): Plan | null {
  if (!isRec(v) || v.v !== 1 || v.kind !== "plan") return null;
  const at = readAt(v.at), when = readAt(v.when);
  return at && when && Number.isInteger(when) && when > at - DAY && when < at + PLAN_AHEAD + DAY ? { v: 1, kind: "plan", by: plainName(v.by), at, when } : null;
}

/** One for each person and runbook, so two who plan it never write over each other. */
export const planKey = (book: string, me: string) => `d~${bookId(book)}~${me}`;

// ---- the list

/** One planned within this long is looked for first. */
export const PLAN_SOON = DAY;
/** The plan that comes next. `plans`: the soonest first. */
export const nextPlan = <P extends { when: number }>(plans: readonly P[], now: number): P | undefined => plans.find((p) => p.when > now);
/** Those planned within the next day first, the soonest at the top; the others stay in the order they are in. */
export function soonFirst<B extends { plans: readonly { when: number }[] }>(books: readonly B[], now: number): B[] {
  const soon = books.flatMap((b) => { const p = nextPlan(b.plans, now); return p && p.when - now <= PLAN_SOON ? [{ b, when: p.when }] : []; }), first = new Set(soon.map((s) => s.b));
  return [...soon.sort((x, y) => x.when - y.when).map((s) => s.b), ...books.filter((b) => !first.has(b))];
}

// ---- the two fields, on this device's clock

const two = (n: number) => String(n).padStart(2, "0");
export const dayField = (ms: number): string => { const d = new Date(ms); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; };
export const timeField = (ms: number): string => { const d = new Date(ms); return `${two(d.getHours())}:${two(d.getMinutes())}`; };
export const nextHour = (now: number): number => new Date(now).setMinutes(60, 0, 0);

/** The moment they name, or why it cannot be planned then. */
export function momentOf(day: string, time: string, now: number): { when: number } | { problem: string } {
  const when = /^\d{4}-\d{2}-\d{2}$/.test(day) && /^\d{2}:\d{2}$/.test(time) ? new Date(`${day}T${time}`).getTime() : Number.NaN;
  if (Number.isNaN(when)) return { problem: "Pick a day and a time." };
  if (timeField(when) !== time || dayField(when) !== day) return { problem: "The clocks change then, so that time does not exist. Pick another." };
  if (when <= now) return { problem: "That time has passed. Pick one that is still ahead." };
  return when - now > PLAN_AHEAD ? { problem: "Pick a day within the next year." } : { when };
}

// ---- Schedule

export const APP = "dev.mini.terminal";
/** Answers which events were made from something of the app that asks. */
export const ORIGIN_EVENTS = "schedule.origin.events.v1";
/** An id without what this device puts before it. */
const bare = (id: string | undefined): string => (id ?? "").slice((id ?? "").lastIndexOf("/") + 1);

/**
 * All that Schedule's form is filled in with: the runbook's name, the time, and where it is. Its action that adds an event is for the
 * commands of runtime/plan.ts: there Schedule says "command" of anything from Terminal, and its press does not say which project.
 */
export const eventFor = (book: { key: string; title: string }, when: number, project: string | undefined) => ({
  intent: "create.event" as const, data: { title: book.title, start: when, back: { view: "main", params: { runbook: book.key, project: bare(project) } } },
});
/** The runbook that an event leads back to. `here`: it is in the workspace or project that is open. */
export function wayBack(params: unknown, project: string | undefined): { key: string; here: boolean } | null {
  if (!isRec(params) || typeof params.runbook !== "string" || params.runbook.length > 200) return null;
  return isBookKey(params.runbook, params.runbook.split("~").slice(2).join("~")) ? { key: params.runbook, here: params.project === bare(project) } : null;
}

/** The ways back that were followed, `[pane, runbook]`, the newest first. */
export const readFollowed = (v: unknown): [string, string][] => (Array.isArray(v) ? v.filter((x): x is [string, string] => Array.isArray(x) && x.length === 2 && x.every((y) => typeof y === "string" && y.length <= 200)) : []);

export interface PlannedEvent { id: string; start: number }
/** The event for the plan at `when`: the one at that very time, else the next. None is null, and undefined is not known. */
export function eventOf(answer: unknown, key: string, when: number): PlannedEvent | null | undefined {
  if (!isRec(answer) || !Array.isArray(answer.events)) return undefined;
  const events = answer.events.flatMap((e: unknown): PlannedEvent[] => (isRec(e) && isRec(e.params) && e.params.runbook === key && typeof e.id === "string" && e.id && readAt(e.start) ? [{ id: e.id, start: readAt(e.start) }] : []));
  return events.find((e) => e.start === when) ?? events.sort((a, b) => a.start - b.start)[0] ?? (answer.incomplete === true ? undefined : null);
}

// ---- words

/** "today, 3:00 PM", "Thu, Dec 31, 3:00 PM", with the year only when it is another one. */
export function whenWords(ms: number, now: number): string {
  const d = new Date(ms), n = new Date(now), away = Math.round((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - Date.UTC(n.getFullYear(), n.getMonth(), n.getDate())) / DAY);
  const day = away === 0 ? "today" : away === 1 ? "tomorrow" : away === -1 ? "yesterday"
    : d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", ...(d.getFullYear() === n.getFullYear() ? {} : { year: "numeric" }) });
  return `${day}, ${d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`;
}
