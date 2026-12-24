// "Keep it free in Schedule": a time to focus together that the person is in, as an Only me event of their own there. Pure:
// useKeepFree.ts asks Schedule, KeepFreeLine.tsx draws it.
//
// Focus writes nothing in Schedule but on a press, and only for the person themselves. The event says which plan it is for (`about`, the
// plan's tag), so Schedule can say each time what is there now: whether it was moved or deleted there is never guessed. Schedule takes an
// event back only for the app that added it, and only as it was added. What it needs for that (`version`) is all that Focus keeps.
//
// A plan that repeats has none of it: Schedule adds an event for one time only, and an event for each next time would be a dozen things to
// put right with every change.
import type { TaskPlace } from "./focusTasks";
import { placeOf, samePlace } from "./focusTasks";
import type { PlanRow, Terms } from "./focusTogether";
import { askFor, localTime } from "./nextEvent";

export const FOCUS_APP = "dev.mini.focus", SCHEDULE_APP = "dev.mini.schedule";
export const ADD_ACTION = "schedule.event.create.v1", UNDO_ACTION = "schedule.event.undo.v1", ABOUT_ACTION = "schedule.about.list.v1";
/** All of them, or nothing is offered: a Schedule without the last two could not take a time back. */
export const canKeep = (ids: ReadonlySet<string> | null): boolean => !!ids && [ADD_ACTION, UNDO_ACTION, ABOUT_ACTION].every((id) => ids.has(id));

export const KEPT_KEY = "focus.together.free.v1";
const KEPT_MAX = 20, DAY = 86_400_000;
/** An event Focus added: for which plan, where, and how to take it back. */
export interface KeptEvent { tag: string; eventId: string; /** Not known when it was still being saved: then it can be changed in Schedule only. */ version?: number; start: number; place: TaskPlace }

const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const isId = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 200;

export function parseKept(stored: unknown): KeptEvent[] {
  return (Array.isArray(stored) ? stored : []).flatMap((x): KeptEvent[] => {
    const o = rec(x), place = placeOf(o?.place);
    if (!o || !place || !isId(o.tag) || !isId(o.eventId) || typeof o.start !== "number" || !Number.isSafeInteger(o.start)) return [];
    return [{ tag: o.tag, eventId: o.eventId, start: o.start, place, ...(typeof o.version === "number" && Number.isSafeInteger(o.version) ? { version: o.version } : {}) }];
  }).slice(-KEPT_MAX);
}
/** With one more, and without those whose day has passed. */
export const withKept = (all: readonly KeptEvent[], one: KeptEvent, now: number): KeptEvent[] => [...all.filter((k) => k.eventId !== one.eventId && now - k.start < 2 * DAY), one].slice(-KEPT_MAX);
export const withoutKept = (all: KeptEvent[], gone: (k: KeptEvent) => boolean): KeptEvent[] => (all.some(gone) ? all.filter((k) => !gone(k)) : all);

/** An event for one of the plans, as Schedule has it now. */
export interface FreeEvent { tag: string; eventId: string; start: number; end: number }
export function freeEvents(answer: unknown): FreeEvent[] | null {
  const o = rec(answer);
  if (!Array.isArray(o?.events)) return null;
  return o.events.flatMap((x): FreeEvent[] => {
    const e = rec(x), start = localTime(e?.start), end = localTime(e?.end);
    return e && isId(e.task) && isId(e.eventId) && start !== null && end !== null && end > start ? [{ tag: e.task, eventId: e.eventId, start, end }] : [];
  });
}

export const eventTitle = (words: string): string => words || "Focus together";
const two = (n: number) => String(n).padStart(2, "0");
export function eventInput(tag: string, p: Terms) {
  const title = eventTitle(p.words), d = new Date(p.start);
  return { title, date: askFor(p.start).from, time: `${two(d.getHours())}:${two(d.getMinutes())}`, minutes: p.minutes, about: { app: FOCUS_APP, task: tag, title } };
}

/** What a line says of its plan: nothing is in Schedule for it, it is there as it is, or it is there at another time. */
export type FreeState = { is: "none" } | { is: "kept"; event: FreeEvent } | { is: "elsewhere"; event: FreeEvent };
export function freeState(row: Pick<PlanRow, "tag" | "start" | "end">, events: readonly FreeEvent[]): FreeState {
  const mine = events.filter((e) => e.tag === row.tag), same = mine.find((e) => e.start === row.start && e.end === row.end);
  return same ? { is: "kept", event: same } : mine[0] ? { is: "elsewhere", event: mine[0] } : { is: "none" };
}

/** Events for plans the person is not in any more, still to begin. Only once it is known which plans there are. */
export const leftOver = (events: readonly FreeEvent[], kept: readonly KeptEvent[], rows: readonly PlanRow[], place: TaskPlace | undefined, now: number): FreeEvent[] =>
  events.filter((e) => e.start > now && !rows.some((r) => r.me && r.tag === e.tag) && kept.some((k) => k.eventId === e.eventId && samePlace(k.place, place)));

/** Why Schedule did not do it, after what was not done. `not` is a whole sentence without its full stop. */
export function notDone(not: string, e: unknown): string {
  const o = rec(e) ?? {}, code = String(o.code);
  if (code === "request_denied") return `${not}. You did not allow it.`;
  if (code === "request_expired") return `${not}. The request was not answered in time.`;
  if (code === "denied_by_rule") return `${not}. A rule in Mini does not let Focus change your Schedule.`;
  if (code === "capability_not_granted" || code === "capability_not_declared") return `${not}. Focus is not allowed to use other apps. You can change that in Settings.`;
  // An error's own text names the action by its id. What Schedule answers with (`{ message }` alone) is meant to be read.
  const said = o.code === undefined && !(e instanceof Error) && typeof o.message === "string" ? [...o.message.replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim()].slice(0, 200).join("") : "";
  return said ? `${not}. ${said}` : `${not}. Schedule did not answer. Look there before you try again.`;
}
