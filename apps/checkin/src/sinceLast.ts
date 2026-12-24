// "Draft from my tasks" and "Pick what to include" say only what is new: what was finished since the person's own last
// check-in (or in the last 7 days), what is likely next, and what is truly blocked. Pure: service.ts reads the board, the picks
// and the check-ins.
import { hasLine, parseCheckin, sameWords } from "./checkinBody";
import { oneLine, type Candidate, type Draft, type Task, type Update } from "./core";
import { dayStart, dayString, onDay, plusDays } from "./days";
import { waitWords } from "./inTheWay";
import { lateWords, readTasks, stateOf, type BoardTasks } from "./boardTasks";

/** Without a check-in to go by, and how far ahead a due date counts as next. */
const DAYS = 7;
/** The most tasks written as Up next; the rest are counted. */
export const NEXT_MAX = 7;

/** From when things are new. `checkin` is the person's last one, null when there is none; `unread` when it could not be read. */
export interface Since { at: number; checkin: Update | null; unread?: boolean }
export const sinceOf = (checkin: Update | null, now: number, unread = false): Since =>
  checkin ? { at: checkin.createdAt, checkin } : { at: dayStart(plusDays(dayString(now), -DAYS)), checkin: null, ...(unread ? { unread } : {}) };

/** "Since your check-in on Monday", or "In the last 7 days". */
export const sinceWords = (since: Since, now: number): string => since.checkin ? `Since your check-in ${onDay(since.at, now)}`
  : since.unread ? "Your last check-in could not be read, so this is the last 7 days" : "In the last 7 days";

export interface NewTasks { finished: Task[]; next: Task[]; rest: Task[]; blocked: Task[]; underway: number; late: boolean }

/** The tasks the Board says were picked for today (`teamboard.today.list.v1`), in the person's order. Anything else reads as none. */
export function readPicks(answer: unknown): Task[] {
  const r = answer as { day?: unknown; tasks?: unknown } | null | undefined;
  if (!r || typeof r !== "object" || typeof r.day !== "string" || !Array.isArray(r.tasks)) return [];
  return readTasks(r.tasks.filter(t => (t as { done?: unknown } | null)?.done !== true)) ?? [];
}

export function newTasks(board: BoardTasks, picks: readonly Task[], since: Since, now: number): NewTasks {
  const today = dayString(now), soon = plusDays(today, DAYS);
  const reported = new Set((since.checkin && parseCheckin(since.checkin.body)?.done || []).flatMap(e => [sameWords(e.text), sameWords(e.lines[0] ?? "")]));
  const states = new Map(board.tasks.map(t => [t.id, stateOf(t, board)]));
  const of = (state: string) => board.tasks.filter(t => states.get(t.id) === state);
  // A done task without a time is left out: nothing shows that it is new.
  const finished = of("done").filter(t => (t.updatedAt ?? 0) > since.at && !reported.has(sameWords(`- ${t.title}`))).sort((a, b) => (a.updatedAt ?? 0) - (b.updatedAt ?? 0));
  const byId = new Map(board.tasks.map(t => [t.id, t])), underway = of("underway"), todo = of("todo");
  const dated = [...underway, ...todo].filter(t => t.due && t.due <= soon).sort((a, b) => (a.due ?? "").localeCompare(b.due ?? ""));
  // A pick the list of my tasks does not hold is still the person's plan.
  const likely = [...picks.map(p => byId.get(p.id) ?? p), ...underway, ...dated].filter(t => !["done", "blocked"].includes(states.get(t.id) ?? ""));
  const once = (list: Task[]) => [...new Map(list.map(t => [t.id, t])).values()];
  const all = once([...likely, ...todo]), next = once(likely).slice(0, NEXT_MAX);
  return { finished, next, rest: all.filter(t => !next.includes(t)), blocked: of("blocked"), underway: underway.length, late: all.some(t => !!t.due && t.due < today) };
}

const noted = (title: string, note: string) => note ? `${title} (${note})` : title;

/** What a draft says besides its three boxes: from when, in words what was gathered, and the open tasks it did not list. */
export interface SinceDraft extends Draft { since: number; summary: string; more: string[] }

export function draftSince(board: BoardTasks, picks: readonly Task[], since: Since, now: number): SinceDraft {
  const t = newTasks(board, picks, since, now), today = dayString(now);
  const open = (task: Task) => `- ${noted(task.title, lateWords(task, today))}`;
  const parts = [[t.finished.length, "finished"], [t.underway, "under way"], [t.blocked.length, "blocked"]] as const;
  const counts = parts.flatMap(([n, what]) => n ? [`${n} ${what}`] : []).join(", ");
  return {
    done: t.finished.map(x => `- ${x.title}`).join("\n"), next: t.next.map(open).join("\n"),
    blockers: t.blocked.map(x => `- ${noted(x.title, waitWords(x))}`).join("\n"),
    suggestedHealth: t.blocked.length ? "off_track" : t.late ? "at_risk" : "on_track",
    since: since.at, summary: `${sinceWords(since, now)}: ${counts || "nothing finished, under way or blocked"}`, more: t.rest.map(open),
  };
}

/** The same tasks to pick from: what a draft would write starts picked, and the other open ones are there to add. */
export function boardCandidates(board: BoardTasks, picks: readonly Task[], since: Since, now: number): Candidate[] {
  const t = newTasks(board, picks, since, now), today = dayString(now);
  const item = (task: Task, bucket: Candidate["bucket"], note = "", more: Partial<Candidate> = {}): Candidate =>
    ({ key: `board:${task.id}`, source: "board", bucket, title: oneLine(task.title), ...(note ? { detail: `${note.charAt(0).toUpperCase()}${note.slice(1)}`, line: noted(oneLine(task.title), note) } : {}), ...more });
  const blocked = (task: Task) => { const on = waitWords(task); return item(task, "blockers", on, { detail: on ? `Blocked, ${on}` : "Blocked" }); };
  return [...t.finished.map(x => item(x, "done")), ...t.next.map(x => item(x, "today", lateWords(x, today))), ...t.blocked.map(blocked),
    ...t.rest.map(x => item(x, "today", lateWords(x, today), { rest: true }))];
}

// ------------------------------------------------------------------ putting a draft into the form

export type Words = Pick<Draft, "done" | "next" | "blockers">;
const BOXES = ["done", "next", "blockers"] as const;
export type Box = (typeof BOXES)[number];
export interface AddedLine { box: Box; line: string }

/**
 * Add a draft to what the form holds. Typed text is never changed or said twice, in whichever box it stands. A line an earlier
 * draft wrote (`drafted`), and nobody has changed since, moves when the task has moved on: finished since, or blocked now.
 */
export function addDraft<T extends Words>(form: T, add: Words, drafted: readonly AddedLine[] = []): { form: T; added: AddedLine[] } {
  let next = form;
  const added: AddedLine[] = [];
  for (const box of BOXES) for (const line of add[box].split("\n").filter(l => l.trim())) {
    if (hasLine(next[box], line)) continue;
    const other = BOXES.find(b => b !== box && hasLine(next[b], line));
    if (other) {
      const words = sameWords(line), old = drafted.find(d => d.box === other && sameWords(d.line) === words && next[other].split("\n").includes(d.line));
      if (!old || added.some(a => a.box === other && a.line === old.line)) continue;
      next = takeOut(next, [old]);
      if (hasLine(next[other], line)) continue;
    }
    next = { ...next, [box]: [next[box].replace(/\s+$/, ""), line].filter(Boolean).join("\n") };
    added.push({ box, line });
  }
  return { form: next, added };
}

/** Take lines out again, each once and only while it still reads as it was added. */
export function takeOut<T extends Words>(form: T, lines: readonly AddedLine[]): T {
  let left = form;
  for (const { box, line } of lines) {
    const rows = left[box].split("\n"), at = rows.lastIndexOf(line);
    if (at >= 0) left = { ...left, [box]: rows.filter((_, i) => i !== at).join("\n") };
  }
  return left;
}
