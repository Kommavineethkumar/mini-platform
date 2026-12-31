// @vitest-environment happy-dom
// "Recently deleted…" on a team's board, and Undo after a delete there: the Portal keeps the task (docs/PORTAL_API.md § Deleted tasks).
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Ctx, Task } from "../src/core";
import type { GoneTask } from "../src/portal";

const h = vi.hoisted(() => ({ request: vi.fn(), toast: vi.fn(), toastError: vi.fn(), kv: new Map<string, unknown>() }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  view: { id: "main" }, context: { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" }, settings: {},
  kv: { get: async (k: string) => structuredClone(h.kv.get(k)), set: async (k: string, v: unknown) => { h.kv.set(k, structuredClone(v)); }, delete: async () => {} },
  call: async () => ({}), ui: { toast: h.toast, toastError: h.toastError, openView() {} },
  on: () => () => {}, onActive: () => () => {}, activeInterval: () => () => {}, portal: { request: h.request }, request: async () => ({ comments: [] }),
} }));
vi.mock("../src/live", async (original) => ({ ...(await original<object>()), useLiveSync: () => false }));
vi.mock("../src/sidebar", () => ({ syncSidebar: vi.fn(async () => {}), onSidebarActivate: () => () => {} }));
document.hasFocus = () => true;

import { Board } from "../src/Board";
import { goneLine } from "../src/DeletedTasks";

const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("not on the page"); return v; };
const CTX = { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" } as Ctx;
let root: HTMLElement, rows: Task[], gone: (GoneTask & { was: Task })[], can: Record<string, boolean>, fail: string;
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });
const press = async (n: HTMLElement | null | undefined) => { await act(async () => { must(n).focus(); must(n).click(); }); await settle(); };
const card = (id: string) => root.querySelector<HTMLElement>(`[data-task="${id}"]`);
const button = (name: string, within: ParentNode = document) => [...within.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name && !b.disabled);
const dialog = () => [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].at(-1);
const menu = async () => { await press(button("More")); return [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].map((m) => m.textContent?.trim()); };
const openGone = async () => { await menu(); await press([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((m) => m.textContent?.includes("Recently deleted"))); await vi.waitFor(() => expect(dialog()?.textContent).toContain("Recently deleted tasks"), { timeout: 5000 }); await settle(); };

const task = (id: string, title: string, order: number): Task => ({ id, title, order, boardId: "b1", workspaceId: "ws_1", projectId: "prj_1", column: "todo", notes: "", assignee: null, assigneeLabel: null, due: null, labels: [], fields: {},
  createdBy: { id: "u1", name: "Ravi" }, via: null, createdAt: 1, updatedAt: 1, commentCount: 0 });
const goneOf = (was: Task, by: GoneTask["deletedBy"], comments: number, canForget = true) => ({ id: was.id, title: was.title, comments, deletedAt: Date.now() - 3_600_000, deletedBy: by, column: "To do", canForget, was });

const there = (id: string) => { const t = rows.find((x) => x.id === id); if (!t) throw Object.assign(new Error("Task not found."), { code: "not_found", status: 404 }); return t; };

beforeEach(async () => {
  root = document.createElement("div"); document.body.append(root);
  h.kv.clear(); fail = "";
  rows = [task("a", "First", 0), task("b", "Second", 1)];
  gone = [goneOf(task("x", "Fix the login page", 1), { id: "u2", name: "Priya" }, 2), goneOf(task("y", "Hers", 0), { id: "ana", name: "Ana" }, 1, false)];
  can = { write: true, delete: true, columns: true, restore: true };
  h.request.mockImplementation(async (_a: string, method: string, path: string) => {
    const [, id, what] = /tasks\/([^/]+)\/?([^/]*)/.exec(path) ?? [];
    if (method === "GET" && path.endsWith("/board")) return structuredClone({ board: { id: "b1", orgId: "org_1", workspaceId: "ws_1", projectId: "prj_1", onboarded: true, fields: [], columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }] }, tasks: rows, people: [], can });
    if (method === "GET" && path.endsWith("/board/deleted")) return { tasks: gone.map(({ was: _, ...g }) => g) };
    if (method === "GET" && what === "deletion-review") return { taskId: id, title: must(rows.find((t) => t.id === id)).title, commentCount: 0, reviewedDeletion: "a".repeat(64) };
    if (method === "POST" && what === "deletion-review") { const was = must(rows.find((t) => t.id === id)); rows = rows.filter((t) => t !== was); gone.unshift(goneOf(was, { id: "ana", name: "Ana" }, 0)); return { ok: true }; }
    if (method === "POST" && what === "restore") {
      if (fail) throw Object.assign(new Error(fail), { code: "conflict", status: 409 });
      if (!gone.some((t) => t.id === id)) throw Object.assign(new Error("That deleted task is no longer kept."), { code: "not_found", status: 404 });
      const g = must(gone.find((t) => t.id === id)); gone = gone.filter((t) => t !== g); rows = [...rows, { ...g.was, updatedAt: 9 }].sort((p, q) => p.order - q.order); return { task: structuredClone(g.was) };
    }
    if (method === "DELETE" && what === "deleted") { gone = gone.filter((t) => t.id !== id); return { ok: true }; }
    if (method === "GET") return path.includes("/milestones") ? { milestones: [] } : path.includes("/comments") ? { comments: [] } : id ? { task: there(id), comments: [] } : { user: { id: "ana", name: "Ana" } };
    return {};
  });
});
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); document.body.innerHTML = ""; h.toast.mockClear(); h.toastError.mockClear(); });
const mount = async () => { await act(async () => { render(<Board ctx={CTX} />, root); }); await vi.waitFor(() => expect(card("a")).toBeTruthy(), { timeout: 5000 }); await settle(); };

describe("Recently deleted on a team's board", () => {
  it("lists who deleted what, brings one back and ends another only for who may", async () => {
    await mount(); await openGone();
    const d = must(dialog());
    expect(d.textContent).toContain("Everyone who can edit this board sees these.");
    expect(d.textContent).toMatch(/Fix the login page.*Deleted by Priya.*In To do · 2 comments/);
    expect(d.textContent).toMatch(/Hers.*Deleted by you.*1 comment/);
    expect(button("Delete Hers for good", d)).toBeUndefined();
    await press(button("Bring back Fix the login page", d));
    await vi.waitFor(() => expect(card("x")).toBeTruthy());
    expect(d.textContent).not.toContain("Deleted by Priya");
    expect(d.querySelector('[role="status"]')?.textContent).toBe("Brought back: Fix the login page");
  });

  it("asks before it deletes one for good, and says why one did not come back", async () => {
    await mount(); await openGone();
    fail = "This board is full (2000 tasks). Delete finished tasks first.";
    await press(button("Bring back Fix the login page"));
    expect(dialog()?.textContent).toContain(fail);
    await press(button("Delete Fix the login page for good"));
    expect(dialog()?.textContent).toContain("Delete it for good, with its comments? Nobody can bring it back then.");
    expect(gone).toHaveLength(2);
    await press(button("Delete Fix the login page for good"));
    expect(gone.map((g) => g.id)).toEqual(["y"]);
    expect(dialog()?.querySelector("ul")?.textContent).not.toContain("Fix the login page");
    await press(button("Close"));
    await settle();
    expect(document.activeElement?.getAttribute("aria-label")).toBe("More");
  });

  it("brings a task back when a teammate did so a moment before, and says when it is really gone", async () => {
    await mount(); await openGone();
    const was = must(gone[0]).was;
    gone = gone.slice(1); rows = [...rows, was]; // Priya was first
    await press(button("Bring back Fix the login page"));
    await vi.waitFor(() => expect(card("x")).toBeTruthy());
    expect(dialog()?.querySelector('[role="status"]')?.textContent).toBe("Brought back: Fix the login page");
    gone = [];
    await press(button("Bring back Hers"));
    expect(dialog()?.textContent).toContain("That deleted task is no longer kept.");
    expect(card("y")).toBeNull();
  });

  it("is not offered by a Portal that does not keep them, or to somebody who only reads", async () => {
    can = { write: true, delete: true, columns: true };
    await mount();
    expect((await menu()).join()).not.toContain("Recently deleted");
  });

  it("offers Undo after a delete, which puts the task back in its place", async () => {
    await mount();
    await press(card("a"));
    await vi.waitFor(() => expect(document.querySelector(".mini-sheet")).toBeTruthy(), { timeout: 5000 });
    await press(button("Delete", must(document.querySelector(".mini-sheet"))));
    await vi.waitFor(() => expect(document.querySelector(".mini-dialog")?.textContent).toContain("including 0 comments. Anyone who can edit the board can bring it back for 30 days."));
    await press(button("Delete task", must(document.querySelector(".mini-dialog"))));
    expect(card("a")).toBeNull();
    const bar = root.querySelector<HTMLElement>(".tb-undo");
    expect(bar?.textContent).toContain("Deleted · First");
    expect(h.toast).not.toHaveBeenCalled();
    await press(bar?.querySelector<HTMLButtonElement>("button"));
    await vi.waitFor(() => expect(card("a")).toBeTruthy());
    expect([...root.querySelectorAll<HTMLElement>("[data-task]")].map((n) => n.dataset.task).slice(0, 2)).toEqual(["a", "b"]);
    expect(root.querySelector(".tb-sr")?.textContent).toContain("First is back on the board");
  });
});

it("says where a deleted task was and what it held", () => {
  const g = goneOf(task("x", "X", 0), { id: "u", name: "U" }, 0);
  expect(goneLine(g)).toBe("In To do");
  expect(goneLine({ ...g, column: null, comments: 1 })).toBe("1 comment");
});
