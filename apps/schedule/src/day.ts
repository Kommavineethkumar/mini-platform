// The person's day for Mini's own screens (the action schedule.day.v1): the events of a few days with their titles, so that
// Focus, Capital, Check-ins and the Dashboard can say "Dentist at 11:00" instead of "something on your schedule". Pure.
//
// The titles of Only me events leave Schedule here, so the answer goes only to the apps named below, as the host says who
// asks: never to another app, an assistant (its own or one working through one of these apps), a guest, or a command.
// `schedule.events.list.v1` stays what every other app and Chat read. Nothing but the title, the times and the kind is
// given, and with the setting off an Only me event is a busy block here as well.
import { listEvents, type AgentEvent, type AgentKept } from "./agentEvents";
import type { Asker } from "./about";
import type { KeptTime } from "./kept";
import { labsOf } from "./labs";
import { isPlanned } from "./landedOn";
import type { Stored } from "./model";
import { mayMove } from "./restOfDay";

export const DAY_ACTION = "schedule.day.v1";

/** The apps that show the day on this device, to the person alone. */
export const DAY_APPS: readonly string[] = ["dev.mini.focus", "dev.mini.capital", "dev.mini.dashboard", "dev.mini.checkin"];

/** Whether the asker may have the day: one of those apps itself, with no task behind it (a task is an assistant's work). */
export const mayReadDay = (actor: Asker | undefined, task?: string): boolean =>
  !task && actor?.kind === "app" && typeof actor.appId === "string" && DAY_APPS.includes(actor.appId);

/** The setting, on unless the person turned it off. The same key is declared in manifest.json (a test checks they match). */
const TITLES_KEY = "titlesInApps";
export const showsTitles = (settings: unknown): boolean =>
  typeof settings !== "object" || settings === null || (settings as Record<string, unknown>)[TITLES_KEY] !== false;

export interface DayEntry {
  title: string;
  /** Local wall time, `YYYY-MM-DDTHH:mm`. */
  start: string;
  end: string;
  /** The day it starts on, as Schedule names it: the local one, or that of the clock a repeating event keeps (model.ts `zone`). With the id it opens this very time. */
  day: string;
  kind?: string;
  /** Whether the person hosts it or was asked to it. Left out when Schedule has not been told who the person is here. */
  mine?: boolean;
  /** An Only me event: whoever shows it to others leaves it out. */
  private?: true;
  /** An Only me event with its title kept back. */
  busy?: true;
  /** Time set aside that "Move the rest of the day" (Labs) can move. Only for Focus, and only while that is on. */
  movable?: true;
}

export interface DayList {
  events: DayEntry[];
  /** When the team keeps its time free of meetings: a good time for one's own work. Left out when it keeps none. */
  keptFree?: AgentKept[];
  from?: string;
  to?: string;
  now: string;
  truncated: boolean;
  incomplete?: true;
  problem?: string;
}

const entry = (e: AgentEvent, movable?: ReadonlySet<string>): DayEntry => ({
  title: e.title, start: e.start, end: e.end, day: e.day,
  ...(e.kind ? { kind: e.kind } : {}),
  ...(e.yours === undefined ? {} : { mine: e.yours }),
  ...(e.private ? { private: true as const } : {}),
  ...(e.busy ? { busy: true as const } : {}),
  ...(e.id !== undefined && e.private && movable?.has(e.id) ? { movable: true as const } : {}),
});

/** The one app that offers to move the rest of the day, on a block that runs into the next one. */
const MOVES_APP = "dev.mini.focus";
/** The ids of the events it may offer that for; none while the Labs switch is off, or for any other app. */
export function movableFor(stored: Stored[], actor: Asker | undefined, settings: unknown): ReadonlySet<string> | undefined {
  if (actor?.kind !== "app" || actor.appId !== MOVES_APP || !labsOf(settings).restOfDay) return undefined;
  return new Set(stored.filter((s) => s.private && isPlanned(s, false) && mayMove({ ...s, readOnly: false }, false, s.value.host)).map((s) => s.id));
}

/** The same days and limits as the list action, whose rules this rests on; each event is cut down to what is named above. */
export function dayFor(stored: Stored[], input: unknown, now: number, opts: { titles: boolean; incomplete: boolean; me?: readonly string[]; kept?: readonly KeptTime[]; movable?: ReadonlySet<string> | undefined }): DayList {
  const asked = typeof input === "object" && input !== null && !Array.isArray(input) ? (input as Record<string, unknown>) : {};
  const list = listEvents(stored, { from: asked.from, to: asked.to, limit: asked.limit }, now, { includePrivate: opts.titles, incomplete: opts.incomplete, ...(opts.me ? { me: opts.me } : {}), ...(opts.kept ? { kept: opts.kept } : {}) });
  return {
    events: list.events.map((e) => entry(e, opts.movable)),
    ...(list.keptFree ? { keptFree: list.keptFree } : {}),
    ...(list.from ? { from: list.from } : {}), ...(list.to ? { to: list.to } : {}),
    now: list.now, truncated: list.truncated,
    ...(list.incomplete ? { incomplete: true as const } : {}),
    ...(list.problem ? { problem: list.problem } : {}),
  };
}
