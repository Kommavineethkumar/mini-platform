import type { WorkerCtx } from "@mini/sdk/worker";
import type { Actor } from "@mini/sdk/worker";
import type { BoardData, Comment, Person, Task } from "../src/core";

export const ME: Person = { id: "usr_me", name: "Vinny Kumar", email: "vinny@acme.test", role: "developer" };
export const PRIYA: Person = { id: "usr_priya", name: "Priya Raman", email: "priya@acme.test", role: "admin" };
export const RAHUL: Person = { id: "usr_rahul", name: "Rahul Mehta", email: "rahul@acme.test", role: "member" };
export const columns = [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "review", name: "Review" }, { id: "done", name: "Done" }];

export interface Call { method: string; path: string; body?: any }

/** The slice of the portal's Team board API the worker uses, in memory, with the portal's response shapes and errors. */
export function fakePortal(opts: { canWrite?: boolean } = {}) {
  const tasks: Task[] = [];
  const comments: Comment[] = [];
  const calls: Call[] = [];
  let n = 0;
  const people = [ME, PRIYA, RAHUL];
  const nameOf = (id: string) => people.find((p) => p.id === id)?.name ?? id;
  const err = (status: number, code: string, message: string) => ({ status, body: { error: { code, message } } });
  const toAssignee = (a: any): Task["assignee"] => (!a ? null : a.kind === "agent" ? { kind: "agent", name: a.name } : { kind: "user", id: a.id, name: nameOf(a.id) });

  function handle(method: string, rawPath: string, body: any): { status: number; body: any } {
    const [path, query = ""] = rawPath.split("?");
    const q = new URLSearchParams(query);
    if (method === "GET" && path === "me") return { status: 200, body: { user: ME } };
    if (method === "GET" && /^(workspaces|projects)\/[^/]+\/board$/.test(path!)) {
      let list = tasks.slice();
      const a = q.get("assignee");
      if (a === "me") list = list.filter((t) => t.assignee?.kind === "user" && t.assignee.id === ME.id);
      else if (a === "agents") list = list.filter((t) => t.assignee?.kind === "agent");
      else if (a === "unassigned") list = list.filter((t) => !t.assignee);
      else if (a?.startsWith("user:")) list = list.filter((t) => t.assignee?.kind === "user" && t.assignee.id === a.slice(5));
      else if (a?.startsWith("agent:")) list = list.filter((t) => t.assignee?.kind === "agent" && t.assignee.name === a.slice(6));
      if (q.get("label")) list = list.filter((t) => t.labels.some((l) => l.toLowerCase() === q.get("label")!.toLowerCase()));
      if (q.get("q")) list = list.filter((t) => `${t.title} ${t.notes}`.toLowerCase().includes(q.get("q")!.toLowerCase()));
      const data: BoardData = {
        board: { id: "brd_x", workspace: { id: "ws_1", name: "Engineering" }, project: { id: "prj_1", name: "Mini 1.4" }, columns },
        tasks: list, people, can: { write: opts.canWrite !== false, delete: false, columns: false },
      };
      return { status: 200, body: data };
    }
    const mutating = method !== "GET";
    if (mutating && opts.canWrite === false) return err(403, "forbidden", "You don't have permission to do that here.");
    if (method === "POST" && /^(workspaces|projects)\/[^/]+\/tasks$/.test(path!)) {
      if (!body?.title?.trim()) return err(400, "invalid_input", "A task title must be 1–200 characters.");
      const col = body.column ?? "todo";
      const t: Task = {
        id: `tsk_${++n}`, boardId: "brd_x", workspaceId: "ws_1", projectId: "prj_1", title: body.title.trim(), notes: body.notes ?? "", column: col,
        order: tasks.filter((x) => x.column === col).length, assignee: toAssignee(body.assignee), due: body.due ?? null, labels: body.labels ?? [],
        createdBy: { id: ME.id, name: ME.name }, via: body.via ?? null, createdAt: 1000 + n, updatedAt: 1000 + n, commentCount: 0,
      };
      tasks.push(t);
      return { status: 200, body: { task: t } };
    }
    const m = /^tasks\/([^/]+)(?:\/(comments))?$/.exec(path ?? "");
    if (m) {
      const t = tasks.find((x) => x.id === m[1]);
      if (!t) return err(404, "not_found", "Task not found.");
      if (method === "PATCH") {
        for (const k of ["title", "notes", "column", "due", "labels"] as const) if (k in body) (t as any)[k] = body[k];
        if ("assignee" in body) t.assignee = toAssignee(body.assignee);
        t.updatedAt += 1;
        return { status: 200, body: { task: t } };
      }
      if (method === "POST" && m[2] === "comments") {
        if (!body?.body?.trim()) return err(400, "invalid_input", "A comment is 1–4000 characters.");
        const c: Comment = { id: `tcm_${++n}`, taskId: t.id, author: { id: ME.id, name: ME.name }, via: body.via ?? null, body: body.body.trim(), createdAt: 5000 + n };
        comments.push(c); t.commentCount++;
        return { status: 200, body: { comment: c } };
      }
    }
    return err(404, "not_found", `No such endpoint: ${method} ${path}`);
  }

  function ctxFor(actor: Actor = { kind: "user" }, context = { account: "acct_1", org: "org_1", workspace: "acct_1/ws_1", project: "acct_1/prj_1" } as any): WorkerCtx {
    return {
      actor, context, settings: {}, log: () => {},
      invoke: async () => { throw new Error("not used"); },
      async cap(capability: string, op: string, args: any) {
        if (capability !== "portal.api") throw new Error(`capability ${capability} was not declared`);
        expectOp(op);
        args = JSON.parse(JSON.stringify(args)); // what crosses the host boundary: undefined keys vanish
        calls.push({ method: args.method, path: args.path, body: args.body });
        return handle(args.method, args.path, args.body) as any;
      },
    };
  }
  const expectOp = (op: string) => { if (op !== "request") throw new Error(`unknown op ${op}`); };
  return { ctxFor, tasks, comments, calls };
}
