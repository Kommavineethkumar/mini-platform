// Saves what is changed in the table's cells through the board's own saves, one task after another, so that a teammate's newer change,
// work offline and a board's rules count here as they do in the task itself. Until a change is saved its cell already shows it. What
// was done can be taken back in one press, except for a task that somebody has changed since.
import { useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import type { BoardData, Task } from "./core";
import { groupByColumn } from "./core";
import { failure, whyNot } from "./severalTasks";
import type { Change } from "./severalTasks";
import { backOf, cellsIn, changesOf, type CellSet, type TaskEdit } from "./tableCells";
import { UNDO_DELETE_MS, UNDO_MS, type UndoCells } from "./undo";

export interface TableEdits {
  /** What is on its way, by task id. */
  pending: ReadonlyMap<string, CellSet>;
  /** `words`: what the undo bar says, "Due changed". `left`: why some cells were not touched at all. */
  run: (edits: readonly TaskEdit[], words: (cells: number, tasks: number) => string, left?: readonly string[]) => void;
  undo: (u: UndoCells) => void;
}
const NONE: ReadonlyMap<string, CellSet> = new Map();
/** The first reason, and how many more there are. */
const reasons = (all: readonly string[]): string => { const [first = "", ...more] = [...new Set(all)]; return more.length ? `${first} And ${more.length} more.` : first; };

export function useTableEdits(o: {
  board: () => BoardData | null;
  /** The board read again from its source, or null when it could not be. */
  read: () => Promise<BoardData | null>;
  /** Saves everything but the column. Throws when it was not saved or not confirmed. */
  save: (t: Task, set: CellSet) => Promise<Task>;
  move: (t: Task, change: Change, index?: number) => Promise<Task>;
  onUndo: (u: UndoCells) => void;
  /** Something was saved, or not: `milestones` when their counts may have changed. */
  onEnd: (saved: number, failed: boolean, milestones: boolean) => void;
  say: (words: string) => void;
}): TableEdits {
  const [pending, setPending] = useState(NONE);
  const now = useRef(o), queue = useRef<Promise<void>>(Promise.resolve());
  now.current = o;
  const drop = (id: string, set: CellSet) => setPending((m) => { if (m.get(id) !== set) return m; const next = new Map(m); next.delete(id); return next; });

  /** Goes through the tasks one by one until one of them fails for all. */
  const each = async (edits: readonly (TaskEdit & { index?: number | undefined })[], back: boolean) => {
    const made: UndoCells["made"] = [], notes: string[] = [];
    let failed = false, stop = false, milestones = false;
    for (const e of edits) {
      const board = now.current.board();
      let t = board?.tasks.find((x) => x.id === e.id);
      if (!board || stop) { drop(e.id, e.set); continue; }
      if (!t) { notes.push("A task is no longer on this board."); drop(e.id, e.set); continue; }
      const set = changesOf(t, e.set);
      if (!set) { drop(e.id, e.set); continue; }
      const { column, ...rest } = set, done: CellSet = {}, before = t;
      const place = (groupByColumn(board.board.columns, board.tasks)[t.column] ?? []).findIndex((x) => x.id === e.id);
      try {
        if (Object.keys(rest).length) { t = await now.current.save(t, rest); Object.assign(done, rest); }
        if (column !== undefined) {
          const change: Change = { kind: "move", to: column }, why = whyNot(t, t, change, board.board, back);
          if (why) { if (why !== "same") notes.push(why); } else { await now.current.move(t, change, e.index); done.column = column; }
        }
        if (set.milestoneId !== undefined || set.column !== undefined) milestones = true;
      } catch (err) {
        const f = failure(before.title, err);
        failed = true; notes.push(f.text);
        if (!f.goOn) stop = true;
      }
      // What was not saved is not put back either.
      if (Object.keys(done).length) made.push({ id: e.id, title: before.title, set: done, back: backOf(before, done), ...(done.column !== undefined && place >= 0 ? { index: place } : {}) });
      drop(e.id, e.set);
    }
    if (stop) notes.push("The rest was not changed.");
    return { made, notes, failed, milestones };
  };
  const show = (edits: readonly TaskEdit[]) => setPending((m) => { const next = new Map(m); for (const e of edits) next.set(e.id, e.set); return next; });

  return {
    pending,
    run: (edits, words, left = []) => {
      if (!edits.length) { if (left.length) { mini.ui.toast(reasons(left)); now.current.say(reasons(left)); } return; }
      show(edits);
      queue.current = queue.current.then(async () => {
        const r = await each(edits, false), n = r.made.length, cells = r.made.reduce((sum, m) => sum + cellsIn(m.set), 0), [first] = r.made;
        if (n && first) {
          const said = words(cells, n), title = n === 1 ? r.made[0]?.set.title ?? first.title : "";
          now.current.onUndo({ kind: "cells", id: first.id, title, words: said, made: r.made, expires: Date.now() + (n === 1 ? UNDO_MS : UNDO_DELETE_MS) });
          now.current.say(`${said}${title ? `: ${title}` : ""}. Press Control or Command and Z to undo.`);
        }
        const why = [...r.notes, ...left];
        if (r.notes.length) mini.ui.toastError(reasons(why)); else if (left.length) mini.ui.toast(`${left.length} ${left.length === 1 ? "cell was" : "cells were"} left as ${left.length === 1 ? "it was" : "they were"}. ${reasons(left)}`);
        now.current.onEnd(n, r.failed, r.milestones);
      }).catch(() => setPending(NONE));
    },
    undo: (u) => {
      queue.current = queue.current.then(async () => {
        await now.current.read();
        const board = now.current.board(), edits: (TaskEdit & { index?: number | undefined })[] = [];
        let since = 0;
        // The last one first, so every task goes back to the place it had. One that is not as it was left is somebody's newer change.
        for (const m of [...u.made].reverse()) {
          const t = board?.tasks.find((x) => x.id === m.id);
          if (!t || changesOf(t, m.set)) since++;
          else edits.push({ id: m.id, set: m.back, ...(m.index === undefined ? {} : { index: m.index }) });
        }
        show(edits);
        const r = await each(edits, true), n = r.made.length;
        if (n) now.current.say(`${u.words}: undone${n > 1 ? ` for ${n} tasks` : ""}`);
        const notes = [...r.notes, ...(since ? [`${since === 1 ? "One task was" : `${since} tasks were`} changed since, so ${since === 1 ? "it stays" : "they stay"} as ${since === 1 ? "it is" : "they are"}.`] : [])];
        if (notes.length) mini.ui.toast(reasons(notes));
        now.current.onEnd(n, r.failed, r.milestones);
      }).catch(() => setPending(NONE));
    },
  };
}
