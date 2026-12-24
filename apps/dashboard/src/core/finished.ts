// Wrap up the day (Labs, `labsWrapup`): what got done today, as a short list that is nice to read and can be copied as text.
// Pure. No scores, no share of a plan, nothing compared with another day.
//
// What each line rests on, so the words claim no more than the data shows:
//   Board   `teamboard.tasks.list.v1` tells when a task last changed, not when it was finished. A task is called finished today
//           only when it was still open earlier today (picked for today in "Plan today", or open when this card read the board)
//           and is in the done column now. Any other one changed today says "in Done, changed today" and no more.
//   Focus   `focus.digest.list.v1`: blocks completed today, their minutes added up by task, or by title for one without a task.
//   Notes   `notes.todos.ticked.v1`: to-dos that were open at the start of today and are ticked now.
//   Events  `schedule.day.v1`: what was on Schedule today and is over. Whether the person went is not known, so it says when it was.
//   Written Notes' own "Recent notes" widget: notes last written in today, by title.
//   Runs    `agent.runs.list.v1`, the latest 20: runs whose status is done and that ended today.
import type { OpenTarget } from "./types";
import { dayOf } from "./days";
import { BOARD_APP, type Board } from "./settle";

/** `own`: an Only me event. It stands on the card, and in nothing that is copied or kept from it. */
export interface FinishedLine { id: string; text: string; note?: string; open: OpenTarget; own?: boolean }
export interface HeldEvent { title: string; start: number; minutes: number; day: string; own?: boolean }
export interface WrittenNote { id: string; title: string }
export interface FocusTime { title: string; task: string; minutes: number }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown, max = 160): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const same = (t: string): string => t.normalize("NFC").toLocaleLowerCase();

/** "45 min", "1 h 40 min", "2 h". */
export function lengthWords(minutes: number): string {
  const all = Math.round(minutes), h = Math.floor(all / 60), m = all % 60;
  return [h && `${h} h`, (m || !h) && `${m} min`].filter(Boolean).join(" ");
}

/** Today's focus time, most first. Null when the answer cannot be read. */
export function focusTimes(out: unknown, today: string): FocusTime[] | null {
  if (!isObj(out) || !Array.isArray(out.digests)) return null;
  const by = new Map<string, FocusTime>();
  for (const d of out.digests.filter(isObj)) {
    const ended = typeof d.completedAt === "string" ? Date.parse(d.completedAt) : Number.NaN;
    if (!Number.isFinite(ended) || dayOf(ended) !== today) continue;
    const task = text(d.linkedTaskId, 200), title = text(d.title), key = task || same(title);
    const had = by.get(key) ?? { title, task, minutes: 0 };
    by.set(key, { ...had, title: had.title || title, minutes: had.minutes + (typeof d.focusedMin === "number" && d.focusedMin > 0 && Number.isFinite(d.focusedMin) ? d.focusedMin : 0) });
  }
  return [...by.values()].sort((a, b) => b.minutes - a.minutes);
}
export interface Ticked { id: string; note: string; text: string }
export function tickedOf(out: unknown): Ticked[] | null {
  if (!isObj(out) || !Array.isArray(out.todos)) return null;
  return out.todos.filter(isObj).flatMap((t) => { const id = text(t.noteId, 200), words = text(t.text); return id && words ? [{ id, note: text(t.note, 60), text: words }] : []; });
}

const STAMP = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/;
const stamp = (v: unknown): number => { const m = typeof v === "string" ? STAMP.exec(v) : null; return m ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]).getTime() : Number.NaN; };
/** Events of today that are over, in order. Left out: one the person is not on, a whole day, and one Schedule keeps the title of. */
export function heldOf(out: unknown, now: number): HeldEvent[] {
  const today = dayOf(now);
  return (isObj(out) && Array.isArray(out.events) ? out.events : []).filter(isObj).flatMap((e): HeldEvent[] => {
    const start = stamp(e.start), end = stamp(e.end), minutes = Math.round((end - start) / 60_000), title = text(e.title);
    if (!title || e.busy === true || e.mine === false || !(minutes >= 1 && minutes < 1440) || end > now || dayOf(start) !== today) return [];
    return [{ title, start, minutes, day: today, ...(e.private === true ? { own: true } : {}) }];
  }).sort((a, b) => a.start - b.start);
}
/** Notes last written in today, newest first. */
export const writtenOf = (data: unknown, now: number): WrittenNote[] => (isObj(data) && Array.isArray(data.items) ? data.items : []).filter(isObj).flatMap((i) => {
  const id = text(i.id, 200), title = text(i.title);
  return id && title && typeof i.time === "number" && dayOf(i.time) === dayOf(now) ? [{ id, title }] : [];
});

export interface FinishedOf {
  now: number;
  board: Board | null;
  /** Tasks known to have been open earlier today. */
  wasOpen: ReadonlySet<string>;
  focus: readonly FocusTime[];
  ticked: readonly Ticked[];
  runs: { count: number; least: boolean };
  events?: readonly HeldEvent[];
  written?: readonly WrittenNote[];
}
/** Tasks first, those known to be finished today before the others, then to-dos, what was on Schedule, time focused on anything else, notes written in, and agent runs. */
export function finishedLines({ now, board, wasOpen, focus, ticked, runs, events = [], written = [] }: FinishedOf): FinishedLine[] {
  const today = dayOf(now), used = new Set<FocusTime>();
  const timeOn = (id: string, title: string): string => {
    const f = focus.find((x) => !used.has(x) && x.minutes >= 1 && (x.task ? x.task === id : same(x.title) === same(title)));
    if (!f) return "";
    used.add(f);
    return `${lengthWords(f.minutes)} of focus`;
  };
  const done = (board?.tasks ?? []).filter((t) => t.done && !t.bot && t.changed && dayOf(t.changed) === today).sort((a, b) => b.changed - a.changed);
  const task = (t: (typeof done)[number], sure: boolean): FinishedLine => {
    const note = [...(sure ? [] : [`in ${board?.doneName ?? "Done"}, changed today`]), timeOn(t.id, t.title)].filter(Boolean).join(", ");
    return { id: `task:${t.id}`, text: t.title, ...(note ? { note } : {}), open: { app: BOARD_APP, view: "main", params: { task: t.id } } };
  };
  const lines = [...done.filter((t) => wasOpen.has(t.id)).map((t) => task(t, true)), ...done.filter((t) => !wasOpen.has(t.id)).map((t) => task(t, false))];
  ticked.forEach((t, i) => { lines.push({ id: `todo:${i}:${t.id}`, text: t.text, note: t.note ? `to-do in ${t.note}` : "to-do", open: { app: "dev.mini.notes", view: "main", params: { noteId: t.id } } }); });
  events.forEach((e, i) => { lines.push({ id: `event:${i}`, text: e.title, note: `${new Date(e.start).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}, ${lengthWords(e.minutes)}`, open: { app: "dev.mini.schedule", view: "main", params: { day: e.day } }, ...(e.own ? { own: true } : {}) }); });
  focus.forEach((f, i) => { if (!used.has(f)) lines.push({ id: `focus:${i}`, text: f.title || "Focus block", note: f.minutes >= 1 ? `${lengthWords(f.minutes)} of focus` : "focus block", open: { app: "dev.mini.focus", view: "main" } }); });
  for (const n of written) if (!ticked.some((t) => t.id === n.id)) lines.push({ id: `note:${n.id}`, text: n.title, note: "written in Notes", open: { app: "dev.mini.notes", view: "main", params: { noteId: n.id } } });
  if (runs.count) lines.push({ id: "runs", text: `${runs.least ? "At least " : ""}${runs.count} agent ${runs.count === 1 ? "run" : "runs"} finished`, open: { app: "dev.mini.agent", view: "main" } });
  return lines;
}

/** One line of somebody's words as a bullet: without the marks that would make a heading, a quote or a to-do of it where it is pasted. */
const bullet = (t: string): string => t.replace(/[\p{Cc}\u200b\u200e\u200f\u2028-\u202e\u2060-\u2069\ufeff]+/gu, " ").replace(/\s+/g, " ").trim().replace(/^(?:(?:#{1,6}|[>*+-]|\[[ xX]?\])(?:\s+|$))+/, "");
/** The list as plain text, whole, with its day. */
export function finishedText(lines: readonly FinishedLine[], now: number): string {
  const day = new Date(now).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
  return [`Finished today, ${day}`, ...listed(lines)].join("\n");
}
const listed = (lines: readonly FinishedLine[]): string[] => lines.filter((l) => !l.own).map((l) => `- ${bullet(l.text)}${l.note ? ` (${bullet(l.note)})` : ""}`);

/** The day in one line: "3 tasks, 2 events and 1 h 40 min of focus". Empty when there is nothing to count. */
export function dayWords(lines: readonly FinishedLine[], focus: readonly FocusTime[]): string {
  const n = (...k: string[]) => lines.filter((l) => k.some((x) => l.id.startsWith(`${x}:`))).length, tasks = n("task", "todo"), events = n("event"), notes = n("note"), min = focus.reduce((a, f) => a + f.minutes, 0);
  const all = [tasks && `${tasks} ${tasks === 1 ? "task" : "tasks"}`, events && `${events} ${events === 1 ? "event" : "events"}`, min >= 1 && `${lengthWords(min)} of focus`, notes && `${notes} ${notes === 1 ? "note" : "notes"}`].filter((x): x is string => !!x);
  return all.length < 2 ? all.join("") : `${all.slice(0, -1).join(", ")} and ${all[all.length - 1]}`;
}

/** The day as a note: what got done, what goes on, and what comes first tomorrow. */
export function dayNote(o: { finished: readonly FinishedLine[]; left: readonly string[]; next: readonly string[]; one: string }, now: number): { title: string; text: string } {
  const title = new Date(now).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" }), done = listed(o.finished);
  const next = [...(o.one.trim() ? [`- [ ] ${bullet(o.one)}`] : []), ...o.next.map((x) => `- ${bullet(x)}`)];
  const part = (h: string, rows: readonly string[]) => (rows.length ? ["", `## ${h}`, ...rows] : []);
  return { title, text: [`# ${title}`, ...part("Done", done), ...part("Goes on", o.left.map((x) => `- ${bullet(x)}`)), ...part("Tomorrow", next)].join("\n") };
}
