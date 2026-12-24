// The frames and shapes of a team's board that were put on a task that was there already, with "Add to a task…" (addWork.ts). The
// Board keeps those links, in a room of its own, and answers all of one board's in one read; nothing of them is kept here. They get
// the mark of a task made from a shape (TaskMark.tsx). With no Board, an older one that cannot answer this, or one this person may
// not read, there is no mark and nothing else changes.
import { useEffect, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { AGAIN_MS, codeOf, offered, onScreen, READ_MS, REFUSED, whenBack, type TaskPlace, type TaskState } from "./boardTasks";
import { LINK_RULES } from "./links";
import type { ShapeId } from "./model";
import type { ShownTask } from "./TaskMark";
import { isTeamBoard } from "./teamBoards";

export const LIST_LINKED = "teamboard.work.linked.v1";
export type LinkedTasks = ReadonlyMap<ShapeId, readonly TaskState[]>;

const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

/** What the Board answered: the tasks of each shape, in its order. A link to the whole board is on no shape. Null when it is not such an answer. */
export function readLinked(answer: unknown): LinkedTasks | null {
  const links = rec(answer)?.links;
  if (!Array.isArray(links)) return null;
  const out = new Map<ShapeId, TaskState[]>();
  for (const l of links) {
    const go = rec(rec(l)?.back)?.go, t = rec(rec(l)?.task), id = str(t?.id);
    if (!t || !id || typeof go !== "string" || !LINK_RULES.go.test(go)) continue;
    const holder = str(t.assignee), due = str(t.due);
    const state: TaskState = { id, title: str(t.title), column: str(t.column), done: t.done === true, ...(holder ? { holder } : {}), ...(due ? { due } : {}) };
    for (const shape of new Set(go.split(",") as ShapeId[])) {
      const list = out.get(shape);
      if (!list) out.set(shape, [state]); else if (!list.some((x) => x.id === id)) list.push(state);
    }
  }
  return out;
}

/** The marks of the tasks made from shapes with the linked ones after them, and a task that is both once. Null while neither is known. */
export function withLinked(made: readonly ShownTask[] | null, linked: LinkedTasks | null, has: (id: ShapeId) => boolean): ShownTask[] | null {
  if (!made && !linked) return null;
  const out = [...(made ?? [])], there = new Set(out.map((t) => `${t.shape} ${t.task}`));
  for (const [shape, tasks] of linked ?? []) {
    if (!has(shape)) continue;
    for (const state of tasks) if (!there.has(`${shape} ${state.id}`)) out.push({ shape, task: state.id, title: state.title || "Task", standing: { is: "known", state } });
  }
  return out;
}

/**
 * The linked tasks of the canvas board named `board` (its room), on the Board at `place`: read when the board opens and when the
 * person comes back to it, so also after they added one on the Board. Null until then, and where the Board does not say.
 */
export function useLinkedTasks(place: TaskPlace | undefined, board: string | undefined): LinkedTasks | null {
  const here = place && board ? JSON.stringify([place.account, place.org, place.workspace, place.project, board]) : "";
  const [state, setState] = useState<{ here: string; tasks: LinkedTasks | null }>({ here: "", tasks: null });
  useEffect(() => {
    if (!here || !place || !board) return;
    let live = true, busy = false, at = -Infinity;
    const load = async () => {
      if (busy || !onScreen() || Date.now() - at < AGAIN_MS) return;
      busy = true;
      at = Date.now();
      const actions = await offered();
      let tasks: LinkedTasks | null | undefined = actions ? null : undefined;
      if (actions?.has(LIST_LINKED)) tasks = await mini.call<unknown>(LIST_LINKED, { from: "canvas", ...(isTeamBoard(board) ? { board } : {}) }, { context: { ...place }, timeoutMs: READ_MS })
        .then((answer) => readLinked(answer) ?? undefined, (e) => (REFUSED.has(codeOf(e)) ? null : undefined));
      busy = false;
      // An answer that did not come says nothing: what was read before stays.
      if (live && tasks !== undefined) setState({ here, tasks });
    };
    void load();
    const off = whenBack(() => { void load(); });
    return () => { live = false; off(); };
  }, [here]);
  return state.here === here ? state.tasks : null;
}
