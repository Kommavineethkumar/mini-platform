// Reading other apps' answers: every one is `unknown`, checked field by field and cut to size. Pure.

import { HIDDEN } from "../words";

export const TITLE_MAX = 80;
export const rec = (x: unknown): Record<string, unknown> | null => (typeof x === "object" && x !== null && !Array.isArray(x) ? (x as Record<string, unknown>) : null);
/** One line of plain words, cut with "…". Without what is invisible or turns text around: it could make another app's words read as ours. */
export function line(x: unknown, max = TITLE_MAX): string {
  const t = typeof x === "string" ? x.replace(/\s+/g, " ").replace(HIDDEN, "").trim() : "";
  return t.length <= max ? t : `${t.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, "").trimEnd()}…`;
}
/** Titles as a list in a sentence, the first few in full: "A; B; and 2 more". Titles hold commas of their own. */
export function listed(titles: readonly string[], most = 3): string {
  const shown = titles.slice(0, most), more = titles.length - shown.length;
  return more > 0 ? `${shown.join("; ")}; and ${more} more` : shown.join("; ");
}
const pad = (n: number) => String(n).padStart(2, "0");
/** A moment's local time as Capital writes it, HH:MM. */
export const clock = (ts: number): string => { const d = new Date(ts); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
/** `YYYY-MM-DDTHH:mm` local time in ms, or null. */
export function localTime(v: unknown): number | null {
  const m = typeof v === "string" ? /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(v) : null;
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5])).getTime() : null;
}

export const HOUR_MS = 3600000;
/** An event this long is about the day, not a time in it, so it is never in the way of an hour. */
const DAY_LONG_MS = 20 * HOUR_MS;

/** `title` is "" for an event only the person can see: Schedule sends its time and no words. */
export interface DayEvent { title: string; start: number; end: number; /** A meeting: an Only me event has nobody else in it, so it never is one. */ meeting?: true }

/** The events of `schedule.events.list.v1`, soonest first, without those Schedule says are not the person's; none when the answer is not one. */
export function readEvents(out: unknown): DayEvent[] {
  const events = rec(out)?.events;
  if (!Array.isArray(events)) return [];
  return events.flatMap((x): DayEvent[] => {
    const e = rec(x), start = localTime(e?.start), end = localTime(e?.end);
    if (!e || (e.mine ?? e.yours) === false || start === null || end === null || end <= start || end - start >= DAY_LONG_MS) return [];
    return [{ title: e.busy === true ? "" : line(e.title), start, end, ...(e.kind === "meeting" && e.private !== true ? { meeting: true as const } : {}) }];
  }).sort((a, b) => a.start - b.start || a.end - b.end);
}

export interface BoardTask { title: string; /** YYYY-MM-DD, or "". */ due: string; /** When it last changed, ms. */ changed: number; done: boolean }
export interface BoardRead { tasks: BoardTask[]; /** What the board calls its last column. */ doneName: string }

/** The tasks of `teamboard.tasks.list.v1` without those a bot or an agent holds and the samples a new board starts with (`starter`); null when the answer is not a board. */
export function readBoard(out: unknown): BoardRead | null {
  const r = rec(out), board = rec(r?.board);
  if (!r || !board || !Array.isArray(r.tasks) || !Array.isArray(board.columns)) return null;
  const columns = board.columns.map(rec);
  const done = columns.find((c) => typeof c?.id === "string" && c.id === board.doneColumn) ?? columns.at(-1);
  if (typeof done?.id !== "string") return null;
  const tasks = r.tasks.flatMap((x): BoardTask[] => {
    const t = rec(x), title = line(t?.title, 200);
    if (!t || !title || t.starter === true || (typeof t.assignee === "string" && /^(bot|agent):/.test(t.assignee))) return [];
    return [{
      title, due: typeof t.due === "string" ? (/^\d{4}-\d{2}-\d{2}/.exec(t.due)?.[0] ?? "") : "",
      changed: typeof t.updatedAt === "number" && Number.isFinite(t.updatedAt) ? t.updatedAt : 0, done: t.columnId === done.id,
    }];
  });
  return { tasks, doneName: line(done.name, 40) || "Done" };
}
