// Wrap up the day (Labs, `labsWrapup`): making the changes one after another through the Board's own actions, and putting them
// back. The board is read again first, a task somebody changed meanwhile is left as it is and named, and Undo touches only what
// nobody has changed since. Pure: the Board is handed in (wrapUpState.ts).
import type { Board, Moved, Step, Task } from "./settle";

export interface SettleBoard {
  /** The person's own tasks, read again. */
  read: () => Promise<Board>;
  /** One change to one task, with the Board's answer. It waits when a rule of Mini asks the person first. */
  update: (input: { id: string; due?: string | null; column?: string }) => Promise<unknown>;
  /** Puts tasks in the plan of a day, or takes them out; the ids it really changed. */
  pick: (day: string, change: { add?: string[]; remove?: string[] }) => Promise<string[]>;
  /** Still the same board, and nobody pressed Stop. */
  goOn: () => boolean;
  now: () => number;
}
export interface SettleEnd { notes: string[]; /** Ids put back, or found to be back already. */ back: string[]; /** Changed since, so left alone. */ kept: string[]; stopped: boolean }

/** Answers can take minutes when a rule asks: past this the board is read again before the next change. */
const READ_AGAIN_MS = 60_000;
const quoted = (title: string): string => `“${title}”`;
const codeOf = (e: unknown): string => String((e as { code?: unknown } | null)?.code ?? "");
/** The answer was lost on its way back, so the change may have been made. */
const unsure = (e: unknown): boolean => ["timeout", "upstream_error", "network_error"].includes(codeOf(e));

/** Why everything after this one is left alone too, in words, or "" when it is about this task only. */
function stops(e: unknown): string {
  switch (codeOf(e)) {
    case "request_denied": return "You did not allow it, so the rest was left as it is.";
    case "request_expired": return "The question was not answered in time, so the rest was left as it is.";
    case "denied_by_rule": return "A rule in Mini does not let the Dashboard change your board.";
    case "capability_not_granted": case "capability_not_declared": return "The Dashboard is not allowed to use other apps, so nothing more was changed. You can allow it on its page in the Library.";
    case "unauthenticated": case "network_error": return "Mini could not be reached, so the rest was left as it is. Try again.";
    case "timeout": case "upstream_error": return "The board did not answer, so the rest was left as it is. Try again.";
    default: return "";
  }
}
const stampOf = (out: unknown): number | null => {
  const at = (out as { task?: { updatedAt?: unknown } } | null)?.task?.updatedAt;
  return typeof at === "number" && Number.isFinite(at) && at > 0 ? Math.floor(at) : null;
};
const UNREAD = "The board could not be read just now, so nothing was changed. Try again.";
const CUT = "The rest was left as it is.";

class Reader {
  private at = -Infinity;
  private board: Board | null = null;
  constructor(private from: SettleBoard) {}
  /** The board, read again when the last answer is old. */
  async now(fresh = false): Promise<Board> {
    if (fresh || !this.board || this.from.now() - this.at > READ_AGAIN_MS) { this.board = await this.from.read(); this.at = this.from.now(); }
    return this.board;
  }
  async task(id: string, fresh = false): Promise<Task | undefined> { return (await this.now(fresh)).tasks.find((t) => t.id === id); }
}

/** Why this step is not made: null when it can be, "same" when it already is so. */
function whyNot(s: Exclude<Step, { kind: "leave" }>, t: Task | undefined, b: Board): string | null {
  if (!t) return `${quoted(s.title)} is no longer one of your tasks here.`;
  if (t.done) return s.kind === "done" ? "same" : `${quoted(t.title)} is done by now, so it was left as it is.`;
  if (s.kind === "done") return b.review || t.blocked || t.column !== s.from ? `${quoted(t.title)} has changed since, so it was left as it is.` : null;
  if (s.kind === "due" && t.due === s.to) return "same";
  if (t.due !== s.was) return `${quoted(t.title)} has a new due date by now, so it was left as it is.`;
  // Another name can mean another thing to do by now, so the person sees it as it reads today first.
  return t.title === s.title ? null : `${quoted(s.title)} is called ${quoted(t.title)} by now, so it was left as it is.`;
}

/** Makes the steps. `made` is told of each change as soon as it is one, so that a closed window loses nothing. */
export async function runSettle(steps: readonly Step[], from: SettleBoard, made: (m: Moved) => void, at: (n: number, of: number) => void): Promise<SettleEnd> {
  const reader = new Reader(from), end: SettleEnd = { notes: [], back: [], kept: [], stopped: false };
  let some = false;
  const keep = (m: Moved) => { some = true; made(m); };
  const todo = steps.filter((s): s is Exclude<Step, { kind: "leave" }> => s.kind !== "leave"), plan = new Map<string, Moved[]>();
  try { if (todo.length) await reader.now(); } catch { return { ...end, notes: [UNREAD], stopped: true }; }
  // "The rest" is all of it when nothing was changed before the stop.
  const stop = (why: string) => { end.notes.push(some ? why : why.replace("so the rest was left as it is", "so nothing was changed").replace(CUT, "Nothing was changed.")); end.stopped = true; };
  for (const [i, s] of todo.entries()) {
    if (!from.goOn()) { stop(CUT); break; }
    at(i + 1, todo.length);
    let t: Task | undefined, b: Board;
    try { b = await reader.now(); t = await reader.task(s.id); } catch { stop(CUT); break; }
    const why = whyNot(s, t, b);
    if (why === "same") continue;
    if (why !== null || !t) { end.notes.push(why ?? ""); continue; }
    const entry = { id: s.id, title: t.title, was: s.was, kind: s.kind };
    if (s.kind === "pick") { plan.set(s.to, [...(plan.get(s.to) ?? []), { ...entry, to: s.to, stamp: t.changed || null }]); continue; }
    let m: Moved;
    const as = (stamp: number | null): Moved => (s.kind === "done" ? { ...entry, to: "", from: s.from, stamp } : { ...entry, to: s.to, stamp });
    try { m = as(stampOf(await from.update(s.kind === "done" ? { id: s.id, column: b.doneColumn } : { id: s.id, due: s.to }))); }
    catch (e) {
      const all = stops(e);
      let found: Task | undefined, looked = false;
      if (unsure(e)) try { found = await reader.task(s.id, true); looked = true; } catch { /* the board does not say */ }
      if (found && (s.kind === "done" ? found.done : found.due === s.to)) { keep(as(found.changed || null)); if (s.kind === "due" && s.pick) plan.set(s.to, [...(plan.get(s.to) ?? []), as(found.changed || null)]); continue; }
      if (!from.goOn()) { stop(CUT); break; }
      if (!all) { end.notes.push(`${quoted(t.title)}: ${(e as { message?: string })?.message || "it could not be changed. Try again."}`); continue; }
      stop(unsure(e) && !looked ? `${all} ${quoted(t.title)} may have changed all the same.` : all);
      break;
    }
    keep(m);
    if (s.kind === "due" && s.pick) plan.set(s.to, [...(plan.get(s.to) ?? []), m]);
  }
  // The plans last, one call for a day. A task with a new date is carried over even when its place in the plan is not.
  for (const [day, list] of plan) {
    const only = list.filter((m) => m.kind === "pick");
    if (end.stopped) break;
    try {
      const added = new Set(await from.pick(day, { add: list.map((m) => m.id) }));
      for (const m of list) if (added.has(m.id)) keep({ ...m, planned: true }); else if (m.kind === "pick") keep(m);
    } catch (e) {
      if (only.length) end.notes.push(`${only.length === 1 ? quoted(only[0]?.title ?? "") : `${only.length} tasks`} could not be put in your plan. ${stops(e) || (e as { message?: string })?.message || "Try again."}`);
    }
  }
  return end;
}

/** Puts back what `runSettle` changed, each exactly as it was, and only where nobody changed it since. */
export async function runUndo(moved: readonly Moved[], from: SettleBoard, at: (n: number, of: number) => void): Promise<SettleEnd> {
  const reader = new Reader(from), end: SettleEnd = { notes: [], back: [], kept: [], stopped: false };
  try { if (moved.some((m) => m.kind !== "pick")) await reader.now(); } catch { return { ...end, notes: ["The board could not be read just now, so nothing was put back. Try again."], stopped: true }; }
  const stop = (why: string) => { end.notes.push(why); end.stopped = true; };
  const back = new Set<string>();
  for (const [i, m] of moved.entries()) {
    if (!from.goOn()) { stop(CUT); break; }
    at(i + 1, moved.length);
    if (m.kind === "pick") { back.add(m.id); continue; }
    let t: Task | undefined;
    try { t = await reader.task(m.id); } catch { stop(CUT); break; }
    if (!t) { end.notes.push(`${quoted(m.title)} is no longer one of your tasks here, so it was left as it is.`); end.kept.push(m.id); continue; }
    if (m.kind === "done" ? !t.done && t.column === m.from : t.due === m.was) { back.add(m.id); continue; }
    if (m.stamp === null ? (m.kind === "done" ? !t.done : t.due !== m.to) : t.changed !== m.stamp) { end.notes.push(`${quoted(t.title)} has changed since, so it was left as it is.`); end.kept.push(m.id); continue; }
    try { await from.update(m.kind === "done" ? { id: m.id, column: m.from ?? "" } : { id: m.id, due: m.was || null }); back.add(m.id); }
    catch (e) {
      const all = stops(e);
      if (!from.goOn()) { stop(CUT); break; }
      if (!all) { end.notes.push(`${quoted(t.title)}: ${(e as { message?: string })?.message || "it could not be put back. Try again."}`); continue; }
      stop(all);
      break;
    }
  }
  // Out of the plan goes only what this put there, and only for a task that is back.
  const plan = new Map<string, string[]>();
  for (const m of moved) if (m.planned && back.has(m.id)) plan.set(m.to, [...(plan.get(m.to) ?? []), m.id]);
  for (const [day, ids] of plan) {
    try { await from.pick(day, { remove: ids }); }
    catch (e) {
      for (const m of moved) if (m.kind === "pick" && ids.includes(m.id)) back.delete(m.id);
      end.notes.push(`Your plan could not be put back. ${stops(e) || (e as { message?: string })?.message || "Try again."}`);
    }
  }
  end.back = [...back];
  return end;
}
