// The one task that follows a finished one that repeats. A board has no way to say "make this once", so the finished task
// itself is the lock: its line "Repeats …" is changed to "Repeated …, being made, <a word of ours>" with what the line was, and
// a board takes such a change from one window only. Whoever got it makes the task, and then writes which one it is. Two
// windows, a teammate, an agent and a second try after a lost answer all go through the same door, so there is never a second
// one. If the work stops half way there is none, the finished task says so, and "Make the next one" there looks for it first.
//
// Taking the finished task out of Done goes the other way: the next one is taken away while nobody has touched it, and the
// task repeats again; else it stays and goes on with the pattern, and this one is an ordinary task. Pure: the board is handed in.
import { boardDoneColumn, explain, isBotTask } from "./core";
import type { BoardData, Milestone, Task } from "./core";
import { copyOf } from "./duplicate";
import type { BoardApi, NewTask } from "./portal";
import { dayWords, nextDate, notesBody, readMark, repeatOf, repeatWords, setMark, withMark } from "./repeat";
import type { Mark, Repeat } from "./repeat";
import { mayHaveSaved } from "./severalTasks";
import { NOTES_MAX, openSteps } from "./steps";

export type NextApi = Pick<BoardApi, "board" | "task" | "updateTask" | "createTask" | "deleteTask" | "previewDeletion" | "deleteReviewedTask">;
export interface NextCtx {
  /** The board as it is known here: its columns, fields, people and tasks. */
  data: BoardData;
  milestones: readonly Milestone[];
  meId: string;
  /** The local day, `YYYY-MM-DD`. */
  today: string;
  /** An agent or an app that does this for the person, for the note on what it writes. */
  by?: { via?: string; viaApp?: string };
  /** A task other things are linked to is one somebody has touched. */
  linked?: (id: string) => boolean;
}
export type Next =
  /** Nothing to do: it does not repeat, or it is no longer finished. */
  | { kind: "none" }
  /** The next one is there. `made` when it was made just now, here; else somebody else has it. */
  | { kind: "next"; finished: Task; due: string; made: Task | null; /** What it still needs, in words, or "". */ needs: string }
  /** It may be there or not, or it was refused: the finished task keeps the way to try again. */
  | { kind: "failed"; finished: Task; text: string };
export type Back =
  | { kind: "none" }
  /** The next one is gone and this task repeats again (`task` as it is now). */
  | { kind: "back"; task: Task; gone: string | null; due: string }
  | { kind: "stays"; task: Task; due: string; text: string };

const TRIES = 5;
const claimWord = (): string => Math.random().toString(36).slice(2, 10).padEnd(6, "0");
/** A claim this old belongs to a window that is gone. */
export const CLAIM_MS = 60_000;
/** Whether the next one was never made, or not written down: the finished task offers to make it. */
export function owed(t: Pick<Task, "notes" | "updatedAt">, now: number): boolean {
  const m = readMark(t.notes);
  return !!m && (m.on || (!m.ref && now - t.updatedAt > CLAIM_MS));
}

/** The column the next one starts in: the chosen one while the board has it, else the first. */
function startColumn(rule: Repeat, data: BoardData): string {
  const done = boardDoneColumn(data.board), open = data.board.columns.filter((c) => c.id !== done);
  const name = rule.column?.toLowerCase();
  return (open.find((c) => c.name.toLowerCase() === name) ?? open[0] ?? data.board.columns[0])?.id ?? "";
}
/** The next task: the same work, all of it open again, due on `due`. */
export function nextTask(t: Task, rule: Repeat, due: string, c: NextCtx): NewTask {
  const first = startColumn(rule, c.data);
  const copy = copyOf({ ...t, column: first }, { board: c.data.board, people: c.data.people, milestones: c.milestones, meId: c.meId, today: c.today, doneColumn: boardDoneColumn(c.data.board), firstColumn: first });
  return { ...copy, due, notes: withMark(openSteps(notesBody(t.notes)), { on: true, rule }), ...c.by };
}
/** A bot starts on what it is given at once, not on its date, so it is not given the next one by itself. */
const needsWords = (t: Task, made: NewTask): string =>
  !(t.assignee || t.assigneeLabel) || made.assignee ? "" : isBotTask(t) ? "It has nobody yet, because a bot would start on it now." : "It has nobody yet.";

const here = (t: Task | null | undefined, id: string): t is Task => !!t && t.id === id && typeof t.notes === "string";
async function readTask(api: NextApi, id: string): Promise<Task | null | undefined> {
  try { const { task } = await api.task(id); return here(task, id) ? task : undefined; }
  catch (e) { return isGone(e) ? null : undefined; }
}
const isGone = (e: unknown): boolean => { const x = e as { code?: unknown; status?: unknown }; return x?.code === "not_found" || x?.status === 404; };

/** Changes the line of a task while it still is what `from` takes; null when it is not, or the board does not say. */
async function changeLine(api: NextApi, seen: Task, c: NextCtx, from: (m: Mark | null, t: Task) => boolean, to: Mark): Promise<{ ok: true; task: Task } | { ok: false; task: Task; error?: unknown }> {
  let t = seen;
  for (let i = 0; i < TRIES; i++) {
    if (!from(readMark(t.notes), t)) return { ok: false, task: t };
    const notes = setMark(t.notes, to);
    if (notes.length > NOTES_MAX && notes.length > t.notes.length) return { ok: false, task: t, error: new Error("Its notes are full. Shorten them first.") };
    let error: unknown;
    try {
      const saved = await api.updateTask(t.id, { notes, base: t, ...c.by });
      if (here(saved, t.id) && said(saved, to)) return { ok: true, task: saved };
      error = new Error("Board could not confirm this change.");
    } catch (e) {
      error = e;
      if (!mayHaveSaved(e) && (e as { code?: unknown }).code !== "conflict") return { ok: false, task: t, error };
    }
    // Turned down because it changed, or the answer was lost: the board says what it is now. Ours is told by its own word.
    const now = await readTask(api, t.id);
    if (!now) return { ok: false, task: t, error };
    if (said(now, to)) return { ok: true, task: now };
    t = now;
  }
  return { ok: false, task: t, error: new Error("The task kept changing. Try again.") };
}
const said = (t: Task, m: Mark): boolean => JSON.stringify(readMark(t.notes)) === JSON.stringify(m);

/** The next one, if it is on the board although nobody wrote down which it is: the same work, pattern and date, and no other's. */
function findMade(tasks: readonly Task[], t: Task, rule: Repeat, due: string, done: string | undefined): Task | undefined {
  const others = new Set(tasks.flatMap((x) => { const m = x.id === t.id ? null : readMark(x.notes); return m && !m.on && m.ref ? [m.ref] : []; }));
  return tasks.find((x) => x.id !== t.id && x.column !== done && x.title === t.title && x.due === due && !others.has(x.id) && x.createdAt >= t.createdAt && sameRule(repeatOf(x.notes), rule));
}
const sameRule = (a: Repeat | null, b: Repeat): boolean => !!a && repeatWords(a) === repeatWords(b);

/**
 * Makes the task that follows `t`, which has just been finished. `again`: somebody pressed "Make the next one" on one that
 * was left half way, so a claim that has gone cold is taken over.
 */
export async function makeNext(api: NextApi, t: Task, c: NextCtx, again = false, clock: () => number = Date.now): Promise<Next> {
  const done = boardDoneColumn(c.data.board), claim = claimWord();
  const first = readMark(t.notes);
  if (!first || t.column !== done) return { kind: "none" };
  const rule = first.rule, due = first.on ? nextDate(rule, t.due, c.today) : first.next;
  const open = (m: Mark | null, x: Task): boolean => !!m && x.column === done && sameRule(m.rule, rule) && (m.on || (again && !m.ref && clock() - x.updatedAt > CLAIM_MS));
  const got = await changeLine(api, t, c, open, { on: false, rule, next: due, ref: "", claim });
  if (!got.ok) {
    const has = readMark(got.task.notes);
    if (got.error) return { kind: "failed", finished: got.task, text: explain(got.error) };
    return has && !has.on && got.task.column === done ? { kind: "next", finished: got.task, due: has.next, made: null, needs: "" } : { kind: "none" };
  }
  let finished = got.task, made: Task | undefined;
  const mine = (m: Mark | null): boolean => !!m && !m.on && m.claim === claim;
  const wanted = nextTask(finished, rule, due, c), needs = needsWords(finished, wanted);
  try {
    if (!first.on) made = findMade((await api.board()).tasks, finished, rule, due, done);
    if (!made) {
      const saved = await api.createTask(wanted);
      if (typeof saved?.id !== "string" || !saved.id || saved.id === t.id) throw new Error("Board could not confirm the next task.");
      made = saved;
    }
  } catch (e) {
    // The answer was lost: the board says whether it was made. It is not sent a second time by itself.
    if (mayHaveSaved(e)) {
      const tasks = await api.board().then((b) => b.tasks, () => null);
      made = tasks ? findMade(tasks, finished, rule, due, done) : undefined;
      if (!made) return { kind: "failed", finished, text: `${explain(e)} Open the finished task to check, and to make the next one from there.` };
    } else {
      const undone = await changeLine(api, finished, c, mine, { on: true, rule });
      return { kind: "failed", finished: undone.task, text: explain(e) };
    }
  }
  const noted = await changeLine(api, finished, c, mine, { on: false, rule, next: due, ref: made.id, claim: "" });
  finished = noted.task;
  // This took so long that somebody else took it over, or took the task back: theirs counts, and this one goes.
  const now = readMark(finished.notes);
  if (!noted.ok && !noted.error && !mine(now)) {
    if (now && !now.on && now.ref === made.id) return { kind: "next", finished, due, made: null, needs: "" };
    await remove(api, made.id, c, []);
    return now && !now.on ? { kind: "next", finished, due: now.next, made: null, needs: "" } : { kind: "none" };
  }
  // It left Done while the next one was being made: whoever took it out could not see that one yet.
  if (finished.column !== done) {
    const back = await takeBack(api, finished, c, made.id);
    if (back.kind === "back") return { kind: "none" };
  }
  return { kind: "next", finished, due, made, needs };
}

/** Takes a next task away that nobody has touched: "" when it is gone now, null when it already was, else why it stays. */
async function remove(api: NextApi, id: string, c: NextCtx, tasks: readonly Task[]): Promise<string | null> {
  const CHANGED = "It was already changed.", UNREAD = "The board could not be read to take it away.";
  const seen = await readTask(api, id);
  if (!seen) return seen === null ? null : UNREAD;
  const untouched = seen.updatedAt === seen.createdAt && seen.commentCount === 0 && !seen.blockedBy?.length && !c.linked?.(id) && !tasks.some((x) => x.blockedBy?.some((b) => b.id === id));
  if (!untouched) return CHANGED;
  try {
    if (c.data.board.personal) await api.deleteTask(id);
    else {
      if (c.by?.via) return "Only a person can take it away.";
      const review = await api.previewDeletion?.(id);
      if (!review || !api.deleteReviewedTask) return "This portal cannot take it away.";
      // The portal turns this down when the task is no longer as it was in the review, and it was untouched before that.
      const still = await readTask(api, id);
      if (still && still.updatedAt !== seen.updatedAt) return CHANGED;
      await api.deleteReviewedTask(id, review.reviewedDeletion);
    }
    return "";
  } catch (e) {
    // An older portal has no such review, and says so in the same way as for a task that is gone.
    if (isGone(e)) return (await readTask(api, id)) ? "This portal cannot take it away." : null;
    if (mayHaveSaved(e) && (await readTask(api, id)) === null) return "";
    const code = (e as { code?: unknown }).code;
    return code === "forbidden" ? "Somebody else made it, so they can delete it." : code === "conflict" ? CHANGED : explain(e);
  }
}

/** What `t` says about its next one after it left Done: that one goes, or it stays. `known`: which it is, when that is known. */
export async function takeBack(api: NextApi, t: Task, c: NextCtx, known = "", clock: () => number = Date.now): Promise<Back> {
  const done = boardDoneColumn(c.data.board), fresh = await readTask(api, t.id);
  const task = fresh ?? t, m = readMark(task.notes);
  if (fresh === null || !m || m.on || task.column === done) return { kind: "none" };
  const stays = (why: string): Back => ({ kind: "stays", task, due: m.next, text: `The next one, due ${dayWords(m.next, c.today)}, stays. ${why}` });
  let tasks: readonly Task[] = c.data.tasks, id = m.ref || known;
  if (!id) {
    // Somebody is making it right now: they see that this one has left Done, and take it back themselves.
    if (clock() - task.updatedAt <= CLAIM_MS) return { kind: "none" };
    const now = await api.board().catch(() => null);
    if (!now) return stays("The board could not be read to take it away.");
    tasks = now.tasks;
    id = findMade(tasks, task, m.rule, m.next, done)?.id ?? "";
  }
  if (id) {
    const out = await remove(api, id, c, tasks);
    if (out === null) return { kind: "none" }; // deleted by somebody: the pattern ended there
    if (out) return stays(out);
  }
  const back = await changeLine(api, task, c, (x) => !!x && !x.on && x.next === m.next && (!x.ref || x.ref === id), { on: true, rule: m.rule });
  return { kind: "back", task: back.task, gone: id || null, due: m.next };
}
