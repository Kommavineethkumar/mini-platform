// Adding the copy of one time a task comes round (Labs), once. The board is read first, and the rule as it is kept: another
// window may have dealt with it, or a teammate may have added the same task. The rule then notes that a copy is on its way
// before anything is sent, so an answer that is lost, or a window that closes, is looked for on the board next time.
import { copyOf } from "./duplicate";
import type { CopyFrom } from "./duplicate";
import { dayString, explain, fieldsPatch, visibleFields } from "./core";
import type { BoardData, FieldValues, Task } from "./core";
import type { NewTask } from "./portal";
import { dealtWith, fromSeed, thereAlready, withRule } from "./comesRound";
import type { Rule, Rules } from "./comesRound";
import { mayHaveSaved } from "./severalTasks";

/** Another window that began this long ago is no longer at it. */
export const ON_ITS_WAY_MS = 60_000;

export interface RoundPorts {
  /** This window, by a name no other has. */
  window: string;
  /** The board read again from its source. Throws when it could not be. */
  read: () => Promise<BoardData>;
  /** Makes one task and shows it on the board. Throws when it was not confirmed. */
  make: (t: NewTask) => Promise<Task>;
  /** A task that turned out to be there. */
  found: (t: Task) => void;
  /** Changes what is kept, over what is stored by then. Null from `edit` leaves it as it is, and is the answer. Throws when it could not be kept. */
  change: (edit: (k: Rules) => Rules | null) => Promise<Rules | null>;
  copy: (board: BoardData, today: string) => CopyFrom;
}
export type RoundEnd =
  /** `new`: made here now; otherwise it was on the board. `kept` false: the rule could not be moved on. */
  | { kind: "on-board"; task: Task; new: boolean; kept: boolean }
  /** Another window dealt with this time, or stopped the rule. */
  | { kind: "elsewhere" }
  | { kind: "not"; error: string };

/** The task to make: as Duplicate makes it, due today. From what was kept when the last one is gone. */
export function copyFor(r: Rule, tasks: readonly Task[], from: CopyFrom, values: FieldValues = {}): NewTask {
  const { due: _was, ...copy } = copyOf(tasks.find((t) => t.id === r.task) ?? fromSeed(r), from);
  const known = from.board.columns.some((c) => c.id === copy.column);
  const fields = { ...copy.fields, ...fieldsPatch(visibleFields(from.board.fields), {}, values) };
  return { ...copy, column: known ? copy.column ?? from.firstColumn : from.firstColumn, due: from.today, ...(Object.keys(fields).length ? { fields } : {}) };
}

/** Rules whose copy this window is adding right now: the list can be closed and opened again on the way. */
const underWay = new Set<string>();

export async function addRound(p: RoundPorts, seen: Rule, values: FieldValues): Promise<RoundEnd> {
  if (underWay.has(seen.id)) return { kind: "not", error: "This one is being added already. Wait a moment." };
  underWay.add(seen.id);
  try { return await addOnce(p, seen, values); } finally { underWay.delete(seen.id); }
}

async function addOnce(p: RoundPorts, seen: Rule, values: FieldValues): Promise<RoundEnd> {
  const today = dayString(new Date());
  let board: BoardData;
  try { board = await p.read(); } catch (e) { return { kind: "not", error: `Nothing was added, because the board could not be read. ${explain(e)}` }; }
  const mine = (k: Rules) => k.rules.find((r) => r.id === seen.id);
  let was: Rule | undefined, copy: NewTask | undefined, busy = false;
  let kept: Rules | null;
  try {
    kept = await p.change((k) => {
      was = mine(k); busy = false;
      if (!was || was.next !== seen.next) return null;
      const t = was.trying, age = t ? Date.now() - t.at : 0;
      if (t && t.by !== p.window && age >= 0 && age < ON_ITS_WAY_MS) { busy = true; return null; }
      copy = copyFor(was, board.tasks, p.copy(board, today), values);
      return withRule(k, { ...was, trying: { by: p.window, at: Date.now(), title: copy.title, due: today } });
    });
  } catch { return { kind: "not", error: "Nothing was added. This device could not note that a copy is on its way, so it might have been added twice. Try again." }; }
  if (busy) return { kind: "not", error: "Another window is adding this one. Look again in a minute." };
  if (!kept || !was || !copy) return { kind: "elsewhere" };
  const rule = was, sent = copy, wanted = [{ title: sent.title, due: today }, ...(rule.trying ? [rule.trying] : [])], all = kept;

  const settle = async (task: Task, fresh: boolean): Promise<RoundEnd> => {
    const done = await p.change((k) => { const r = mine(k); return r && r.next === seen.next ? withRule(k, dealtWith(r, today, task)) : null; }).then(() => true, () => false);
    return { kind: "on-board", task, new: fresh, kept: done };
  };
  const there = thereAlready(board.tasks, rule, all, wanted);
  if (there) { p.found(there); return settle(there, false); }
  try { return await settle(await p.make(sent), true); }
  catch (e) {
    if (!mayHaveSaved(e)) {
      // Turned down: nothing is on its way. A copy that may have been made before stays noted, so it is still looked for.
      await p.change((k) => { const r = mine(k); if (r?.trying?.by !== p.window) return null; const { trying: _none, ...rest } = r; return withRule(k, rule.trying ? { ...rest, trying: rule.trying } : rest); }).catch(() => { /* it goes by itself after a minute */ });
      return { kind: "not", error: `It was not added. ${explain(e)}` };
    }
    let now: BoardData;
    try { now = await p.read(); } catch { return { kind: "not", error: `${explain(e)} The board could not be read to see whether it was added. Try again: Mini looks for it on the board first.` }; }
    const late = thereAlready(now.tasks, rule, all, wanted);
    if (late) { p.found(late); return settle(late, true); }
    return { kind: "not", error: `It may not have been added. ${explain(e)} Try again: Mini looks for it on the board first.` };
  }
}
