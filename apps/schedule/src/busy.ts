// Share when you are busy: the times of a person's Only me events, and nothing else about them, in the collab room
// "schedule-busy" beside the shared schedule. Off until the person turns it on for that workspace or project. Pure:
// BusyView.tsx opens the room and draws, the worker reads its copy for the Agent.
//
// One entry for each computer a person shares from (Only me events stay on the computer they were made on, so each knows only
// its own). There is no other record of the choice: this computer shares while its entry exists, and taking the entries away,
// from any window or computer, is turning it off everywhere. Whose entry it is comes from `by`, the person the Portal recorded.
//
// What an entry gives away is kept small: whole quarter hours, with times that touch or nearly touch made one, so that events
// one after another cannot be counted or told apart; no title, kind, place, person, note, repeat or number of events.
import { dayLabel, samePerson } from "./freeTime";
import { MINUTE, addDays, eventProblem, expandEvents, startOfDay, type Person, type Span, type Stored } from "./model";

export const BUSY_ROOM = "schedule-busy";
/** How far ahead busy times are shared. */
export const AHEAD_DAYS = 28;
const QUARTER = 15 * MINUTE;
/** Busy times with less than this between them are shared as one. */
const GAP = 30 * MINUTE;
/** The most times in one entry (about 15 KB). Beyond it the shortest gaps are closed: a busy time is never left out. */
export const SPANS_MAX = 500;
/** Schedule brings the times up to date every day it is open. Older than this, whoever reads them is told. */
export const OLD_DAYS = 3;
/** A computer's entry nobody brought up to date for this long is removed by its own person's Schedule. */
export const KEEP_DAYS = 90;
const DAY = 1440 * MINUTE;

/** The value of an entry: `[start, end]` instants, soonest first, and the instant nothing is known after. */
export interface BusyTimes { to: number; spans: [number, number][] }
/** An entry of the room as the app and the worker hold it. */
export interface BusyEntry { id: string; value: unknown; by: string; at?: number | undefined }

/** When someone is busy, as they share it. `at`: when it was last brought up to date. */
export interface SharedBusy { person: Person; spans: Span[]; to: number; at: number }

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

/** Refuses anything that is not times alone, so nothing else can be written here by mistake. */
export function busyProblem(value: unknown): string | null {
  if (!isRecord(value) || Object.keys(value).some((k) => k !== "to" && k !== "spans")) return "Busy times hold times and nothing else.";
  const { to, spans } = value;
  if (!Number.isSafeInteger(to) || !Array.isArray(spans) || spans.length > SPANS_MAX) return "The busy times are not valid.";
  let before = Number.NEGATIVE_INFINITY;
  for (const s of spans as unknown[]) {
    if (!Array.isArray(s) || s.length !== 2 || !s.every((x) => Number.isSafeInteger(x))) return "A busy time needs a start and an end.";
    const [start, end] = s as [number, number];
    if (start < before || end <= start || end > (to as number)) return "The busy times are not in order.";
    before = end;
  }
  return null;
}
/** The room's `validate` option. */
export const validBusy = (_id: string, value: unknown): string | null => busyProblem(value);

/** Where this computer keeps its own word (storage.kv): random, made when sharing is first turned on. It says nothing about the computer. */
export const BUSY_DEVICE_KEY = "schedule.busy.device.v1";
export const readDevice = (v: unknown): string | null => (typeof v === "string" && /^[a-z0-9-]{8,64}$/.test(v) ? v : null);
export const busyId = (device: string, by: string): string => `${device}~${by}`;
const isTheirs = (e: BusyEntry): boolean => !!e.by && e.id.length > e.by.length + 1 && e.id.endsWith(`~${e.by}`);

function joined(spans: Span[], gap: number): Span[] {
  const out: Span[] = [];
  for (const s of [...spans].sort((a, b) => a.start - b.start)) {
    const last = out[out.length - 1];
    if (last && s.start - last.end < gap) last.end = Math.max(last.end, s.end); else out.push({ ...s });
  }
  return out;
}

/**
 * What this computer shares now: when its Only me events take time, from now until the end of the day four weeks on. Shared
 * events are not in it (everyone here sees them already). A series is expanded on this computer's clock, so what is written
 * is instants, right for a reader in any time zone. The same events give the same value all day long.
 */
export function busyTimes(onlyMe: Stored[], now: number): BusyTimes {
  const from = startOfDay(now);
  const to = addDays(from, AHEAD_DAYS);
  const taken = expandEvents(onlyMe.filter((s) => eventProblem(s.value) === null), { start: from, end: to }).map(({ value: v }) => ({
    start: Math.floor(v.start / QUARTER) * QUARTER, end: Math.min(to, Math.ceil(v.end / QUARTER) * QUARTER),
  }));
  let spans = joined(taken, GAP);
  for (let gap = GAP * 2; spans.length > SPANS_MAX; gap *= 2) spans = joined(spans, gap);
  return { to, spans: spans.filter((s) => s.end > now).map((s) => [s.start, s.end]) };
}

/** Whether what is stored still says it all: a time that has passed since is no reason to write. */
export const isCurrent = (stored: unknown, fresh: BusyTimes, now: number): boolean =>
  busyProblem(stored) === null && (stored as BusyTimes).to === fresh.to &&
  JSON.stringify((stored as BusyTimes).spans.filter((s) => s[1] > now)) === JSON.stringify(fresh.spans);

/** This person's entries, whichever computer wrote them. */
export const entriesOf = <E extends BusyEntry>(entries: readonly E[], me: string): E[] => entries.filter((e) => e.by === me && isTheirs(e));

/** This person's entries from computers that are no longer used. */
export const staleBusy = (entries: readonly BusyEntry[], me: string, own: string | null, now: number): string[] =>
  entriesOf(entries, me).filter((e) => e.id !== own && e.at !== undefined && e.at < now - KEEP_DAYS * DAY).map((e) => e.id);

/**
 * When each person is busy, from what is still ahead. `own`: this computer's entry, left out because its Only me events are
 * counted as they are. `me` stands for this person, whose other computers count. Anything malformed, or written under another
 * person's id, is nobody's. A person nothing here names keeps an empty name.
 */
export function readBusy(entries: readonly BusyEntry[], o: { own: string | null; me: Person | null; names: ReadonlyMap<string, string>; now: number }): SharedBusy[] {
  const out = new Map<string, SharedBusy>();
  for (const e of entries) {
    if (!isTheirs(e) || e.id === o.own || busyProblem(e.value) !== null) continue;
    const { to, spans } = e.value as BusyTimes;
    const ahead = spans.filter((s) => s[1] > o.now).map(([start, end]) => ({ start, end }));
    if (to <= o.now) continue;
    const had = out.get(e.by);
    const at = e.at ?? o.now;
    if (had) out.set(e.by, { ...had, spans: joined([...had.spans, ...ahead], 1), to: Math.max(had.to, to), at: Math.max(had.at, at) });
    else out.set(e.by, { person: o.me?.id === e.by ? o.me : { id: e.by, name: o.names.get(e.by) ?? "" }, spans: ahead, to, at });
  }
  return [...out.values()];
}

/** The shared times of these people. */
export const busyOf = (shared: readonly SharedBusy[], people: readonly Person[]): SharedBusy[] =>
  shared.filter((b) => people.some((p) => samePerson(p, b.person)));

// ------------------------------------------------------------------ in words

/** What others get to know, said wherever it is turned on. */
export const WHAT_OTHERS_SEE = "Others here see when you are busy, never what it is.";
export const HOW_IT_WORKS = `It covers all your Only me events for the next ${AHEAD_DAYS / 7} weeks, starts right away, and updates while Schedule is open on this computer.`;

const list = (names: string[]): string => (names.length < 2 ? names.join("") : names.length > 3 ? `${names.slice(0, 2).join(", ")} and ${names.length - 2} others`
  : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);
/** The people whose busy times count, as "the busy times Asha and Ben share"; empty when there are none. `people` gives the names. */
export function sharersSaid(shared: readonly SharedBusy[], people: readonly Person[], me: Person): string {
  const names = people.filter((p) => !samePerson(p, me) && busyOf(shared, [p]).length > 0).map((p) => p.name);
  return names.length ? `the busy times ${list(names)} share${names.length === 1 ? "s" : ""}` : "";
}
/** What may be missing from them. `until`: the last instant anything was looked for. */
export function busyCaveats(shared: readonly SharedBusy[], people: readonly Person[], me: Person, now: number, until: number): string {
  const others = people.filter((p) => !samePerson(p, me));
  const old = others.filter((p) => busyOf(shared, [p]).some((b) => b.at < now - OLD_DAYS * DAY)).map((p) => p.name);
  const reach = Math.min(...busyOf(shared, others).map((b) => b.to));
  return [
    old.length ? `The busy times of ${list(old)} were last updated more than ${OLD_DAYS} days ago.` : "",
    Number.isFinite(reach) && until > reach ? `Busy times are shared only up to ${dayLabel(reach - 1)}.` : "",
  ].filter(Boolean).join(" ");
}
