// Today on your phone (Labs, core setting `labs.phonetoday`), the pure model both ends share: the computer's shell
// (ui/shell/src/state/phoneTodayStore.ts) and the phone (ui/Today.tsx).
//
// While the switch is on, the shell puts today's next events and what is due into the Remote state it already publishes, as one
// more status item (`TODAY_STATUS`), so the phone's first screen can say what the day holds. The phone names a thing by the id it
// was given and nothing else: the shell alone knows which task or note line that is, and acts only on what it is showing now.
//
// Wire: `focus_app {appId: "core", viewId: "today", openIfClosed: false, params}`, as Send to my phone. All four messages count only
// from a paired phone (the host marks those `via: "paired"`), and none carries any words. No new endpoint, capability or scope.
import type { RemoteCommand } from "./protocol";
import { oneLine, webLink } from "./tophone";

export const TODAY_STATUS = "core.today";
export const TODAY_VIEW = "today";
/** Events that travel: the one on now, and those that come next today. */
export const MAX_EVENTS = 4;
/** Things due that travel; the rest are a number. */
export const MAX_DUE = 8;
export const WORDS_MAX = 120;
export const PLACE_MAX = 60;
/** A call can be joined from this long before it begins, as in Schedule. */
export const JOIN_EARLY_MS = 10 * 60_000;

export interface TodayEvent {
  id: string;
  /** Left out for an event only the person can see: its name stays on the computer. */
  title?: string;
  /** Unix ms; an event that takes the whole day has no start. */
  start: number | null;
  end: number;
  /** Its call: a web address to open on the phone, or a session in Mini, which opens on the computer. */
  join?: { url: string } | { here: true };
}
export interface TodayDue {
  id: string;
  title: string;
  /** The task's column, or the note a to-do is in. */
  where: string;
  late?: true;
  done?: true;
  /** It can be ticked from here (a task only its reviewer finishes cannot). */
  can?: true;
}
export interface Today {
  v: 1;
  /** The day it is about, "2026-12-24"; "" while it was not read yet. */
  day: string;
  events: TodayEvent[];
  /** Events of today beyond `events`. */
  more: number;
  due: TodayDue[];
  dueMore: number;
  /** Apps that did not answer, by name: what is here may not be all. */
  silent: string[];
  /** Mini is locked there, so nothing of the day is given. */
  locked?: true;
  /** What became of the last tick: only when it did not simply work. */
  say?: { id: string; text: string };
}
export type TodayWire = { today: 1; kind: "look" } | { today: 1; kind: "tick" | "untick" | "open"; id: string };

export const emptyToday = (): Today => ({ v: 1, day: "", events: [], more: 0, due: [], dueMore: 0, silent: [] });

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const ID = /^[a-z0-9]{1,24}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const count = (v: unknown): number => (typeof v === "number" && Number.isInteger(v) && v > 0 ? Math.min(v, 999) : 0);
const time = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null);
const id = (v: unknown): string | null => (typeof v === "string" && ID.test(v) ? v : null);
const rows = (v: unknown, max: number): Record<string, unknown>[] => (Array.isArray(v) ? v.slice(0, max).filter(isObj) : []);

/** The day, read back on the phone after it crossed the host and maybe a relay. Null when it is not one. */
export function parseToday(raw: unknown): Today | null {
  if (!isObj(raw) || raw.v !== 1) return null;
  const events: TodayEvent[] = [];
  for (const r of rows(raw.events, MAX_EVENTS)) {
    const x = id(r.id), end = time(r.end), title = oneLine(r.title, WORDS_MAX);
    if (!x || end === null) continue;
    const url = isObj(r.join) ? webLink(r.join.url) : null;
    events.push({
      id: x, ...(title ? { title } : {}), start: time(r.start), end,
      ...(url?.startsWith("https:") ? { join: { url } } : isObj(r.join) && r.join.here === true ? { join: { here: true as const } } : {}),
    });
  }
  const due: TodayDue[] = [];
  for (const r of rows(raw.due, MAX_DUE)) {
    const x = id(r.id), title = oneLine(r.title, WORDS_MAX);
    if (!x || !title) continue;
    due.push({ id: x, title, where: oneLine(r.where, PLACE_MAX), ...(r.late === true ? { late: true as const } : {}), ...(r.done === true ? { done: true as const } : {}), ...(r.can === true ? { can: true as const } : {}) });
  }
  const text = isObj(raw.say) ? oneLine(raw.say.text, 200) : "", about = isObj(raw.say) ? id(raw.say.id) : null;
  return {
    v: 1, day: typeof raw.day === "string" && DAY.test(raw.day) ? raw.day : "", events, more: count(raw.more), due, dueMore: count(raw.dueMore),
    silent: (Array.isArray(raw.silent) ? raw.silent : []).slice(0, 4).map((n) => oneLine(n, 40)).filter(Boolean),
    ...(raw.locked === true ? { locked: true as const } : {}), ...(text && about ? { say: { id: about, text } } : {}),
  };
}

export const todayItem = (d: Today) => ({ appId: TODAY_STATUS, appName: "Today on your phone", icon: "cal", today: d });

/** Split the shell's status items into the day and the items the top bar shows. */
export function takeTodayDigest<T>(items: readonly T[]): { digest: Today | null; rest: T[] } {
  let digest: Today | null = null;
  const rest: T[] = [];
  for (const it of items) {
    if (isObj(it) && it.appId === TODAY_STATUS) { digest ??= parseToday(it.today); continue; }
    rest.push(it);
  }
  return { digest, rest };
}

/** One of the phone's four messages, or null. The caller has checked that a paired phone sent it. */
export function parseTodayWire(raw: unknown): TodayWire | null {
  if (!isObj(raw) || raw.today !== 1) return null;
  if (raw.kind === "look") return { today: 1, kind: "look" };
  const x = id(raw.id);
  return x && (raw.kind === "tick" || raw.kind === "untick" || raw.kind === "open") ? { today: 1, kind: raw.kind, id: x } : null;
}
export const todayCommand = (params: TodayWire): Extract<RemoteCommand, { op: "focus_app" }> => ({ op: "focus_app", appId: "core", viewId: TODAY_VIEW, openIfClosed: false, target: "host", params });

// ---------------------------------------------------------------- what the phone says

const pad = (n: number) => String(n).padStart(2, "0");
export const dayKeyOf = (t: number): string => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const clock = (t: number) => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

/** "Now, until 11:30", "In 12 min, at 11:30", "At 15:00", "All day". */
export function eventWhen(e: Pick<TodayEvent, "start" | "end">, now: number): string {
  if (e.start === null) return "All day";
  if (e.start <= now) return `Now, until ${clock(e.end)}`;
  const min = Math.ceil((e.start - now) / 60_000);
  return min <= 60 ? `In ${min} min, at ${clock(e.start)}` : `At ${clock(e.start)}`;
}
/** Those not over at `now`, soonest first with what takes the whole day last. The phone's own clock goes on while nothing new comes. */
export function ahead(events: readonly TodayEvent[], now: number): TodayEvent[] {
  return events.filter((e) => e.end > now).sort((a, b) => (a.start ?? Number.MAX_SAFE_INTEGER) - (b.start ?? Number.MAX_SAFE_INTEGER));
}
export const joinable = (e: TodayEvent, now: number): boolean => !!e.join && now < e.end && (e.start === null || now >= e.start - JOIN_EARLY_MS);
