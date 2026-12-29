// `dates.items` v1 (docs/INTEGRATION.md "dates.items", developer/dates-items.md): how an app offers the days it knows, a
// trip, a bill, a chore, so Schedule can show them beside the person's events. Like `kept.items` it is an ACTION-based
// interface: the provider answers one read-only worker action, `<ns>.dates.list.v1`, with no window open, and the consumer
// calls it through the dispatcher (`actions.invoke`), so the provider's own rules apply. Schedule keeps nothing of it.
//
//   // a provider's worker
//   async "trips.dates.list.v1"(input, ctx) {
//     if (!mayReadDates(ctx.actor, ctx.task)) throw datesRefused();
//     const range = parseDatesInput(input);          // throws a plain sentence when it is not a range
//     return { dates: datesInRange(all, range) };
//   }
//
//   // the consumer (Schedule)
//   const providers = findDatesProviders(await mini.cap("actions.invoke", "list", {}), { exclude: mini.app.id });
//   const answer = parseDatesList(await mini.call(providers[0].list, { from, to }));   // never throws; null = nonsense
//
// Everything here is pure (no SDK, no DOM, no Intl), so a worker, a view and the tests share one copy. The parsers are the
// boundary (INTEGRATION rule 4): they keep only what the spec names, drop what cannot be trusted and cap every count.
import * as MINI from "@mini/types/appIds";
import { recordOfKey } from "@mini/types/recordLinks";
import { keptLine, parseKeptOpen, type KeptOpen } from "./kept";
import { isRecord } from "./protocol";

export const DATES_INTERFACE = "dates.items";
export const DATES_VERSION = "1.0.0";
export const DATES_RANGE = "^1.0.0";
/** The action id a provider answers, by convention: its own action namespace, then this. */
export const DATES_LIST_SUFFIX = ".dates.list.v1";
export const SCHEDULE_APP_ID = MINI.schedule;

export const DATES_LIMITS = {
  /** Dates in one answer. */
  dates: 300,
  id: 128, title: 120, detail: 120,
  /** The longest range one ask may name, and the longest one date may run, in days. */
  rangeDays: 400, spanDays: 366,
  /** A timed one lasts at least this long, and at most a day, in minutes. */
  minMinutes: 5, maxMinutes: 1440,
} as const;

/** One day, or a few in a row, that an app knows. */
export interface DateItem {
  /** Stable, the provider's own id for this one date: a bill's payment on the 5th is another than its payment next month. */
  id: string;
  /** Plain text, one line, at most 120 characters. */
  title: string;
  /** The local day, `YYYY-MM-DD`; the first one when it runs over several. */
  day: string;
  /** The last day, included. Left out for a single day. */
  until?: string;
  /** Local time, `HH:mm`. Left out for a whole day. Never together with `until`. */
  time?: string;
  /** How long a timed one lasts. Left out: 30. */
  minutes?: number;
  /** A few more words: "Paid from the joint account". One line, at most 120 characters. */
  detail?: string;
  /** Where a press opens it, in the PROVIDER's own app. */
  open: KeptOpen;
  /** It is the asker's own to do: their name is on it. In a team's workspace Home lists only those ("Your work across workspaces"). */
  yours?: true;
  /** Left out: nothing can be ticked off from outside. */
  done?: DateDone | DateRecordDone;
  /** Left out: it stands where the app put it. */
  move?: DateMove;
}
/**
 * How a person ticks this date off without opening the app: a chore that was done, a bill that was paid. `action` is one of the
 * provider's OWN actions, declared `sideEffect: "local"` and answered by its worker; Schedule runs no other. When its answer has
 * `undo: { action, input }`, one of the same kind, Schedule offers Undo.
 */
export interface DateDone {
  /** The button: "Mark done", "Mark paid". At most 40 characters. */
  label: string;
  /** What it did, for the message after it: "Marked done". At most 40 characters. */
  said: string;
  action: string;
  input?: Record<string, unknown>;
}
/**
 * A record a made app shares with its team is not changed by the app but by Mini's window, as the person looking at it: the date names
 * the record (`record:<table>:<id>`) and what to set, and no action. Only an app that shares that table is taken at its word
 * (docs/design/made-app-links.md).
 */
export interface DateRecordDone { label: string; said: string; record: string; set: Record<string, string | boolean> }
/**
 * How this date is put on another day from Schedule: `day` and `until` are the names of the record's own fields, and `timed` says that
 * they hold a time as well; `clock` that `until` holds the time alone, `HH:mm`. With `record`, a team's record; with `action`, one of the provider's own, as in `done`, given `input` and
 * the fields.
 */
export type DateMove = { day: string; until?: string; timed?: true; clock?: true } & ({ record: string } | { action: string; input?: Record<string, unknown> });
export interface DatesInput { from: string; to: string }
export interface DatesList {
  dates: DateItem[];
  /** A name from ui/kit/src/icons.ts, for all of them. Left out: a calendar. */
  icon?: string;
}
/** The action a provider declares, for worker typing. */
export type DatesActions<NS extends string> = { [K in `${NS}.dates.list.v1`]: { input: DatesInput; output: DatesList } };

// ---------------------------------------------------------------- days

const DAY = 86_400_000;
const DAY_KEY = /^(\d{4})-(\d{2})-(\d{2})$/;
/** Days since 1970 of a `YYYY-MM-DD` that is a real day, else null. No time zone comes into it. */
export function dayNumber(v: unknown): number | null {
  const m = typeof v === "string" ? DAY_KEY.exec(v) : null;
  if (!m) return null;
  const at = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return new Date(at).toISOString().slice(0, 10) === v ? at / DAY : null;
}

/**
 * `tzOffsetMinutes` for a daily entry in Mini's schedule: the distance from UTC there will be the next time the clock here says `time`
 * (`HH:MM`). The host keeps a fixed distance, so with today's an entry rings an hour late on the day the clocks go forward. Set the
 * entry again after each run and whenever the app opens, and let a run that comes before its time say nothing: right after today's
 * time on the day before the clocks go back, today's distance stays, since the next one would ring a second time today.
 */
export function nextOffsetMinutes(time: string, now = Date.now()): number {
  const from = new Date(now), hour = Number(time.slice(0, 2)), at = (days: number) => new Date(from.getFullYear(), from.getMonth(), from.getDate() + days, hour, Number(time.slice(3)));
  const today = at(0), next = today.getTime() > now ? today : at(1);
  if (next.getTime() - DAY > now) return 0 - from.getTimezoneOffset();
  // A time the clocks jump over comes later on the clock that day, by the distance from before the jump.
  return 0 - (next.getHours() === hour ? next : new Date(next.getTime() - 3_600_000)).getTimezoneOffset();
}

// ---------------------------------------------------------------- the consumer's side

const own = (o: Record<string, unknown>, k: string): unknown => (Object.hasOwn(o, k) ? o[k] : undefined);

const ACTION_ID = /^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)+\.v\d{1,3}$/;
/** An action to run, `{ action, input? }`, with an input that is plain data and not too big. Null when it is not one. Never throws. */
export function parseAct(raw: unknown): { action: string; input?: Record<string, unknown> } | null {
  if (!isRecord(raw)) return null;
  const action = own(raw, "action"), input = own(raw, "input");
  if (typeof action !== "string" || action.length > 128 || !ACTION_ID.test(action)) return null;
  if (input === undefined || input === null) return { action };
  const params = parseKeptOpen({ view: "main", params: input })?.params;
  return params ? { action, input: params } : null;
}
const FIELD = /^[A-Za-z]\w{0,39}$/;
/** The record of a team that a date is about, or null. */
const recordIn = (raw: Record<string, unknown>): string | null => { const key = own(raw, "record"); return typeof key === "string" && recordOfKey(key) ? key : null; };
function parseDateDone(raw: unknown): DateDone | DateRecordDone | null {
  if (!isRecord(raw)) return null;
  const label = keptLine(own(raw, "label"), 40), said = keptLine(own(raw, "said"), 40), record = recordIn(raw), set = own(raw, "set");
  if (!label || !said) return null;
  if (record) {
    const to = isRecord(set) ? Object.entries(set).filter((e): e is [string, string | boolean] => FIELD.test(e[0]) && (typeof e[1] === "boolean" || keptLine(e[1], 120) === e[1])) : [];
    return to.length === 1 ? { label, said, record, set: Object.fromEntries(to) } : null;
  }
  const act = parseAct(raw);
  return act && { label, said, ...act };
}
function parseDateMove(raw: unknown): DateMove | null {
  if (!isRecord(raw)) return null;
  const day = own(raw, "day"), until = own(raw, "until"), record = recordIn(raw), by = record ? { record } : parseAct(raw);
  return typeof day === "string" && FIELD.test(day) && by ? { ...by, day, ...(typeof until === "string" && FIELD.test(until) && until !== day ? { until } : {}), ...(own(raw, "timed") === true ? { timed: true as const, ...(own(raw, "clock") === true ? { clock: true as const } : {}) } : {}) } : null;
}
/** `HH:mm`, `minutes` later: the end of a timed one that stays on its day. Null when it would not. */
const laterOn = (time: string, minutes: number): string | null => { const at = Number(time.slice(0, 2)) * 60 + Number(time.slice(3)) + minutes; return at < 1440 ? `${String(Math.floor(at / 60)).padStart(2, "0")}:${String(at % 60).padStart(2, "0")}` : null; };
/**
 * What to set to put a date on another day, or at another time: the record's fields, by name. What it runs over moves along. Null: it
 * can't stand there, or it is there already.
 */
export function movedTo(it: Pick<DateItem, "day" | "until" | "time" | "minutes" | "move">, to: { day: string; time?: string; minutes?: number }): Record<string, string> | null {
  const m = it.move, was = dayNumber(it.day), now = dayNumber(to.day);
  if (!m || was === null || now === null) return null;
  const time = m.timed ? to.time ?? it.time ?? "09:00" : "", minutes = to.minutes ?? it.minutes ?? 0;
  const last = it.until ? new Date((dayNumber(it.until) ?? was) * DAY + (now - was) * DAY).toISOString().slice(0, 10) : to.day;
  const start = m.timed ? `${to.day}T${time}` : to.day;
  if (now === was && (!m.timed || time === it.time) && (to.minutes ?? it.minutes) === it.minutes) return null;
  if (!m.until) return { [m.day]: start };
  // The time a timed one over several days ends at is not known here: the app gives no move for one.
  if (m.timed && it.until) return null;
  const end = m.timed ? laterOn(time, minutes) : last;
  return end === null ? null : { [m.day]: start, [m.until]: m.timed && !m.clock ? `${to.day}T${end}` : end };
}

/** What the record's fields say while a date stands where it is, by name: to change it only if nobody has since, and to put it back. */
export function standsAt(it: Pick<DateItem, "day" | "until" | "time" | "minutes" | "move">): Record<string, string> | null {
  const m = it.move;
  if (!m) return null;
  if (!m.timed || !it.time) return { [m.day]: it.day, ...(m.until && it.until && !m.timed ? { [m.until]: it.until } : {}) };
  const end = m.until && it.minutes ? laterOn(it.time, it.minutes) : null;
  return { [m.day]: `${it.day}T${it.time}`, ...(m.until && end ? { [m.until]: m.clock ? end : `${it.day}T${end}` } : {}) };
}

/**
 * One date, or null when it cannot be used: an `id` that is not 1..128 characters as it is, a `title` that is not text, a
 * `day` that is not a real day, an `until` before the day or over a year on, a `time` that is not one, or an `open` that
 * names no view. A date half understood would stand on the wrong day, so those are dropped and never mended. Cut to one
 * line: `title`, `detail`. A length out of range, or a `done` that is not one, is left out. Unknown fields are not copied. Never throws.
 */
export function parseDateItem(raw: unknown): DateItem | null {
  try {
    if (!isRecord(raw)) return null;
    const id = own(raw, "id"), title = keptLine(own(raw, "title"), DATES_LIMITS.title), open = parseKeptOpen(own(raw, "open"));
    if (typeof id !== "string" || id.length > DATES_LIMITS.id || keptLine(id, DATES_LIMITS.id) !== id || !title || !open) return null;
    const day = own(raw, "day"), first = dayNumber(day);
    if (first === null) return null;
    const out: DateItem = { id, title, day: day as string, open };
    const until = own(raw, "until"), time = own(raw, "time");
    if (until !== undefined && until !== null) {
      const last = dayNumber(until);
      if (last === null || last < first || last - first >= DATES_LIMITS.spanDays) return null;
      if (last > first) out.until = until as string;
    }
    if (time !== undefined && time !== null) {
      if (typeof time !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time) || out.until) return null;
      out.time = time;
      const minutes = own(raw, "minutes");
      if (typeof minutes === "number" && Number.isInteger(minutes) && minutes >= DATES_LIMITS.minMinutes && minutes <= DATES_LIMITS.maxMinutes) out.minutes = minutes;
    }
    const detail = keptLine(own(raw, "detail"), DATES_LIMITS.detail);
    if (detail) out.detail = detail;
    if (own(raw, "yours") === true) out.yours = true;
    const done = parseDateDone(own(raw, "done"));
    if (done) out.done = done;
    const move = parseDateMove(own(raw, "move"));
    if (move) out.move = move;
    return out;
  } catch {
    return null;
  }
}

/**
 * A `<ns>.dates.list.v1` answer with at most 300 usable dates, or null when it is not one (no `dates` array). A repeated id
 * is dropped, the first wins. Only so many entries are looked at, however long the answer is. An `icon` that is not a plain
 * icon name is left out. Never throws.
 */
export function parseDatesList(raw: unknown): DatesList | null {
  if (!isRecord(raw)) return null;
  const list = own(raw, "dates");
  if (!Array.isArray(list)) return null;
  const out = new Map<string, DateItem>();
  for (const x of list.slice(0, DATES_LIMITS.dates * 2)) {
    const d = parseDateItem(x);
    if (d && !out.has(d.id)) out.set(d.id, d);
    if (out.size === DATES_LIMITS.dates) break;
  }
  const icon = own(raw, "icon");
  return { dates: [...out.values()], ...(typeof icon === "string" && /^[a-z0-9-]{1,40}$/.test(icon) ? { icon } : {}) };
}

export interface DatesProvider { appId: string; appName: string; /** `<ns>.dates.list.v1` */ list: string }

const DATES_ACTION = /^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)*\.dates\.list\.v1$/;
const APP_ID = /^[a-z0-9][a-z0-9.-]{1,99}$/;

/**
 * The apps that offer dates, from the action catalogue (`actions.invoke` op `list`): enabled apps with a
 * `<ns>.dates.list.v1` that is read-only and answered by their worker. An app absent or switched off is simply not there.
 * An app with more than one uses the first in sort order. By app name, then id. Never throws.
 */
export function findDatesProviders(catalog: unknown, opts: { exclude?: string } = {}): DatesProvider[] {
  const list = Array.isArray(catalog) ? catalog : isRecord(catalog) && Array.isArray(catalog.actions) ? catalog.actions : [];
  const found = new Map<string, DatesProvider>();
  for (const a of list.slice(0, 5000)) {
    if (!isRecord(a) || typeof a.appId !== "string" || !APP_ID.test(a.appId) || a.appId === opts.exclude) continue;
    if (typeof a.id !== "string" || !DATES_ACTION.test(a.id) || a.sideEffect !== "none" || a.handler !== "worker") continue;
    const had = found.get(a.appId);
    if (!had || a.id < had.list) found.set(a.appId, { appId: a.appId, appName: keptLine(a.appName, 60) ?? a.appId, list: a.id });
  }
  return [...found.values()].sort((a, b) => a.appName.localeCompare(b.appName) || (a.appId < b.appId ? -1 : 1));
}

/**
 * What Schedule may run of an app to tick one of its dates off, by action id: the app's own actions that change its own data and
 * that its worker answers. Never one that deletes, sends or costs something, and never another app's, whatever an answer names.
 */
export function ownActs(catalog: unknown, appId: string): Set<string> {
  const list = Array.isArray(catalog) ? catalog : isRecord(catalog) && Array.isArray(catalog.actions) ? catalog.actions : [];
  return new Set(list.slice(0, 5000).flatMap((a) => (isRecord(a) && a.appId === appId && typeof a.id === "string" && a.sideEffect === "local" && a.handler === "worker" ? [a.id] : [])));
}

// ---------------------------------------------------------------- the provider's side

const refusal = (message: string, code: string) => Object.assign(new Error(message), { code });

/**
 * Whether the host-verified caller may read an app's dates: Schedule itself, or the person. Not another app, and not an
 * assistant, not even one working for either (`task`): what it may read of an app is what that app's own actions give it.
 */
export function mayReadDates(actor: { kind?: string; appId?: string | undefined } | undefined, task: unknown): boolean {
  if (typeof task === "string" && task) return false;
  return actor?.kind === "user" || (actor?.kind === "app" && actor.appId === SCHEDULE_APP_ID);
}
export const datesRefused = () => refusal("These dates are only for the person and their Schedule.", "forbidden");

/** The range an ask names: two real days in order, at most 400 days. Throws a plain sentence otherwise. */
export function parseDatesInput(raw: unknown): DatesInput {
  const o = isRecord(raw) ? raw : {}, first = dayNumber(o.from), last = dayNumber(o.to);
  if (first === null || last === null || last < first || last - first >= DATES_LIMITS.rangeDays) {
    throw refusal(`Give from and to as days (YYYY-MM-DD), at most ${DATES_LIMITS.rangeDays} days in all.`, "invalid_input");
  }
  return { from: o.from as string, to: o.to as string };
}

/** The dates that touch the range, soonest first, at most as many as one answer holds. */
export function datesInRange(dates: readonly DateItem[], { from, to }: DatesInput): DateItem[] {
  return dates.filter((d) => d.day <= to && (d.until ?? d.day) >= from)
    .sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : (a.time ?? "") < (b.time ?? "") ? -1 : (a.time ?? "") > (b.time ?? "") ? 1 : a.title.localeCompare(b.title)))
    .slice(0, DATES_LIMITS.dates);
}
