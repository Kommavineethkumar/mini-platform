// More of what the apps hold, for the launcher's search (crossSearch.ts `searchWorkspace` calls `moreSources`): calendar
// events, recent PDFs, notebook pages, Capital's backlog and queue (and what capitalSources.ts finds there), terminal sessions and routines. Each is read through its
// app's own read-only action, so an app that is not installed is simply absent. Each row carries the view params that open
// that exact thing, and `stillThere` asks the same app again just before it opens.
//
// Left out on purpose: whatever an app marks private or gives as a busy block (`mayShow`; the person's own Only me events are
// theirs to find, and are marked `facts.private` so they are never kept or handed on), and what a terminal shows or was
// asked to do: a session is known by its name and folder.
import { headOf } from "./headOf";
import type { ActionInfo } from "@mini/types";
import { hitsFromMonths, hitsFromProjects, hitsFromReviews, hitsFromUsualDays, listOf, MONTHS_LOOK, periodTyped, placeOf, PROJECTS_LIST, REVIEWS_LIST, USUAL_DAYS_LIST } from "./capitalSources";
import type { CrossHit } from "./crossSearch";
import { dateWords } from "./dateWords";
import { titleMatch } from "./rank";
import { findKindly, hasWords } from "./words";

export type MoreKind = "event" | "document" | "notebook" | "capital" | "session" | "routine";
/** At most this many rows of each of these kinds, so the list stays short. */
export const MORE_PER_KIND = 3;

export const EVENTS_LIST = "schedule.events.list.v1";
export const DOCUMENTS_LIST = "reader.library.list.v1";
export const NOTEBOOK_LIST = "moldable.pages.list.v1";
export const NOTEBOOK_SEARCH = "moldable.search.v1";
export const BACKLOG_LIST = "capital.backlog.list.v1";
export const QUEUE_LIST = "capital.task.list.v1";
export const SESSIONS_LIST = "terminal.sessions.v1";
export const ROUTINES_LIST = "recipes.routines.list.v1";

type Row = Record<string, unknown>;
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const oneLine = (v: unknown, n = 120): string => { const t = str(v).replace(/[\s\p{Cc}]+/gu, " ").trim(); return t.length > n ? `${headOf(t, n - 1)}…` : t; };
/** What an app marks private, or gives without its words, is not for the launcher. */
const mayShow = (r: Row): boolean => r.private !== true && r.busy !== true && r.redacted !== true;
const rows = (out: unknown, key: string): Row[] => {
  const list = (out as Row | null | undefined)?.[key];
  return Array.isArray(list) ? list.filter((x): x is Row => !!x && typeof x === "object" && mayShow(x as Row)) : [];
};
const wordsOf = (q: string): string[] => q.toLowerCase().split(/\s+/).filter(Boolean);
/** Every word typed is somewhere in the fields, whatever its accents, its number or its spelling. */
const says = (q: string, ...fields: unknown[]): boolean => hasWords(q, fields);
/** Those whose title says it best first, otherwise as they came, at most `max`. */
const best = (hits: CrossHit[], q: string, max = MORE_PER_KIND): CrossHit[] =>
  hits.map((h) => ({ h, n: titleMatch(q, h.title) })).sort((a, b) => b.n - a.n).slice(0, max).map((x) => x.h);
const folderOf = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf("/")));

// ---------------------------------------------------------------- when, in words

const clock = dateWords({ hour: "numeric", minute: "2-digit" }, true);
const weekday = dateWords({ weekday: "long" });
const shortDay = dateWords({ weekday: "short", day: "numeric", month: "short" });
const dayNumber = (ms: number): number => { const d = new Date(ms); return Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000); };

/** The day of `at` as a person says it: "Today", "Tomorrow", "Friday" within the week, "Fri 9 Jan" after it. */
export function dayWords(at: number, now: number): string {
  const days = dayNumber(at) - dayNumber(now);
  return days === 0 ? "Today" : days === 1 ? "Tomorrow" : days === -1 ? "Yesterday" : days > 1 && days < 7 ? weekday(at) : shortDay(at);
}
/** "Tomorrow at 09:30". */
export const whenWords = (at: number, now: number): string => `${dayWords(at, now)} at ${clock(at)}`;

const isMidnight = (ms: number): boolean => { const d = new Date(ms); return d.getHours() === 0 && d.getMinutes() === 0; };
const inSentence = (s: string): string => s.replace(/^(?:Today|Tomorrow|Yesterday)\b/, (w) => w.toLowerCase());
/** When an event is: "Tomorrow at 09:30", "Now, until 10:00", "Today, all day"; "Now, until Friday at 17:00" for one that ends on another day. */
function eventWords(start: number, end: number, over: boolean, now: number): string {
  const whole = end > start && isMidnight(start) && isMidnight(end), last = end - 1, later = dayNumber(last) > dayNumber(now);
  if (start > now || over) return whole ? `${dayWords(start, now)}, all day` : whenWords(start, now);
  if (whole) return later ? `Now, until ${inSentence(dayWords(last, now))}` : "Today, all day";
  return `Now, until ${later ? inSentence(whenWords(end, now)) : clock(end)}`;
}

const monthDay = dateWords({ day: "numeric", month: "short" });
const monthDayYear = dateWords({ day: "numeric", month: "short", year: "numeric" });
/** Further away than this, a day is said with its year. */
const SAME_YEAR_DAYS = 300;
/** "Due today", "Due Friday", "Due 9 Jan" for a day as the board writes it ("2026-12-24"); what is no such day is said as it came. */
export function dueWords(day: string, now: number): string {
  const m = /^(\d{4})-(\d\d)-(\d\d)(?:T|$)/.exec(day);
  if (!m) return `Due ${day}`;
  const at = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime(), days = dayNumber(at) - dayNumber(now);
  if (days >= -1 && days < 2) return `Due ${dayWords(at, now).toLowerCase()}`;
  return `Due ${days > 0 && days < 7 ? weekday(at) : (Math.abs(days) < SAME_YEAR_DAYS ? monthDay : monthDayYear)(at)}`;
}

// ---------------------------------------------------------------- calendar events

const pad = (n: number): string => String(n).padStart(2, "0");
const dayKey = (d: Date): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
/** The Schedule answers for at most 31 days at a time and 100 events. */
const RANGE_DAYS = 31, RANGE_EVENTS = 100;
const DAYS_BACK = 2;

/** Two days back to about sixty days ahead, in the pieces the Schedule answers for. */
export function eventRanges(now: number): { from: string; to: string; limit: number }[] {
  const t = new Date(now);
  const day = (n: number) => dayKey(new Date(t.getFullYear(), t.getMonth(), t.getDate() + n));
  return [0, 1].map((i) => ({ from: day(i * RANGE_DAYS - DAYS_BACK), to: day((i + 1) * RANGE_DAYS - DAYS_BACK - 1), limit: RANGE_EVENTS }));
}

/** The events of one answer that may be shown. The Schedule says in `problem` that it could not read them: that is a failed source. */
export function eventsOf(out: unknown): Row[] {
  const problem = str((out as Row | null | undefined)?.problem);
  if (problem) throw new Error(problem);
  const list = (out as Row | null | undefined)?.events;
  // The person's own Only me events come marked `private`: theirs to find here, and nowhere else (`facts.private`).
  return Array.isArray(list) ? list.filter((e): e is Row => !!e && typeof e === "object" && (e as Row).busy !== true && (e as Row).redacted !== true) : [];
}

/** How long before an event its call can be joined: what the Schedule's own Join goes by. */
const JOIN_EARLY_MS = 10 * 60_000;
/** When the call of an event can be joined, or undefined when it has none: a live session in Mini, or an https link. */
export function callOf(e: Row, start: number, end: number): { from: number; until: number } | undefined {
  return (e.live === true && e.private !== true) || /^https:\/\//i.test(str(e.link)) ? { from: start - JOIN_EARLY_MS, until: end } : undefined;
}

/** The soonest first, then those of the last days; a repeating event is one row, at its next time. */
export function hitsFromEvents(events: readonly Row[], q: string, appId: string, now: number, max = MORE_PER_KIND): CrossHit[] {
  const found = events.flatMap((e) => {
    const id = str(e.id), title = oneLine(e.title), start = Date.parse(str(e.start)), end = Date.parse(str(e.end));
    if (!id || !title || !Number.isFinite(start)) return [];
    const people = [str(e.host), ...(Array.isArray(e.people) ? e.people.map(str) : [])].map((p) => oneLine(p, 64)).filter(Boolean);
    const day = dayWords(start, now);
    // A day is found by its whole name ("standup tomorrow"), so the first letters of "today" do not list every event of it.
    const left = wordsOf(q).filter((w) => w !== day.toLowerCase()).join(" ");
    if (!says(left, title, people.join(" "))) return [];
    const over = (Number.isFinite(end) ? end : start) <= now;
    return [{ id, title, start, end, day: str(e.day) || str(e.start).slice(0, 10), people, over, onlyMe: e.private === true, call: callOf(e, start, end), named: titleMatch(left, title) > 0 }];
  });
  found.sort((a, b) => Number(b.named) - Number(a.named) || Number(a.over) - Number(b.over) || (a.over ? b.start - a.start : a.start - b.start));
  const seen = new Set<string>();
  return found.filter((e) => !seen.has(e.id) && seen.add(e.id)).slice(0, max).map((e) => {
    const when = eventWords(e.start, e.end, e.over, now);
    return { id: `event:${appId}:${e.id}`, kind: "event" as const, title: e.title, sub: when, appId, ref: e.id, params: { eventId: e.id, day: e.day }, hay: `${dayWords(e.start, now)} ${e.people.join(" ")}`, ...(e.onlyMe || e.call ? { facts: { ...(e.onlyMe ? { private: true as const } : {}), ...(e.call ? { call: e.call } : {}) } } : {}) };
  });
}

// ---------------------------------------------------------------- the others

/** The most PDFs the Reader remembers (its MAX_RECENT). */
const LIBRARY_MAX = 30;
/** `reader.library.list.v1` → `{ documents: [{ path, title, page, pages }] }`: recent PDFs, newest first. */
export function hitsFromDocuments(out: unknown, q: string, appId: string, _now = 0, max = MORE_PER_KIND): CrossHit[] {
  return best(findKindly(rows(out, "documents").filter((d) => str(d.path)), q, (d) => [d.title, d.path], (d) => str(d.title) || str(d.path)).map(({ x: d, close }) => {
    const path = str(d.path), page = num(d.page), pages = num(d.pages);
    const at = page && pages ? `Page ${page} of ${pages}` : "";
    return {
      ...(close ? { close } : {}), id: `document:${appId}:${path}`, kind: "document" as const, title: oneLine(d.title) || path.slice(path.lastIndexOf("/") + 1),
      sub: [at, folderOf(path)].filter(Boolean).join(" · ") || "PDF", appId, ref: path, params: { path, ...(page ? { page } : {}) }, hay: path,
    };
  }), q, max);
}

/** `moldable.pages.list.v1` → `{ pages: [{ id, title }] }`, and `moldable.search.v1` → `{ results: [{ page: title, excerpt }] }`.
 *  The search names a page by its title only, so what it found inside a page counts only when one page has that title. */
export function hitsFromNotebook(list: unknown, found: unknown, q: string, appId: string, max = MORE_PER_KIND): CrossHit[] {
  const pages = rows(list, "pages").filter((p) => str(p.id));
  const inside = new Map(rows(found, "results").map((r) => [str(r.page), oneLine(r.excerpt)]));
  const alone = (title: string) => pages.filter((p) => str(p.title) === title).length === 1;
  return best(pages.flatMap((p) => {
    const title = str(p.title), excerpt = alone(title) ? inside.get(title) : undefined;
    if (excerpt === undefined && !says(q, title)) return [];
    return [{
      id: `notebook:${appId}:${str(p.id)}`, kind: "notebook" as const, title: oneLine(title) || "Untitled",
      sub: excerpt && excerpt !== oneLine(title) ? excerpt : "Page in Moldable", appId, ref: str(p.id), params: { page: str(p.id) }, hay: excerpt ?? "",
    }];
  }), q, max);
}

const QUEUE_WORDS: Record<string, string> = { inbox: "Inbox", queued: "Queued", running: "Running", needs_input: "Needs input", completed: "Completed", cancelled: "Cancelled" };
const DONE: ReadonlySet<string> = new Set(["completed", "cancelled"]);

/** `capital.backlog.list.v1` → `{ backlog: [{ id, title, minutes, status, expectedOutput }] }`: only what is still open, as Capital lists it. */
export function hitsFromBacklog(out: unknown, q: string, appId: string): CrossHit[] {
  return rows(out, "backlog").filter((b) => str(b.id) && b.status === "open" && says(q, b.title, b.expectedOutput)).map((b) => {
    const minutes = num(b.minutes);
    return {
      id: `capital:${appId}:backlog:${str(b.id)}`, kind: "capital" as const, title: oneLine(b.title) || "Untitled", sub: `Backlog${minutes ? ` · ${minutes} min` : ""}`,
      appId, ref: str(b.id), params: { backlogId: str(b.id) }, hay: oneLine(b.expectedOutput, 400),
    };
  });
}
/** `capital.task.list.v1` → `{ tasks: [{ id, title, status }] }`: what still waits or runs first. */
export function hitsFromQueue(out: unknown, q: string, appId: string): CrossHit[] {
  return rows(out, "tasks").filter((t) => str(t.id) && says(q, t.title)).sort((a, b) => Number(DONE.has(str(a.status))) - Number(DONE.has(str(b.status)))).map((t) => ({
    id: `capital:${appId}:queue:${str(t.id)}`, kind: "capital" as const, title: oneLine(t.title) || "Untitled", sub: ["Agent queue", QUEUE_WORDS[str(t.status)]].filter(Boolean).join(" · "),
    appId, ref: str(t.id), params: { taskId: str(t.id) },
  }));
}

/** `terminal.sessions.v1` → `{ sessions: [{ id, title, cwd, status, agent? }] }`: the ones still running, by name and folder. While a
 *  coding agent runs, Terminal calls the session by the agent's latest prompt or summary; here it is called by the agent. */
export function hitsFromSessions(out: unknown, q: string, appId: string, _now = 0, max = MORE_PER_KIND): CrossHit[] {
  return best(rows(out, "sessions").flatMap((s) => {
    if (!str(s.id) || s.status !== "running") return [];
    const cwd = oneLine(s.cwd, 300), agent = s.agent && typeof s.agent === "object" ? (s.agent as Row) : undefined;
    const label = oneLine(agent?.label, 40), called = oneLine(s.title);
    const title = (agent && called === oneLine(agent.title) ? label : called) || label || "Shell";
    if (!says(q, title, cwd)) return [];
    const state = agent?.status === "waiting" ? "Waiting for you" : agent?.status === "working" ? "Working" : "";
    return [{ id: `session:${appId}:${str(s.id)}`, kind: "session" as const, title, sub: [cwd, state].filter(Boolean).join(" · ") || "Running", appId, ref: str(s.id), params: { sessionId: str(s.id) } }];
  }), q, max);
}

/** `recipes.routines.list.v1` → `{ routines: [{ id, label, enabled, nextSlot?, host?: { nextAt } }] }`. */
export function hitsFromRoutines(out: unknown, q: string, appId: string, now: number, max = MORE_PER_KIND): CrossHit[] {
  return best(findKindly(rows(out, "routines").filter((r) => str(r.id)), q, (r) => [r.label], (r) => str(r.label)).map(({ x: r, close }) => {
    const next = num((r.host as Row | undefined)?.nextAt) ?? num(r.nextSlot);
    const sub = r.enabled === false ? "Paused" : next !== undefined && next > now ? `Next run: ${whenWords(next, now)}` : "Routine";
    return { ...(close ? { close } : {}), id: `routine:${appId}:${str(r.id)}`, kind: "routine" as const, title: oneLine(r.label) || "Routine", sub, appId, ref: str(r.id), params: { tab: "routines", routineId: str(r.id) } };
  }), q, max);
}

// ---------------------------------------------------------------- asking

export interface SourceAsk {
  query: string;
  now: number;
  /** The read-only action with this id, when its app is installed and its kind is wanted. */
  read: (kind: MoreKind, id: string) => ActionInfo | undefined;
  /** What `map` makes of the answer; undefined when there is no such action or it did not answer in time (it is then named as failed). */
  ask: <T>(a: ActionInfo | undefined, input: Record<string, unknown>, map: (out: unknown, appId: string) => T) => Promise<T | undefined>;
  /** The most rows of each kind; more than usual when the search is limited to one place. */
  max?: number;
}

/** One promise per app, so a slow or failing one holds up no other. */
export function moreSources({ query: q, now, read, ask, max = MORE_PER_KIND }: SourceAsk): Promise<CrossHit[]>[] {
  const one = async (kind: MoreKind, id: string, map: (out: unknown, q: string, appId: string, now: number, max: number) => CrossHit[], input: Record<string, unknown> = {}) =>
    (await ask(read(kind, id), input, (out, appId) => map(out, q, appId, now, max))) ?? [];
  const events = async () => {
    const a = read("event", EVENTS_LIST);
    if (!a) return [];
    const parts = await Promise.all(eventRanges(now).map((r) => ask(a, r, eventsOf)));
    return hitsFromEvents(parts.flatMap((p) => p ?? []), q, a.appId, now, max);
  };
  const notebook = async () => {
    const a = read("notebook", NOTEBOOK_LIST);
    if (!a) return [];
    const [list, found] = await Promise.all([ask(a, {}, (out) => out), ask(read("notebook", NOTEBOOK_SEARCH), { query: q }, (out) => out)]);
    return hitsFromNotebook(list, found, q, a.appId, max);
  };
  const months = async () => {
    const period = periodTyped(q, now);
    return period ? one("capital", MONTHS_LOOK, (out, _q, appId) => hitsFromMonths(out, period, appId), { period }) : [];
  };
  const capital = async () => best((await Promise.all([one("capital", BACKLOG_LIST, hitsFromBacklog), one("capital", QUEUE_LIST, hitsFromQueue),
    one("capital", PROJECTS_LIST, hitsFromProjects), one("capital", USUAL_DAYS_LIST, hitsFromUsualDays), one("capital", REVIEWS_LIST, hitsFromReviews), months()])).flat(), q, max);
  return [events(), one("document", DOCUMENTS_LIST, hitsFromDocuments, { limit: LIBRARY_MAX }), notebook(), capital(), one("session", SESSIONS_LIST, hitsFromSessions), one("routine", ROUTINES_LIST, hitsFromRoutines)];
}

// ---------------------------------------------------------------- just before it opens

const NOUN: Record<MoreKind, string> = { event: "event", document: "PDF", notebook: "page", capital: "item", session: "terminal session", routine: "routine" };
export const moreNoun = (kind: string): string | undefined => (Object.hasOwn(NOUN, kind) ? NOUN[kind as MoreKind] : undefined);

/** Does the app still list this hit where it was found? `ask` calls one of its read-only actions, and throws when it does not answer. */
export async function stillThere(h: CrossHit, ask: (id: string, input: Record<string, unknown>) => Promise<unknown>): Promise<boolean> {
  const listed = (out: unknown, key: string, id = "id") => rows(out, key).some((r) => r[id] === h.ref);
  switch (h.kind) {
    // On the day it was found on: the Schedule opens it there.
    case "event": {
      const day = str(h.params?.day);
      return eventsOf(await ask(EVENTS_LIST, { from: day, to: day, limit: RANGE_EVENTS })).some((e) => e.id === h.ref && e.day === day);
    }
    case "document": return listed(await ask(DOCUMENTS_LIST, { limit: LIBRARY_MAX }), "documents", "path");
    case "notebook": return listed(await ask(NOTEBOOK_LIST, {}), "pages");
    case "capital": {
      const list = listOf(h.params);
      if (list !== undefined) return !list || listed(await ask(list.action, {}), list.key, list.by);
      return h.params?.taskId ? listed(await ask(QUEUE_LIST, {}), "tasks") : rows(await ask(BACKLOG_LIST, {}), "backlog").some((b) => b.id === h.ref && b.status === "open");
    }
    case "session": return rows(await ask(SESSIONS_LIST, {}), "sessions").some((s) => s.id === h.ref && s.status === "running");
    case "routine": return listed(await ask(ROUTINES_LIST, {}), "routines");
    default: return false;
  }
}

/** What the person is told when it is not. */
export function goneWords(h: CrossHit): string {
  switch (h.kind) {
    case "event": return `"${h.title}" is no longer on that day. It was moved or deleted.`;
    case "document": return `"${h.title}" is no longer in your recent PDFs. Open it from Files.`;
    case "notebook": return `The page "${h.title}" is no longer available. It was deleted.`;
    case "capital": return `"${h.title}" is no longer in your ${placeOf(h.params) ?? (h.params?.taskId ? "agent queue" : "backlog")}.`;
    case "session": return `The terminal session "${h.title}" has ended.`;
    default: return `The routine "${h.title}" is no longer available. It was deleted.`;
  }
}
