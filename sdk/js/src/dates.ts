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
import { keptLine, parseKeptOpen, type KeptOpen } from "./kept";
import { isRecord } from "./protocol";

export const DATES_INTERFACE = "dates.items";
export const DATES_VERSION = "1.0.0";
export const DATES_RANGE = "^1.0.0";
/** The action id a provider answers, by convention: its own action namespace, then this. */
export const DATES_LIST_SUFFIX = ".dates.list.v1";
export const SCHEDULE_APP_ID = "dev.mini.schedule";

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
}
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

// ---------------------------------------------------------------- the consumer's side

const own = (o: Record<string, unknown>, k: string): unknown => (Object.hasOwn(o, k) ? o[k] : undefined);

/**
 * One date, or null when it cannot be used: an `id` that is not 1..128 characters as it is, a `title` that is not text, a
 * `day` that is not a real day, an `until` before the day or over a year on, a `time` that is not one, or an `open` that
 * names no view. A date half understood would stand on the wrong day, so those are dropped and never mended. Cut to one
 * line: `title`, `detail`. A length out of range is left out. Unknown fields are not copied. Never throws.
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
