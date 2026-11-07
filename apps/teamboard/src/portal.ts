// The one place that knows the portal's Team board API (docs/PORTAL_API.md § Team board).
// It talks through a `PortalClient`: the view uses the host proxy (`mini.portal.request`), the worker uses the
// `portal.api` capability. Both reach the same portal as the signed-in person.
import { bare, scopeBase } from "./core";
import type { AssigneeIn, BoardData, Comment, Ctx, MyTask, Task } from "./core";

export interface PortalClient {
  request<T = any>(method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE", path: string, body?: unknown): Promise<T>;
}

const enc = encodeURIComponent;
export function qs(o: Record<string, string | number | undefined | null>): string {
  const p = Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== "").map(([k, v]) => `${enc(k)}=${enc(String(v))}`);
  return p.length ? `?${p.join("&")}` : "";
}

export interface ListFilter { assignee?: string; column?: string; label?: string; q?: string }
export interface NewTask { title: string; notes?: string; column?: string; assignee?: AssigneeIn | null; due?: string | null; labels?: string[]; via?: string }
export interface TaskPatch { title?: string; notes?: string; column?: string; index?: number; assignee?: AssigneeIn | null; due?: string | null; labels?: string[] }

export class NoBoardError extends Error {
  code = "invalid_input";
  constructor() {
    super("Team board works in an organisation workspace. Switch to one in the sidebar first.");
  }
}

export function boardApi(c: PortalClient, ctx: Ctx) {
  const base = () => {
    const b = scopeBase(ctx);
    if (!b) throw new NoBoardError();
    return b;
  };
  return {
    board: (f: ListFilter = {}) => c.request<BoardData>("GET", `${base()}/board${qs({ ...f })}`),
    createTask: (t: NewTask) => c.request<{ task: Task }>("POST", `${base()}/tasks`, t).then((r) => r.task),
    updateTask: (id: string, patch: TaskPatch) => c.request<{ task: Task }>("PATCH", `/tasks/${enc(id)}`, patch).then((r) => r.task),
    moveTask: (id: string, column: string, index?: number) => c.request<{ task: Task }>("POST", `/tasks/${enc(id)}/move`, { column, index }).then((r) => r.task),
    deleteTask: (id: string) => c.request("DELETE", `/tasks/${enc(id)}`),
    task: (id: string) => c.request<{ task: Task; comments: Comment[] }>("GET", `/tasks/${enc(id)}`),
    comments: (id: string) => c.request<{ comments: Comment[] }>("GET", `/tasks/${enc(id)}/comments`).then((r) => r.comments),
    addComment: (id: string, body: string, via?: string) => c.request<{ comment: Comment }>("POST", `/tasks/${enc(id)}/comments`, { body, via }).then((r) => r.comment),
    /** Tasks across the org's boards that the caller can read (the My tasks panel). */
    orgTasks: (f: ListFilter = {}) => {
      const org = bare(ctx.org);
      if (!org) throw new NoBoardError();
      return c.request<{ tasks: MyTask[] }>("GET", `/orgs/${enc(org)}/tasks${qs({ ...f })}`).then((r) => r.tasks);
    },
  };
}
export type BoardApi = ReturnType<typeof boardApi>;
