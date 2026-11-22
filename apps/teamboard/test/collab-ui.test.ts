// @vitest-environment happy-dom
// The organisation board in the view: search, quick filters, table, undo, keyboard, live sync and sharing, against a fake portal.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { Task } from "../src/core";

const today = (() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; })();
const offset = (days: number) => { const d = new Date(); d.setDate(d.getDate() + days); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

const sdk = vi.hoisted(() => {
  const kv = new Map<string, unknown>();
  const handlers = new Map<string, Set<(e: any) => void>>();
  return {
    kv, handlers,
    mini: {
      context: { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" },
      view: { id: "main", params: undefined as unknown, slot: "full-page" },
      kv: {
        get: vi.fn(async (key: string) => (kv.has(key) ? JSON.parse(JSON.stringify(kv.get(key))) : undefined)),
        set: vi.fn(async (key: string, value: unknown) => { kv.set(key, JSON.parse(JSON.stringify(value))); }),
      },
      ui: { openView: vi.fn(), toast: vi.fn(), setTitle: vi.fn() },
      on: (type: string, cb: (e: any) => void) => {
        if (!handlers.has(type)) handlers.set(type, new Set());
        handlers.get(type)!.add(cb);
        return () => handlers.get(type)!.delete(cb);
      },
      sidebar: { on: () => () => {}, set: vi.fn(async () => {}) },
      portal: { request: vi.fn() },
    },
  };
});
vi.mock("@mini/sdk", async (orig) => ({ ...(await orig<object>()), mini: sdk.mini }));

const ctx = { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" };
const person = { id: "u1", name: "Priya Raman", email: "priya@acme.test", role: "member" };
const mk = (id: string, title: string, column: string, order: number, p: Partial<Task> = {}): Task => ({
  id, boardId: "b1", workspaceId: "ws_1", projectId: "prj_1", title, notes: "", column, order, assignee: null, assigneeLabel: null, due: null, labels: [], fields: {},
  createdBy: { id: "u1", name: "Priya Raman" }, via: null, createdAt: order + 1, updatedAt: 1, commentCount: 0, ...p,
});

let tasks: Task[] = [];
let boardCalls = 0;
let refuse: unknown = null;
function installPortal() {
  sdk.mini.portal.request.mockImplementation(async (_acct: string, method: string, path: string, body?: any) => {
    if (path === "me") return { user: { id: "u1", name: "Priya Raman", email: "priya@acme.test" } };
    if (/\/board$/.test(path)) {
      boardCalls++;
      return {
        board: { id: "b1", workspace: { id: "ws_1", name: "Engineering" }, project: { id: "prj_1", name: "Mini 1.4" }, workspaceId: "ws_1", projectId: "prj_1", columns: [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "review", name: "Review" }, { id: "done", name: "Done" }], fields: [], cardFields: [], onboarded: true },
        tasks: JSON.parse(JSON.stringify(tasks)), people: [person], can: { write: true, delete: true, columns: false },
      };
    }
    if (/\/move$/.test(path)) {
      const id = path.split("/")[1]!;
      const t = tasks.find((x) => x.id === id)!;
      t.column = body.column;
      return { task: { ...t } };
    }
    if (/\/snapshots$/.test(path) && method === "POST") {
      if (refuse) throw refuse;
      return { snapshot: { id: "snap_1", title: body.title } };
    }
    if (/\/comments$/.test(path)) return { comments: [] };
    if (/\/tasks$/.test(path) && method === "GET") return { tasks: [] };
    throw new Error(`unexpected ${method} ${path}`);
  });
}

const host = document.createElement("div");
document.body.append(host);
const flush = async (n = 6) => { for (let i = 0; i < n; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const wait = async (ms: number) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const type = async (el: HTMLInputElement, value: string) => { el.value = value; await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); }); };
const key = async (k: string, target: Element = document.body, init: KeyboardEventInit = {}) => { await act(async () => { target.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...init })); }); };
const titles = () => [...host.querySelectorAll("[data-task]")].map((n) => n.querySelector(".t-title")?.textContent ?? n.textContent);
const button = (text: string, root: ParentNode = document) => [...root.querySelectorAll("button")].find((b) => b.textContent?.trim().startsWith(text)) as HTMLButtonElement;

async function mount() {
  const { Board } = await import("../src/Board");
  await act(async () => { render(h(Board, { ctx }), host); });
  await flush();
}

beforeEach(() => {
  boardCalls = 0; refuse = null;
  tasks = [
    mk("t1", "Fix login redirect", "doing", 0, { assignee: "user:u1", assigneeLabel: "Priya Raman", due: offset(-2), labels: ["bug"], notes: "Bounces to sign-in" }),
    mk("t2", "Write release notes", "todo", 0, { assigneeLabel: "Docs agent", due: offset(1) }),
    mk("t3", "Ship pricing page", "todo", 1, { blocked: true, blockedBy: [{ id: "x", title: "Legal review" }] }),
    mk("t4", "Old overdue thing", "done", 0, { due: offset(-30) }),
  ];
  installPortal();
});
afterEach(() => { render(null, host); sdk.kv.clear(); sdk.handlers.clear(); vi.clearAllMocks(); });

describe("organisation board", () => {
  it("searches an organisation board by title, notes, label and assignee, with an n of m count and a clear button", async () => {
    await mount();
    expect(titles()).toHaveLength(4);
    const search = host.querySelector('input[aria-label="Search tasks"]') as HTMLInputElement;
    await type(search, "priya");
    expect(titles()).toEqual(["Fix login redirect"]);
    expect(host.textContent).toContain("1 of 4 tasks");
    await type(search, "sign-in");
    expect(titles()).toEqual(["Fix login redirect"]);
    await type(search, "docs agent");
    expect(titles()).toEqual(["Write release notes"]);
    await act(async () => { (host.querySelector('button[aria-label="Clear search"]') as HTMLButtonElement).click(); });
    expect(titles()).toHaveLength(4);
    expect(host.textContent).not.toContain(" of 4 tasks");
  });

  it("quick filters show overdue, due soon and blocked, and a Blocked pill on the card", async () => {
    await mount();
    const chip = (name: string) => [...host.querySelectorAll(".tb-chip")].find((c) => c.textContent?.startsWith(name)) as HTMLButtonElement;
    expect(chip("Overdue").textContent).toContain("1"); // the done one is not counted
    await act(async () => { chip("Overdue").click(); });
    expect(titles()).toEqual(["Fix login redirect"]);
    expect(chip("Overdue").getAttribute("aria-pressed")).toBe("true");
    await act(async () => { chip("Overdue").click(); chip("Blocked").click(); });
    expect(titles()).toEqual(["Ship pricing page"]);
    // the card names what it waits on: "why can't this start?" without opening it
    expect(host.querySelector("[data-task] .pill, [data-task] .t-labels")?.textContent).toContain("Blocked by Legal review");
    expect(host.querySelector("[data-task] .blocked-pill")?.getAttribute("title")).toBe("Waiting on: Legal review");
    await act(async () => { chip("Blocked").click(); chip("Due soon").click(); });
    expect(titles()).toEqual(["Write release notes"]);
  });

  it("opens a blocker the reader can see from the blocked task's sheet, and leaves one off the board as plain text", async () => {
    tasks[2] = mk("t3", "Ship pricing page", "todo", 1, { blocked: true, blockedBy: [{ id: "t1", title: "Fix login redirect" }, { id: "x", title: "Legal review" }] });
    await mount();
    await key("v");
    await act(async () => { ([...host.querySelectorAll("tbody .tv-open")].find((b) => b.textContent === "Ship pricing page") as HTMLButtonElement).click(); });
    await flush(2);
    const group = document.querySelector('[role="group"][aria-label="Blocked by"]')!;
    expect(group.querySelector(".dep-open")?.textContent).toBe("Fix login redirect");
    expect([...group.querySelectorAll("span.dep-t")].map((n) => n.textContent)).toEqual(["Legal review"]); // not on this board: nothing to open
    await act(async () => { (group.querySelector(".dep-open") as HTMLButtonElement).click(); });
    await flush(2);
    expect((document.querySelector('input[aria-label="Task title"]') as HTMLInputElement | null)?.value).toBe("Fix login redirect");
  });

  it("switches to a sortable table with the keyboard, remembers it, and opens a task from a row", async () => {
    await mount();
    await key("v");
    expect(host.querySelector("table.tv")).toBeTruthy();
    expect(host.querySelector(".tb-cols")).toBeNull();
    expect(sdk.kv.get("teamboard.view.prj_1")).toEqual({ view: "table", sort: null });
    const heads = [...host.querySelectorAll("th")].map((th) => th.textContent?.trim());
    expect(heads.slice(0, 4)).toEqual(["Title", "Status", "Assignee", "Due"]);
    const order = () => [...host.querySelectorAll("tbody .tv-open")].map((n) => n.textContent);
    expect(order()).toEqual(["Write release notes", "Ship pricing page", "Fix login redirect", "Old overdue thing"]);
    await act(async () => { (host.querySelector("th .tv-sort") as HTMLButtonElement).click(); });
    expect(order()).toEqual(["Fix login redirect", "Old overdue thing", "Ship pricing page", "Write release notes"]);
    expect(host.querySelector("th")!.getAttribute("aria-sort")).toBe("ascending");
    expect(sdk.kv.get("teamboard.view.prj_1")).toEqual({ view: "table", sort: { key: "title", dir: "asc" } });
    await act(async () => { (host.querySelector("tbody .tv-open") as HTMLButtonElement).click(); });
    await flush(2);
    expect((document.querySelector('input[aria-label="Task title"]') as HTMLInputElement | null)?.value).toBe("Fix login redirect");
  });

  it("restores the remembered view on the next visit", async () => {
    sdk.kv.set("teamboard.view.prj_1", { view: "table", sort: { key: "due", dir: "desc" } });
    await mount();
    expect(host.querySelector("table.tv")).toBeTruthy();
    expect(host.querySelector("th[aria-sort='descending']")?.textContent).toContain("Due");
  });

  it("changes a status from the table and offers undo; z puts it back", async () => {
    await mount();
    await key("v");
    const sel = host.querySelector('select[aria-label="Status of Write release notes"]') as HTMLSelectElement;
    sel.value = "review";
    await act(async () => { sel.dispatchEvent(new Event("change", { bubbles: true })); });
    await flush();
    expect(sdk.mini.portal.request).toHaveBeenCalledWith("acct", "POST", "tasks/t2/move", { column: "review", index: undefined });
    const bar = host.querySelector(".tb-undo")!;
    expect(bar.textContent).toContain("Moved to Review");
    expect(host.querySelector("[aria-live]")!.textContent).toBe("Moved Write release notes to Review, position 1 of 1");
    await key("z");
    await flush();
    expect(sdk.mini.portal.request).toHaveBeenLastCalledWith("acct", "POST", "tasks/t2/move", { column: "todo", index: 0 });
    expect(host.querySelector(".tb-undo")).toBeNull();
    expect(host.querySelector("[aria-live]")!.textContent).toBe("Move undone. Write release notes is back in To do, position 1");
  });

  it("Alt+Arrow moves a card, and the Undo button restores column and index", async () => {
    await mount();
    const card = host.querySelector('[data-task="t2"]') as HTMLElement; // first in To do (t3 is blocked: see the blocked-move tests)
    await key("ArrowRight", card, { altKey: true });
    await flush();
    expect(sdk.mini.portal.request).toHaveBeenCalledWith("acct", "POST", "tasks/t2/move", { column: "doing", index: undefined });
    await act(async () => { button("Undo", host).click(); });
    await flush();
    expect(sdk.mini.portal.request).toHaveBeenLastCalledWith("acct", "POST", "tasks/t2/move", { column: "todo", index: 0 });
  });

  it("the undo bar disappears after eight seconds", async () => {
    await mount();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    try {
      const card = host.querySelector('[data-task="t2"]') as HTMLElement;
      await key("ArrowRight", card, { altKey: true });
      await act(async () => { await vi.advanceTimersByTimeAsync(10); });
      expect(host.querySelector(".tb-undo")).toBeTruthy();
      await act(async () => { await vi.advanceTimersByTimeAsync(8100); });
      expect(host.querySelector(".tb-undo")).toBeNull();
    } finally { vi.useRealTimers(); }
  });

  it("keyboard: / focuses search, c opens a new task, j and k move focus, ? lists the shortcuts, keys are ignored while typing", async () => {
    await mount();
    await key("/");
    const search = host.querySelector('input[aria-label="Search tasks"]') as HTMLInputElement;
    expect(document.activeElement).toBe(search);
    await key("c", search); // typing in the search box: no new task
    expect(host.querySelector('input[aria-label^="New task in"]')).toBeNull();
    await type(search, "login");
    await key("Escape", search);
    expect(search.value).toBe("");
    await key("Escape", search);
    expect(document.activeElement).not.toBe(search);

    await key("j");
    expect(document.activeElement).toBe(host.querySelector("[data-task]"));
    const all = [...host.querySelectorAll<HTMLElement>("[data-task]")];
    await key("j");
    expect(document.activeElement).toBe(all[1]);
    await key("k");
    expect(document.activeElement).toBe(all[0]);

    await key("c");
    expect(host.querySelector('input[aria-label="New task in To do"]')).toBeTruthy();
    (host.querySelector('input[aria-label="New task in To do"]') as HTMLInputElement).blur();

    await key("?");
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Keyboard shortcuts");
    expect(document.querySelectorAll('[role="dialog"] .kbd').length).toBeGreaterThan(8);
  });

  it("reloads when a teammate changes a task, and polls slowly while live", async () => {
    await mount();
    const before = boardCalls;
    expect(host.textContent).toContain("Live");
    tasks.push(mk("t9", "Added by a teammate", "todo", 5));
    await act(async () => { for (const cb of sdk.handlers.get("portal.invalidate")!) cb({ type: "portal.invalidate", account: "acct", orgId: "org_1", scopes: ["tasks"], workspaceIds: ["ws_1"], projectIds: ["prj_1"], seq: 3 }); });
    await wait(400);
    await flush();
    expect(boardCalls).toBe(before + 1);
    expect(titles()).toContain("Added by a teammate");
    // somebody else's project: nothing happens
    await act(async () => { for (const cb of sdk.handlers.get("portal.invalidate")!) cb({ type: "portal.invalidate", orgId: "org_1", scopes: ["tasks"], workspaceIds: ["ws_1"], projectIds: ["prj_7"] }); });
    await wait(400);
    expect(boardCalls).toBe(before + 1);
  });

  it("a live change that arrives during a write is applied after it, not on top of it", async () => {
    await mount();
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const base = sdk.mini.portal.request.getMockImplementation()!;
    sdk.mini.portal.request.mockImplementation(async (a: string, m: string, p: string, b?: any) => { if (/\/move$/.test(p)) await gate; return base(a, m, p, b); });
    const card = host.querySelector('[data-task="t2"]') as HTMLElement;
    await key("ArrowRight", card, { altKey: true });
    const during = boardCalls;
    await act(async () => { for (const cb of sdk.handlers.get("portal.invalidate")!) cb({ type: "portal.invalidate", orgId: "org_1", scopes: ["tasks"], workspaceIds: ["ws_1"], projectIds: ["prj_1"] }); });
    await wait(400);
    expect(boardCalls).toBe(during); // held back: the card would flicker
    release();
    await flush();
    expect(boardCalls).toBe(during + 1); // then refreshed
  });

  it("shares a snapshot of the filtered board through the portal", async () => {
    await mount();
    await act(async () => { ([...host.querySelectorAll(".tb-chip")].find((c) => c.textContent?.startsWith("Overdue")) as HTMLButtonElement).click(); });
    await act(async () => { button("Share snapshot", host).click(); });
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain("1 of 4 tasks, filtered by Overdue");
    await act(async () => { button("Share snapshot", dialog).click(); });
    await flush();
    const call = sdk.mini.portal.request.mock.calls.find((c) => /snapshots$/.test(c[2] as string))!;
    expect(call.slice(0, 3)).toEqual(["acct", "POST", "orgs/org_1/snapshots"]);
    const req = call[3] as any;
    expect(req).toMatchObject({ kind: "board", share: { workspaceId: "ws_1", projectId: "prj_1" }, body: { filter: { quick: ["overdue"] }, counts: { shown: 1, total: 4 } } });
    expect(req.title).toBe("Engineering · Mini 1.4 board: Overdue (1 of 4)");
    expect(req.body.tasks.map((t: any) => t.title)).toEqual(["Fix login redirect"]);
    expect(sdk.mini.ui.toast).toHaveBeenCalledWith(expect.stringContaining("Shared with members of Engineering · Mini 1.4"));
  });

  it("shows which task holds a secret when the portal refuses the snapshot", async () => {
    refuse = Object.assign(new Error("invalid input"), { code: "invalid_input", detail: { reason: "secret_detected", paths: ["body.tasks[0].notes"] } });
    await mount();
    await act(async () => { button("Share snapshot", host).click(); });
    const dialog = document.querySelector('[role="dialog"]')!;
    await act(async () => { button("Share snapshot", dialog).click(); });
    await flush();
    expect(document.querySelector('[role="dialog"]')?.textContent).toMatch(/Not shared: .* secret in “/);
    expect(sdk.mini.ui.toast).not.toHaveBeenCalled();
  });

  it("announces the filter count to screen readers", async () => {
    await mount();
    await type(host.querySelector('input[aria-label="Search tasks"]') as HTMLInputElement, "login");
    await wait(650);
    expect(host.querySelector("[aria-live]")!.textContent).toBe("1 of 4 tasks shown");
  });

  it("the refresh button is labelled", async () => {
    await mount();
    const b = host.querySelector('button[aria-label="Refresh board"]') as HTMLButtonElement;
    const before = boardCalls;
    await act(async () => { b.click(); });
    await flush();
    expect(boardCalls).toBe(before + 1);
  });
});
