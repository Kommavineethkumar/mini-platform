// A team board for tests of repeating tasks, with the portal's own rules for what is saved: a change is taken line by line
// against what the sender last saw (`base`), a deletion is bound to its review, and an answer can be slow or lost.
import { mergeText } from "@mini/sdk";
import type { Board, BoardData, Task } from "../src/core";
import type { BoardApi } from "../src/portal";
import type { NextApi } from "../src/repeatNext";
import { ME, PRIYA, RAHUL, columns } from "./fake-portal";

const copy = <T,>(v: T): T => JSON.parse(JSON.stringify(v));
export const refuse = (code: string, message = code) => Object.assign(new Error(message), { code });

export function teamBoard(o: { review?: boolean; /** Before a call is made and before its answer: may wait, or throw to lose it. */ way?: (at: "ask" | "answer", op: string) => Promise<void> | void } = {}) {
  const tasks: Task[] = [], calls: string[] = [];
  let n = 0, now = 1_000_000;
  const board = { id: "brd_x", workspaceId: "ws_1", projectId: "prj_1", workspace: { id: "ws_1", name: "Engineering" }, project: { id: "prj_1", name: "Mini" }, columns, fields: [], cardFields: [],
    ...(o.review ? { reviewWorkflow: { reviewColumn: "review", doneColumn: "done", reviewerId: ME.id, revision: "r1" } } : {}) } as unknown as Board;
  const one = (id: string): Task => { const t = tasks.find((x) => x.id === id); if (!t) throw refuse("not_found", "Task not found."); return t; };
  const as = (who: { id: string; name: string } = ME) => {
    const call = async <T,>(op: string, run: () => T): Promise<T> => {
      await o.way?.("ask", op);
      calls.push(op);
      const out = copy(run());
      await o.way?.("answer", op);
      return out;
    };
    const update = (id: string, p: Parameters<BoardApi["updateTask"]>[1]) => {
      const t = one(id), sent = copy(p), base = sent.base as Task | undefined;
      let notes = sent.notes;
      if (base && notes !== undefined) {
        const merged = mergeText(base.notes, notes, t.notes);
        if (merged === null) throw refuse("conflict", "A teammate changed notes.");
        notes = merged;
      }
      for (const k of ["title", "column", "due"] as const) if (base && sent[k] !== undefined && base[k] !== t[k] && sent[k] !== t[k]) throw refuse("conflict", `A teammate changed ${k}.`);
      if (sent.via && sent.column === "done" && t.column !== "done") throw refuse("forbidden", "Only a person can move a task to the last column.");
      const next = { ...t, ...(notes === undefined ? {} : { notes: notes.trimEnd() }), ...(sent.title === undefined ? {} : { title: sent.title }), ...(sent.column === undefined ? {} : { column: sent.column }), ...(sent.due === undefined ? {} : { due: sent.due }) };
      if (JSON.stringify(next) !== JSON.stringify(t)) next.updatedAt = Math.max(++now, t.updatedAt + 1);
      tasks[tasks.indexOf(t)] = next;
      return next;
    };
    const api: NextApi & Pick<BoardApi, "moveTask" | "milestones"> = {
      board: () => call("board", (): BoardData => ({ board, tasks, people: [ME, PRIYA, RAHUL], can: { write: true, delete: false, columns: false } })),
      task: (id) => call("task", () => ({ task: one(id), comments: [] })),
      milestones: async () => [],
      updateTask: (id, p) => call("update", () => update(id, p)),
      moveTask: (id, to) => call("move", () => update(id, { column: typeof to === "string" ? to : to.column })),
      createTask: (t) => call("create", () => {
        const at = ++now, assignee = typeof t.assignee === "string" ? t.assignee : null;
        const made: Task = { id: `tsk_${++n}`, boardId: "brd_x", workspaceId: "ws_1", projectId: "prj_1", title: t.title, notes: (t.notes ?? "").trimEnd(), column: t.column ?? "todo", order: n,
          assignee, assigneeLabel: assignee ? [ME, PRIYA, RAHUL].find((p) => assignee === `user:${p.id}`)?.name ?? "Bot" : null, due: t.due ?? null, labels: t.labels ?? [], fields: {}, risk: t.risk ?? null,
          createdBy: { id: who.id, name: who.name }, via: t.via ?? null, createdAt: at, updatedAt: at, commentCount: 0 };
        tasks.push(made);
        return made;
      }),
      deleteTask: async () => { throw new Error("a shared task is deleted with its review"); },
      previewDeletion: (id) => call("preview", () => {
        const t = one(id);
        if (t.createdBy.id !== who.id) throw refuse("forbidden", "Only the person who created this task can delete it.");
        return { taskId: id, title: t.title, commentCount: t.commentCount, reviewedDeletion: JSON.stringify(t) };
      }),
      deleteReviewedTask: (id, review) => call("delete", () => {
        if (JSON.stringify(one(id)) !== review) throw refuse("conflict", "The task changed.");
        tasks.splice(tasks.indexOf(one(id)), 1);
      }),
    };
    return api;
  };
  return { as, tasks, calls, reviews: new Map<string, string>(), board, data: (): BoardData => copy({ board, tasks, people: [ME, PRIYA, RAHUL], can: { write: true, delete: false, columns: false } }), clock: () => now, later: (ms: number) => { now += ms; } };
}
