// A small Portal for the hand-over tests of My tasks: tasks on several boards, their comments, a clock, and answers that can be
// refused or lost. It refuses a stale assignee the way crates/mini-portal does.
import { MiniApiError } from "@mini/sdk";
import type { BoardData, Comment, MyTask, Person } from "../src/core";
import type { BoardApi } from "../src/portal";

export const person = (id: string, name: string): Person => ({ id, name, email: `${id}@x.test`, role: "member" });
export const asha = person("a", "Asha"), ben = person("b", "Ben"), cy = person("c", "Cy");
export const lost = () => new MiniApiError("timeout", "Timed out", 408);
export const refused = (code: string, status: number) => new MiniApiError(code as never, code, status);

export interface BoardIn { write?: boolean; people?: Person[]; fails?: boolean }
export function world(me: Person, boards: Record<string, BoardIn> = { "w1/": {} }) {
  let clock = Date.now();
  const names = new Map([asha, ben, cy].map((p) => [p.id, p]));
  const tasks = new Map<string, MyTask>(), comments = new Map<string, Comment[]>();
  const calls: [string, string, string?][] = [];
  /** What goes wrong, asked before each call: throw to refuse, or answer "lost" to do it and lose the answer. */
  const trouble: { on: (call: string, id: string) => undefined | "lost" | Promise<undefined> } = { on: () => undefined };
  const w = {
    me, calls, trouble, tasks,
    writes: () => calls.filter(([c]) => c === "give" || c === "say"),
    add(id: string, more: Partial<MyTask> & { holder?: Person; by?: Person } = {}): MyTask {
      const { holder = me, by = holder, ...rest } = more, [ws = "", pj = ""] = (Object.keys(boards)[0] ?? "").split("/");
      const t = { id, title: id, workspaceId: ws, projectId: pj || null, column: "doing", columnName: "Doing", done: false, due: null, labels: [], fields: {}, notes: "", createdAt: ++clock, updatedAt: ++clock, commentCount: 0,
        assignee: `user:${holder.id}`, assigneeLabel: holder.name, assignedBy: `user:${by.id}`, scope: { workspace: { id: rest.workspaceId ?? ws, name: "Studio" }, project: null }, ...rest } as unknown as MyTask;
      tasks.set(id, t); comments.set(id, []);
      return t;
    },
    say(id: string, author: Person, body: string, more: Partial<Comment> = {}): Comment {
      const c: Comment = { id: `c${++clock}`, taskId: id, author: { id: author.id, name: author.name }, via: null, body, createdAt: clock, ...more };
      comments.get(id)?.push(c);
      const t = tasks.get(id);
      if (t) tasks.set(id, { ...t, commentCount: (comments.get(id) ?? []).length });
      return c;
    },
    give(id: string, to: Person, by: Person) { const t = tasks.get(id); if (t) tasks.set(id, { ...t, assignee: `user:${to.id}`, assigneeLabel: to.name, assignedBy: `user:${by.id}`, updatedAt: ++clock } as MyTask); },
    comments: (id: string) => [...(comments.get(id) ?? [])],
    said: (id: string) => (comments.get(id) ?? []).map((c) => c.body),
    board(place: string): BoardData {
      const b = boards[place];
      if (!b || b.fails) throw lost();
      return { board: { id: place, workspace: null, project: null, fields: [], cardFields: [], columns: [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }] },
        tasks: [], people: b.people ?? [asha, ben, cy], can: { write: b.write !== false, delete: false, columns: false } } as unknown as BoardData;
    },
    api: {} as BoardApi,
  };
  const task = (id: string) => { const t = tasks.get(id); if (!t) throw refused("not_found", 404); return t; };
  const call = async <T,>(name: string, id: string, what: string | undefined, run: () => T): Promise<T> => {
    calls.push([name, id, ...(what === undefined ? [] : [what])] as [string, string, string?]);
    const t = await trouble.on(name, id);
    const out = run();
    if (t === "lost") throw lost();
    return out;
  };
  w.api = {
    orgTasks: (f?: { assignee?: string }) => call("list", f?.assignee ?? "", undefined, () => [...tasks.values()].filter((t) => !f?.assignee || t.assignee === `user:${me.id}`)),
    task: (id: string) => call("read", id, undefined, () => ({ task: task(id), comments: [...(comments.get(id) ?? [])] })),
    comments: (id: string) => call("comments", id, undefined, () => [...(comments.get(id) ?? [])]),
    addComment: (id: string, body: string, _via?: string, parentId?: string) => call("say", id, body, () => { task(id); return w.say(id, me, body, parentId ? { thread: { parentId, reactions: [] } } : {}); }),
    updateTask: (id: string, p: { assignee: string; due?: string; base: MyTask }) => call(p.due ? "due" : "give", id, p.due ?? p.assignee, () => {
      const t = task(id);
      if (p.due) {
        if (t.due !== p.base.due && t.due !== p.due) throw new MiniApiError("conflict", "A teammate changed due.", 409, { reason: "field_conflict", field: "due", current: t.due });
        const now = { ...t, due: p.due, updatedAt: ++clock };
        tasks.set(id, now);
        return now;
      }
      // As the Portal: the same person twice is no conflict.
      if (t.assignee !== p.base.assignee && t.assignee !== p.assignee) throw new MiniApiError("conflict", "A teammate changed assignee.", 409, { reason: "field_conflict", field: "assignee", current: t.assignee });
      w.give(id, names.get(p.assignee.slice(5)) as Person, me);
      return tasks.get(id);
    }),
  } as unknown as BoardApi;
  return w;
}
