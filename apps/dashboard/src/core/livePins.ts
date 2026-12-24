// Pinned things that stay alive: which task, event, note or chat a pinned tile is about, what its app says of it now, and the words
// the tile shows. Pure. The pin itself stays the copy that was sent (core/pins.ts); this is only what was read since, through the
// read-only actions the apps offer. What cannot be read is told apart from what is gone: only the app's own word makes a thing gone.
import { dayShown, daysLeft, leftWords } from "./dates";
import { whenIn } from "@mini/sdk/write-down";
import { cutAtLine, isDay, noteLines, NOTE_MAX, type LiveRef, type NoteLine, type NotePin } from "./pins";
import type { ActionRef } from "./types";

/** How often a tile that is about something elsewhere is read again. */
export const LIVE_SEC = 60;

export type LiveKind = LiveRef["k"];

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const id = (v: unknown): string | undefined => (typeof v === "string" && v !== "" && v.length <= 200 ? v : undefined);
const text = (v: unknown, max: number): string | undefined => { const t = typeof v === "string" ? v.replace(/\s+/g, " ").trim() : ""; return t ? t.slice(0, max) : undefined; };

export interface LiveTask { k: "task"; s: "ok"; id: string; title: string; column: string; columnId: string; due: string | null; done: boolean; /** The column a tick moves it to; absent when a tick is not this person's to give here. */ doneColumn?: string; blocked?: boolean }
export interface LiveEvent { k: "event"; s: "ok"; /** Absent when Schedule keeps the words to itself: the pin's own title stands. */ title?: string; start: number; end: number; repeats?: boolean }
export interface LiveNote { k: "note"; s: "ok"; title?: string; text: string; cut?: boolean; updatedAt: number }
export interface LiveChat { k: "chat"; s: "ok"; run?: "running" | "waiting" | "error" }
/** `text`: the start of a file that is words; `picture`: one that is shown, as an address made from it here; neither: only what it is and how large. */
export interface LiveFile { k: "file"; s: "ok"; kind: string; size: number; text?: string; picture?: string }
/** `gone`: its app says it is not there. `away`: the app could not be asked now, so the copy stands. */
export type Live = LiveTask | LiveEvent | LiveNote | LiveChat | LiveFile | { k: LiveKind; s: "gone" } | { k: LiveKind; s: "away" };
export const isLive = (v: unknown): v is Live => isObj(v) && typeof v.k === "string" && typeof v.s === "string";

// ---------------------------------------------------------------- what the apps answer (never trusted)
/** `teamboard.tasks.list.v1`. The last column is the finished one, as on the board itself; one with a review, or a team's, is finished there, not here. */
export function readTask(out: unknown, taskId: string): Live {
  if (!isObj(out) || !Array.isArray(out.tasks) || !isObj(out.board) || !Array.isArray(out.board.columns)) return { k: "task", s: "away" };
  const t = out.tasks.find((x) => isObj(x) && x.id === taskId) as Record<string, unknown> | undefined;
  if (!t) return { k: "task", s: out.tasks.length >= TASKS_MAX ? "away" : "gone" };
  const last = out.board.columns[out.board.columns.length - 1] as unknown, review = id(out.board.doneColumn);
  const finished = review ?? (isObj(last) ? id(last.id) : undefined), columnId = id(t.columnId) ?? "";
  const done = !!finished && columnId === finished, blocked = t.blocked === true;
  return {
    k: "task", s: "ok", id: taskId, title: text(t.title, 200) ?? "Task", column: text(t.column, 60) ?? "", columnId, due: isDay(t.due) ? t.due : null, done,
    ...(finished && !review && !blocked && out.board.readOnly !== true && out.board.finishOnBoard !== true ? { doneColumn: finished } : {}), ...(blocked ? { blocked } : {}),
  };
}
export const TASKS_MAX = 500;

/** `schedule.event.when.v1`. */
export function readEvent(out: unknown): Live {
  if (!isObj(out) || typeof out.found !== "boolean" || typeof out.problem === "string") return { k: "event", s: "away" };
  if (!out.found) return { k: "event", s: out.incomplete === true ? "away" : "gone" };
  const { start, end } = out;
  if (typeof start !== "number" || typeof end !== "number" || !Number.isFinite(start) || !Number.isFinite(end)) return { k: "event", s: "away" };
  const title = text(out.title, 160);
  return { k: "event", s: "ok", start, end: Math.max(start, end), ...(title ? { title } : {}), ...(out.repeats === true ? { repeats: true } : {}) };
}

/** `notes.get.v1`: the note as it reads now, cut where a tile cuts. */
export function readNote(out: unknown): Live {
  const n = isObj(out) && isObj(out.note) ? out.note : null;
  if (!n || typeof n.text !== "string") return { k: "note", s: "away" };
  const whole = n.text.replace(/\r\n?/g, "\n").trimEnd(), short = whole.length > NOTE_MAX ? cutAtLine(whole, NOTE_MAX) : whole;
  const title = text(n.title, 160);
  return { k: "note", s: "ok", text: short, updatedAt: typeof n.updatedAt === "number" ? n.updatedAt : 0, ...(title ? { title } : {}), ...(short !== whole ? { cut: true } : {}) };
}
/** What Notes says of a note that was deleted or is in Trash (apps/notes/src/worker.ts); anything else it refuses for is no such word. */
export const noteIsGone = (message: string): boolean => /^No note with id\b|\bin Trash\b/.test(message);

/** `agent.runs.list.v1`: whether the chat works, waits for the person or stopped on a problem. Quiet when its last run is simply done. */
export function readChat(out: unknown, conversationId: string): Live {
  const runs = isObj(out) && Array.isArray(out.runs) ? out.runs.filter((r): r is Record<string, unknown> => isObj(r) && r.conversationId === conversationId) : null;
  if (!runs) return { k: "chat", s: "away" };
  const last = runs.sort((a, b) => Number(b.startedAt ?? 0) - Number(a.startedAt ?? 0))[0]?.status;
  const run = last === "running" || last === "waiting" ? last : last === "error" || last === "interrupted" ? "error" : undefined;
  return { k: "chat", s: "ok", ...(run ? { run } : {}) };
}

/** The most a picture may weigh to be shown on a tile: it goes through as text, and a tile is small. */
export const PICTURE_MAX = 6 * 1024 * 1024;
const FILE_TEXT_MAX = 4_000;
/** `files.read.v1`: what kind of file it is, how large, and its first lines when it is words. */
export function readFile(out: unknown): Live {
  const p = isObj(out) && isObj(out.preview) ? out.preview : null;
  if (!isObj(out) || !p || typeof p.kind !== "string") return { k: "file", s: "away" };
  const size = typeof out.size === "number" && out.size >= 0 ? out.size : 0, words = typeof p.content === "string" ? p.content : typeof p.source === "string" ? p.source : undefined;
  const rows = Array.isArray(p.rows) ? p.rows.slice(0, 20).filter(Array.isArray).map((r) => r.map(String).join("  ·  ")).join("\n") : undefined, t = (words ?? rows)?.replace(/\r\n?/g, "\n").trimEnd();
  return { k: "file", s: "ok", kind: p.kind, size, ...(t ? { text: t.length > FILE_TEXT_MAX ? cutAtLine(t, FILE_TEXT_MAX) : t } : {}) };
}
const PICTURES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);
/** `files.picture.read.v1` as an address an `<img>` takes. Only the four kinds Files hands over, and only letters of base64. */
export const pictureUrl = (out: unknown): string | undefined =>
  isObj(out) && typeof out.mediaType === "string" && PICTURES.has(out.mediaType) && typeof out.data === "string" && /^[A-Za-z0-9+/]+={0,2}$/.test(out.data) ? `data:${out.mediaType};base64,${out.data}` : undefined;
/** Files answered that there is no such file. A Mini without Files answers the same of the action, so it has to be here (`filesHere`). */
export const fileIsGone = (code: string, filesHere: boolean): boolean => filesHere && code === "not_found";

/** "PDF, 240 KB". */
export function fileWords(path: string, kind: string, size: number): string {
  const end = /\.([a-z0-9]{1,5})$/i.exec(path)?.[1]?.toUpperCase(), what = kind === "image" ? "Picture" : end ? `${end} file` : "File";
  const weight = size >= 1024 * 1024 ? `${(size / 1024 / 1024).toFixed(size >= 10 * 1024 * 1024 ? 0 : 1)} MB` : size >= 1024 ? `${Math.round(size / 1024)} KB` : size ? `${size} bytes` : "";
  return [what, weight].filter(Boolean).join(", ");
}

// ---------------------------------------------------------------- a pinned note
const bare = (s: string): string => s.replace(/^#{1,6}\s+/, "").replace(/[*_`]/g, "").replace(/\s+/g, " ").trim();
const words = (s: string): string => s.replace(/\[[xX]\]/g, "[ ]").replace(/\s+/g, " ").trim();

/**
 * True when the words that were sent are only a part of the note (a selection): that copy never follows the note. It can be told
 * only while the note is as it was when the copy was made; `at` is when.
 */
export const isPart = (pin: NotePin, now: LiveNote): boolean =>
  pin.at !== undefined && now.updatedAt > 0 && now.updatedAt <= pin.at && !pin.cut && !now.cut && words(pin.text) !== words(now.text);

/** A live note's rows. A first line that only repeats the title is not drawn, and every row keeps the number of its line in the note. */
export function liveLines(note: Pick<LiveNote, "text" | "title">): NoteLine[] {
  const lines = note.text.split("\n"), first = lines.findIndex((l) => l.trim());
  if (first >= 0 && note.title && bare(lines[first]) === bare(note.title) && lines.some((l, i) => i > first && l.trim())) lines[first] = "";
  return noteLines(lines.join("\n"));
}
/** Ticking a box on the tile ticks it in the note, the way Notes' own to-do widget does. */
export const tickNote = (noteId: string, row: { at: number; text: string }, done: boolean, workspace: string): ActionRef => ({
  id: "notes.todo.set.v1", label: done ? "Tick" : "Open again", done: done ? "Ticked in the note." : "Open again in the note.",
  input: { id: noteId, line: row.at, text: row.text, done, ...(workspace ? { expectedWorkspace: workspace } : {}) },
});

// ---------------------------------------------------------------- a pinned task
const MOVE = "teamboard.task.update.v1";
/** The task's tick: to the finished column, with the way back to the one it stood in. Undefined when it is not to be given here. */
export function tickTask(t: LiveTask): ActionRef | undefined {
  if (t.done || !t.doneColumn) return undefined;
  return { id: MOVE, label: "Mark done", input: { id: t.id, column: t.doneColumn }, done: "Marked done.", ...(t.columnId ? { undo: { id: MOVE, input: { id: t.id, column: t.columnId } } } : {}) };
}
/** "Due Mon, Dec 28, in 4 days", "Was due Mon, Dec 21, 3 days late". */
export function dueWords(due: string | null, now: number): { text: string; tone?: "late" | "now" } | undefined {
  const left = due ? daysLeft(due, now) : null;
  if (!due || left === null) return undefined;
  if (left < 0) return { text: `Was due ${dayShown(due, now)}, ${-left} ${left === -1 ? "day" : "days"} late`, tone: "late" };
  if (left < 2) return { text: `Due ${leftWords(left)}`, ...(left === 0 ? { tone: "now" as const } : {}) };
  return { text: `Due ${dayShown(due, now)}, ${leftWords(left)}` };
}

/** When the pinned event is, as far as the copy says: its day from the way back, its time from the words. Used while Schedule cannot be asked. */
export function eventFromPin(pin: NotePin, ref: { day: string }, now: number): { start: number; end: number; allDay: boolean } {
  const time = /T(\d{2}):(\d{2})$/.exec(whenIn(pin.text.split("\n")[0] ?? "", now)?.start ?? "");
  const [y, m, d] = ref.day.split("-").map(Number);
  const start = new Date(y, m - 1, d, time ? Number(time[1]) : 0, time ? Number(time[2]) : 0).getTime();
  return { start, end: time ? start : new Date(y, m - 1, d + 1).getTime(), allDay: !time };
}
