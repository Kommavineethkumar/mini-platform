import type { WorkerCtx } from "@mini/sdk/worker";
import type { Actor } from "@mini/sdk/worker";
import { addressParts, type TaskAssignee } from "@mini/types";
import type { BoardData, Comment, FieldDef, Milestone, Person, Task, MyTask } from "../src/core";

export const ME: Person = { id: "usr_me", name: "Vinny Kumar", email: "vinny@acme.test", role: "developer" };
export const PRIYA: Person = { id: "usr_priya", name: "Priya Raman", email: "priya@acme.test", role: "admin" };
export const RAHUL: Person = { id: "usr_rahul", name: "Rahul Mehta", email: "rahul@acme.test", role: "member" };
export const columns = [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "review", name: "Review" }, { id: "done", name: "Done" }];

export const fields: FieldDef[] = [
  { id: "priority", name: "Priority", type: "select", options: [{ id: "low", label: "Low", color: "gray" }, { id: "high", label: "High", color: "red" }] },
  { id: "points", name: "Story points", type: "number", min: 0, max: 100 },
  { id: "owner", name: "Owner", type: "person" },
  { id: "customer", name: "Customer", type: "text", required: true },
];

export interface Call { method: string; path: string; body?: any }

/** The slice of the portal's Team board API the worker uses, in memory, with the portal's response shapes and errors. */
export function fakePortal(opts: { canWrite?: boolean; fields?: FieldDef[]; milestones?: Milestone[]; /** Projects of another workspace of the same person. */ /** This person's tasks in the whole organisation. With it, the workspace's own board is no project's. */ orgTasks?: MyTask[]; elsewhere?: string[]; /** Paths that contain a key answer with that status instead. */ fails?: Record<string, number> } = {}) {
  const defs = opts.fields ?? [];
  const tasks: Task[] = [];
  const comments: Comment[] = [];
  const calls: Call[] = [];
  /** Shared rooms by path, as the portal answers one: `{id: {value, seq, by, at}}`, or `{tomb: true, …}` for what was removed. */
  const rooms = new Map<string, Record<string, unknown>>();
  let n = 0;
  const people = [ME, PRIYA, RAHUL];
  const nameOf = (id: string) => people.find((p) => p.id === id)?.name ?? id;
  const err = (status: number, code: string, message: string, detail?: unknown) => ({ status, body: { error: { code, message, ...(detail ? { detail } : {}) } } });
  /** The portal's assignee rules in miniature: an address (a bot keeps the name it was given), or the old objects. */
  const toAssignee = (a: any, label?: string): TaskAssignee => {
    if (!a) return { assignee: null, assigneeLabel: null };
    if (a.kind === "agent") return { assignee: null, assigneeLabel: a.name };
    const address = a.kind === "user" ? `user:${a.id}` : a;
    const p = addressParts(address);
    if (!p) throw new Error(`fake portal: not an address ${JSON.stringify(a)}`);
    return { assignee: address, assigneeLabel: p.kind === "user" ? nameOf(p.id) : label ?? p.bot };
  };

  /** The portal's field rules in miniature: keys by id or name, options by label or id, people by id, required on create. */
  function applyFields(t: Task, input: Record<string, any>, creating: boolean): { status: number; body: any } | null {
    for (const [k, raw] of Object.entries(input)) {
      const d = defs.find((x) => x.id === k || x.name.toLowerCase() === k.toLowerCase());
      if (!d) return err(400, "invalid_input", `This board has no field '${k}'.`);
      if (raw === null) { delete t.fields[d.id]; continue; }
      if (d.type === "select") {
        const o = d.options!.find((x) => x.id === raw || x.label.toLowerCase() === String(raw).toLowerCase());
        if (!o) return err(400, "invalid_input", `${d.name}: '${raw}' is not an option. Options: ${d.options!.map((x) => x.label).join(", ")}.`);
        t.fields[d.id] = o.id;
      } else if (d.type === "number") {
        const n = Number(raw);
        if (Number.isNaN(n) || (d.max !== undefined && n > d.max) || (d.min !== undefined && n < d.min)) return err(400, "invalid_input", `${d.name}: enter a number between ${d.min} and ${d.max}.`);
        t.fields[d.id] = n;
      } else if (d.type === "person") {
        const p = people.find((x) => x.id === raw);
        if (!p) return err(400, "invalid_input", `${d.name}: '${raw}' is not a member of this board.`);
        t.fields[d.id] = p.id;
      } else t.fields[d.id] = String(raw);
    }
    if (creating) {
      const d = defs.find((x) => x.required && !x.hidden && t.fields[x.id] === undefined);
      if (d) return err(400, "invalid_input", `${d.name} is required.`);
    }
    return null;
  }

  function handle(method: string, rawPath: string, body: any): { status: number; body: any } {
    const [path, query = ""] = rawPath.split("?");
    const q = new URLSearchParams(query);
    for (const [part, status] of Object.entries(opts.fails ?? {})) if (path?.includes(part)) return err(status, status === 404 ? "not_found" : "internal", "The portal says no.");
    if (method === "GET" && opts.orgTasks && /^orgs\/[^/]+\/tasks$/.test(path ?? "")) return { status: 200, body: { tasks: opts.orgTasks } };
    if (method === "GET" && path === "me") return { status: 200, body: { user: ME } };
    if (method === "GET" && /^workspaces\/[^/]+\/projects$/.test(path)) return { status: 200, body: { projects: [{ id: "prj_1", name: "Apollo", status: "active" }, { id: "prj_2", name: "Borealis", status: "active" }] } };
    if (method === "GET" && /^orgs\/[^/]+\/collab\//.test(path ?? "")) return { status: 200, body: { v: 1, head: 1, entries: rooms.get(path ?? "") ?? {}, arrangement: {} } };
    if (method === "POST" && /^orgs\/[^/]+\/collab\/.*\/ops$/.test(path ?? "")) {
      // As mini-portal's collab service: a write is numbered, one that expected another state is turned down, and a viewer may not write.
      if (opts.canWrite === false) return err(403, "forbidden", "You have read-only access to this room.");
      const at = (path ?? "").slice(0, -"/ops".length), room = rooms.get(at) ?? {};
      const applied: unknown[] = [], rejected: unknown[] = [];
      (body.ops as { op: string; id: string; value: unknown; ifSeq?: number }[]).forEach((op, i) => {
        const live = room[op.id] as { seq: number; tomb?: true } | undefined;
        if (op.op !== "set" || (op.ifSeq !== undefined && op.ifSeq !== (live && !live.tomb ? live.seq : 0))) { rejected.push({ i, code: op.op === "set" ? "conflict" : "invalid" }); return; }
        const seq = Math.max(0, ...Object.values(room).map((r) => (r as { seq?: number } | null)?.seq ?? 0)) + 1;
        room[op.id] = { value: op.value, seq, by: ME.id, at: seq };
        applied.push({ i, seq });
      });
      rooms.set(at, room);
      return { status: 200, body: { applied, rejected } };
    }
    if (method === "GET" && /^(workspaces|projects)\/[^/]+\/board$/.test(path)) {
      let list = tasks.slice();
      const a = q.get("assignee");
      if (a === "me") list = list.filter((t) => t.assignee === `user:${ME.id}`);
      else if (a === "bots") list = list.filter((t) => (t.assignee ? addressParts(t.assignee)?.kind === "bot" : !!t.assigneeLabel));
      else if (a === "unassigned") list = list.filter((t) => !t.assignee && !t.assigneeLabel);
      else if (a?.startsWith("agent:")) list = list.filter((t) => !t.assignee && t.assigneeLabel === a.slice(6));
      else if (a) list = list.filter((t) => t.assignee === a);
      if (q.get("label")) list = list.filter((t) => t.labels.some((l) => l.toLowerCase() === q.get("label")!.toLowerCase()));
      if (q.get("q")) list = list.filter((t) => `${t.title} ${t.notes}`.toLowerCase().includes(q.get("q")!.toLowerCase()));
      const data: BoardData = {
        board: { id: "brd_x", workspace: opts.elsewhere?.some((id) => path === `projects/${id}/board`) ? { id: "ws_2", name: "Finance" } : { id: "ws_1", name: "Engineering" }, project: opts.orgTasks && path.startsWith("workspaces/") ? null : { id: "prj_1", name: "Mini 1.4" }, columns, fields: defs, cardFields: defs.slice(0, 2).map((d) => d.id), template: null, onboarded: true },
        tasks: list, people, can: { write: opts.canWrite !== false, delete: false, columns: false },
      };
      return { status: 200, body: data };
    }
    if (method === "GET" && /^(workspaces|projects)\/[^/]+\/milestones$/.test(path ?? "")) return { status: 200, body: { milestones: opts.milestones ?? [] } };
    const mutating = method !== "GET";
    if (mutating && opts.canWrite === false) return err(403, "forbidden", "You don't have permission to do that here.");
    if (method === "POST" && /^(workspaces|projects)\/[^/]+\/tasks$/.test(path)) {
      if (!body?.title?.trim()) return err(400, "invalid_input", "A task title must be 1–200 characters.");
      const col = body.column ?? "todo";
      const t: Task = {
        id: `tsk_${++n}`, boardId: "brd_x", workspaceId: "ws_1", projectId: "prj_1", title: body.title.trim(), notes: body.notes ?? "", column: col,
        order: tasks.filter((x) => x.column === col).length, ...toAssignee(body.assignee, body.assigneeLabel), due: body.due ?? null, labels: body.labels ?? [],
        fields: {}, createdBy: { id: ME.id, name: ME.name }, via: body.via ?? null, createdAt: 1000 + n, updatedAt: 1000 + n, commentCount: 0,
        ...(body.milestoneId ? { milestoneId: body.milestoneId } : {}), risk: body.risk ?? "low",
      };
      const bad = applyFields(t, body.fields ?? {}, true);
      if (bad) return bad;
      tasks.push(t);
      return { status: 200, body: { task: t } };
    }
    const m = /^tasks\/([^/]+)(?:\/(comments))?$/.exec(path ?? "");
    if (m) {
      const t = tasks.find((x) => x.id === m[1]);
      if (!t) return err(404, "not_found", "Task not found.");
      if (method === "PATCH") {
        // As mini-portal's `check_base`: a field that is neither what the writer saw nor what they ask for was changed by a teammate.
        for (const k of ["title", "column", "due"] as const) if (body.base && k in body && k in body.base && t[k] !== body.base[k] && t[k] !== body[k]) return err(409, "conflict", `A teammate changed ${k}. Review the latest task before saving.`, { reason: "field_conflict", field: k, current: t[k] });
        for (const k of ["title", "notes", "column", "due", "labels", "milestoneId", "risk"] as const) if (k in body) (t as any)[k] = body[k];
        if ("assignee" in body) Object.assign(t, toAssignee(body.assignee, body.assigneeLabel));
        if (body.fields) { const bad = applyFields(t, body.fields, false); if (bad) return bad; }
        t.updatedAt += 1;
        return { status: 200, body: { task: t } };
      }
      if (method === "GET" && m[2] === "comments") return { status: 200, body: { comments: comments.filter((c) => c.taskId === t.id) } };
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
  return { ctxFor, tasks, comments, calls, rooms };
}
