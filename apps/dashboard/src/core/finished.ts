// Wrap up the day (Labs, `labsWrapup`): what got done today, as a short list that is nice to read and can be copied as text.
// Pure. No scores, no share of a plan, nothing compared with another day.
//
// What each line rests on, so the words claim no more than the data shows:
//   Board   `teamboard.tasks.list.v1` tells when a task last changed, not when it was finished. A task is called finished today
//           only when it was still open earlier today (picked for today in "Plan today", or open when this card read the board)
//           and is in the done column now. Any other one changed today says "in Done, changed today" and no more.
//   Focus   `focus.digest.list.v1`: blocks completed today, their minutes added up by task, or by title for one without a task. A block
//           that ended says nothing about the thing it was for: time on a task or to-do that is finished stands beside it, and
//           all other time ("3 quick things, 45 min") is a list of its own that calls nothing finished.
//   Notes   `notes.todos.ticked.v1`: to-dos that were open at the start of today and are ticked now.
//   Runs    `agent.runs.list.v1`, the latest 20: runs whose status is done and that ended today.
import { cut } from "./cut";
import type { OpenTarget } from "./types";
import { dayOf } from "./days";
import { BOARD_APP, type Board } from "./settle";

export interface FinishedLine { id: string; text: string; note?: string; open: OpenTarget }
/** `finished`: what is known to be done. `focused`: the time given to anything else. */
export interface DayDone { finished: FinishedLine[]; focused: FinishedLine[] }
export interface FocusTime { title: string; task: string; minutes: number }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown, max = 160): string => (typeof v === "string" ? cut(v.replace(/\s+/g, " ").trim(), max) : "");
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

export interface FinishedOf {
  now: number;
  board: Board | null;
  /** Tasks known to have been open earlier today. */
  wasOpen: ReadonlySet<string>;
  focus: readonly FocusTime[];
  ticked: readonly Ticked[];
  runs: { count: number; least: boolean };
}
/** Tasks first, those known to be finished today before the others, then to-dos and agent runs; and apart from them the time focused on anything else. */
export function finishedLines({ now, board, wasOpen, focus, ticked, runs }: FinishedOf): DayDone {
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
  // A block started for a to-do carries its words, so what was focused on and then ticked is one line.
  ticked.forEach((t, i) => { lines.push({ id: `todo:${i}:${t.id}`, text: t.text, note: [t.note ? `to-do in ${t.note}` : "to-do", timeOn("", t.text)].filter(Boolean).join(", "), open: { app: "dev.mini.notes", view: "main", params: { noteId: t.id } } }); });
  if (runs.count) lines.push({ id: "runs", text: `${runs.least ? "At least " : ""}${runs.count} agent ${runs.count === 1 ? "run" : "runs"} finished`, open: { app: "dev.mini.agent", view: "main" } });
  const focused = focus.flatMap((f, i): FinishedLine[] => (used.has(f) ? [] : [{ id: `focus:${i}`, text: f.title || "Focus block", note: f.minutes >= 1 ? lengthWords(f.minutes) : "under a minute", open: { app: "dev.mini.focus", view: "main" } }]));
  return { finished: lines, focused };
}

/** One line of somebody's words as a bullet: without the marks that would make a heading, a quote or a to-do of it where it is pasted. */
const bullet = (t: string): string => t.replace(/[\p{Cc}\u200b\u200e\u200f\u2028-\u202e\u2060-\u2069\ufeff]+/gu, " ").replace(/\s+/g, " ").trim().replace(/^(?:(?:#{1,6}|[>*+-]|\[[ xX]?\])(?:\s+|$))+/, "");
/** Both lists as plain text, whole, with their day. One that is empty is left out. */
export function finishedText({ finished, focused }: DayDone, now: number): string {
  const day = new Date(now).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
  const part = (title: string, lines: readonly FinishedLine[]) => (lines.length ? [[title, ...lines.map((l) => `- ${bullet(l.text)}${l.note ? ` (${bullet(l.note)})` : ""}`)].join("\n")] : []);
  return [...part(`Finished today, ${day}`, finished), ...part(finished.length ? "Focus time" : `Focus time, ${day}`, focused)].join("\n\n");
}
