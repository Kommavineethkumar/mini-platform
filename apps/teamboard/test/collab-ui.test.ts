// @vitest-environment happy-dom
// The organisation board in the view: search, quick filters, table, undo, keyboard, live sync and sharing, against a fake portal.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { MiniApiError } from "@mini/sdk";
import { coverageHostFixture } from "./coverage-host-fixture";
import { act } from "preact/test-utils";
import type { Milestone, ReviewWorkflow, Task } from "../src/core";
import { shortDay } from "../src/plan";
const must = <T>(v: T | undefined | null, what = "value"): T => {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
};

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
        compareExchange: vi.fn(async (key: string, expected: unknown, next: unknown) => {
          if (JSON.stringify(kv.get(key)) !== JSON.stringify(expected)) return false;
          if (next === undefined) kv.delete(key);
          else kv.set(key, structuredClone(next));
          return true;
        }),
      },
      ui: { openView: vi.fn(), toast: vi.fn(), toastError: vi.fn(), setTitle: vi.fn() },
      on: (type: string, cb: (e: any) => void) => {
        if (!handlers.has(type)) handlers.set(type, new Set());
        must(handlers.get(type), "handlers.get(type)").add(cb);
        return () => must(handlers.get(type), "handlers.get(type)").delete(cb);
      },
      sidebar: { on: () => () => {}, set: vi.fn(async () => {}) },
      // This fake shell always shows the frame, so the SDK's parked-frame gate is a plain interval here.
      visible: true,
      onActive: (cb: (active: boolean) => void) => { cb(true); return () => {}; },
      activeInterval: (fn: () => void, ms: number) => { const t = setInterval(fn, ms); return () => clearInterval(t); },
      request: vi.fn(async (method: string, path: string, body: unknown, options: { cache?: string }) => {
        if (method !== "GET" || body !== undefined || options?.cache !== "no-store" ||
            !/^\/api\/v1\/portal\/[^/]+\/tasks\/[^/]+\/comments$/.test(path)) throw new Error(`unexpected ${method} ${path}`);
        return { comments: [] };
      }),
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
let reviewWorkflow: ReviewWorkflow | undefined;
function installPortal() {
  sdk.mini.portal.request.mockImplementation(async (_acct: string, method: string, path: string, body?: any) => {
    if (path === "me") return { user: { id: "u1", name: "Priya Raman", email: "priya@acme.test" } };
    if (/\/board$/.test(path)) {
      boardCalls++;
      return {
        board: { id: "b1", workspace: { id: "ws_1", name: "Engineering" }, project: { id: "prj_1", name: "Mini 1.4" }, workspaceId: "ws_1", projectId: "prj_1", columns: [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "review", name: "Review" }, { id: "done", name: "Done" }], fields: [], cardFields: [], onboarded: true, reviewWorkflow },
        tasks: JSON.parse(JSON.stringify(tasks)), people: [person], can: { write: true, delete: true, columns: false },
      };
    }
    if (/^tasks\/[^/]+$/.test(path) && method === "GET") {
      const task = must(tasks.find((x) => x.id === path.slice(6)), "task");
      return { task: structuredClone(task), reviewedRevision: `task-${task.updatedAt}` };
    }
    if (path.startsWith("tasks/") && method === "PATCH") {
      const t = must(tasks.find((x) => x.id === path.slice(6)), "task");
      if (body.column !== undefined) {
        if (body.workflowRevision !== reviewWorkflow?.revision) throw new Error("The board's review workflow changed.");
        t.column = body.column;
      }
      if (typeof body.notes === "string") { t.notes = body.notes; t.updatedAt++; }
      return { task: { ...t } };
    }
    if (/\/move$/.test(path)) {
      const id = must(path.split("/")[1], "path.split(\"/\")[1]");
      const t = must(tasks.find((x) => x.id === id), "tasks.find((x) => x.id === id)");
      t.column = body.column;
      return { task: { ...t } };
    }
    if (/\/snapshots$/.test(path) && method === "POST") {
      if (refuse) throw refuse;
      return { snapshot: { id: "snap_1", title: body.title, kind: body.kind, visibility: body.visibility,
        workspaceId: body.workspaceId, projectId: body.projectId ?? null } };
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

async function mount(context = ctx) {
  const { Board } = await import("../src/Board");
  await act(async () => { render(h(Board, { ctx: context }), host); });
  await flush();
}

beforeEach(() => {
  boardCalls = 0; refuse = null; reviewWorkflow = undefined;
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
    const chip = (name: string) => [...host.querySelectorAll('[aria-label="Quick filters"] button')].find((c) => c.textContent?.startsWith(name)) as HTMLButtonElement;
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

  it.each(["ordinary", "configured"] as const)("shows a neutral target date for a completed Board card in a %s done column", async mode => {
    const done = mode === "ordinary" ? "done" : "doing";
    if (mode === "configured") reviewWorkflow = { reviewColumn:"review", doneColumn:done, reviewerId:"u1", revision:"workflow-dates", requireExactReview:true };
    const historicalDue = offset(-30);
    tasks = [
      mk("completed", "Release follow-up", done, 0, { due:historicalDue }),
      mk("open", "Release follow-up", mode === "ordinary" ? "doing" : "done", 1, { due:historicalDue }),
      mk("completed-today", "Completed today target", done, 2, { due:today }),
      mk("undated", "Completed without a target", done, 3),
    ];
    await mount();
    const card = (id: string) => must(host.querySelector(`[data-task="${id}"]`));
    const badge = (id: string) => card(id).querySelector(".due");
    const writes = () => sdk.mini.portal.request.mock.calls.filter(([, method]) => method !== "GET");
    expect(badge("completed")?.classList.contains("overdue")).toBe(false);
    expect(badge("completed")?.textContent).toMatch(/^Target /);
    expect(badge("completed")?.getAttribute("datetime")).toBe(historicalDue);
    expect(badge("completed")?.textContent).not.toMatch(/overdue|on time|late/i);
    expect(badge("open")?.classList.contains("overdue")).toBe(true);
    expect(badge("open")?.textContent).toMatch(/^Overdue /);
    expect(badge("completed-today")?.textContent).toMatch(/^Target /);
    expect(badge("completed-today")?.classList.contains("today")).toBe(false);
    expect(badge("undated")).toBeNull();
    const overdue = [...host.querySelectorAll<HTMLButtonElement>('[aria-label="Quick filters"] button')]
      .find(control => control.textContent?.startsWith("Overdue"));
    expect(overdue?.textContent).toContain("1");
    expect(writes()).toEqual([]);

    const original = must(tasks.find(t => t.id === "completed"));
    tasks = tasks.map(t => t === original ? { ...t, column:"todo", updatedAt:t.updatedAt + 1 } : t);
    const reads = boardCalls;
    await act(() => must(host.querySelector<HTMLButtonElement>('button[aria-label="Refresh board"]')).click());
    await vi.waitFor(() => expect(badge("completed")?.classList.contains("overdue")).toBe(true));
    expect(badge("completed")?.textContent).toMatch(/^Overdue /);
    expect(badge("open")?.classList.contains("overdue")).toBe(true);
    expect(badge("completed-today")?.getAttribute("datetime")).toBe(today);
    expect(overdue?.textContent).toContain("2");
    expect(boardCalls).toBe(reads + 1);
    expect(tasks.find(t => t.id === "completed")?.due).toBe(historicalDue);
    expect(writes()).toEqual([]);
  });

  it.each(["ordinary", "configured"] as const)("uses the saved target in both Table cells for a %s completed task", async mode => {
    const done = mode === "ordinary" ? "done" : "doing";
    if (mode === "configured") reviewWorkflow = { reviewColumn: "review", doneColumn: done,
      reviewerId: "u1", revision: "table-workflow-dates", requireExactReview: true };
    const historical = offset(-30);
    const preferences = { view: "table", sort: { key: "due", dir: "desc" } };
    sdk.kv.set("teamboard.view.prj_1", preferences);
    tasks = [
      mk("completed", "Release follow-up", done, 0, { due: historical }),
      mk("open", "Release follow-up", mode === "ordinary" ? "doing" : "done", 1, { due: historical }),
      mk("completed-today", "Today's target", done, 2, { due: today }),
      mk("undated", "No target", done, 3),
    ];
    await mount();
    await vi.waitFor(() => expect(host.querySelector("table.tv")).not.toBeNull());
    const row = (id: string) => must(host.querySelector(`table [data-task="${id}"]`)?.closest("tr"));
    const dates = (id: string) => [...row(id).querySelectorAll(".tv-sub .due, .tv-c-due .due")];
    const assertTarget = (id: string, due: string) => {
      const shown = dates(id);
      expect(shown).toHaveLength(2);
      for (const target of shown) {
        expect.soft(target.textContent).toMatch(/^Target /);
        expect.soft(target.getAttribute("datetime")).toBe(due);
        expect.soft(target.classList.contains("overdue") || target.classList.contains("today")).toBe(false);
      }
    };
    const assertOverdue = (id: string) => {
      const shown = dates(id);
      expect(shown).toHaveLength(2);
      for (const target of shown) {
        expect(target.classList.contains("overdue")).toBe(true);
        expect(target.textContent).toMatch(/^Overdue /);
      }
    };
    assertTarget("completed", historical);
    assertTarget("completed-today", today);
    assertOverdue("open");
    expect(dates("undated")).toEqual([]);
    expect(row("undated").querySelector(".tv-c-due")?.textContent).toBe("—");

    const sortedDates = () => [...host.querySelectorAll("table [data-task]")]
      .map(el => tasks.find(t => t.id === el.getAttribute("data-task"))?.due);
    expect(sortedDates()).toEqual([today, historical, historical, null]);
    expect(host.querySelector("thead .tv-c-due")?.getAttribute("aria-sort")).toBe("descending");
    const reads = boardCalls;
    tasks = tasks.map(t => t.id === "completed" ? { ...t, column: "todo", updatedAt: t.updatedAt + 1 } : t);
    await act(() => must(host.querySelector<HTMLButtonElement>('button[aria-label="Refresh board"]')).click());
    await vi.waitFor(() => expect(row("completed").querySelector("select")?.value).toBe("todo"));
    assertOverdue("completed");
    assertOverdue("open");
    assertTarget("completed-today", today);
    expect(sortedDates()).toEqual([today, historical, historical, null]);
    expect(boardCalls).toBe(reads + 1);
    expect(tasks.find(t => t.id === "completed")?.due).toBe(historical);
    expect(sdk.mini.portal.request.mock.calls.filter(([, method]) => method !== "GET")).toEqual([]);
    expect(sdk.mini.kv.set).not.toHaveBeenCalled();
    expect(sdk.kv.get("teamboard.view.prj_1")).toEqual(preferences);
  });

  it("opens a blocker the reader can see from the blocked task's sheet, and leaves one off the board as plain text", async () => {
    tasks[2] = mk("t3", "Ship pricing page", "todo", 1, { blocked: true, blockedBy: [{ id: "t1", title: "Fix login redirect" }, { id: "x", title: "Legal review" }] });
    await mount();
    const table = await vi.waitFor(() => must(button("Table", must(host.querySelector('[role="tablist"][aria-label="View"]'), "view picker")), "Table tab"));
    await act(async () => { table.click(); });
    const row = await vi.waitFor(() => must([...host.querySelectorAll<HTMLButtonElement>("tbody .tv-open")].find((b) => b.textContent === "Ship pricing page"), "blocked task row"));
    await act(async () => { row.click(); });
    const group = await vi.waitFor(() => must(document.querySelector('[role="group"][aria-label="Blocked by"]'), "blocker list"));
    const link = must(group.querySelector<HTMLButtonElement>("button.dep-open"), "visible blocker link");
    expect(link.textContent).toBe("Fix login redirect");
    expect([...group.querySelectorAll("span.dep-t")].map((n) => n.textContent)).toEqual(["Legal review"]); // not on this board: nothing to open
    await act(async () => { link.click(); });
    await vi.waitFor(() => {
      expect(document.querySelector<HTMLInputElement>('input[aria-label="Task title"]')?.value).toBe("Fix login redirect");
    });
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
    expect(must(host.querySelector("th"), "host.querySelector(\"th\")").getAttribute("aria-sort")).toBe("ascending");
    expect(sdk.kv.get("teamboard.view.prj_1")).toEqual({ view: "table", sort: { key: "title", dir: "asc" } });
    await act(async () => { (host.querySelector("tbody .tv-open") as HTMLButtonElement).click(); });
    await flush(2);
    expect((document.querySelector('input[aria-label="Task title"]') as HTMLInputElement | null)?.value).toBe("Fix login redirect");
  });

  it.each(["reverse", "clear", "switch view"] as const)("remembers the latest Table sort when quick actions %s before repaint", async action => {
    const key = "teamboard.view.prj_1";
    sdk.kv.set(key, { view: "table", sort: null });
    await mount();
    const header = await vi.waitFor(() => must([...host.querySelectorAll<HTMLButtonElement>("th .tv-sort")].find(b => b.textContent?.trim() === "Title")));
    const timeline = must(button("Timeline", host));
    await act(() => {
      header.click();
      if (action === "switch view") timeline.click();
      else {
        header.click();
        if (action === "clear") header.click();
      }
    });
    const sort = action === "clear" ? null : { key: "title", dir: action === "reverse" ? "desc" : "asc" };
    expect(sdk.kv.get(key)).toEqual({ view: action === "switch view" ? "timeline" : "table", sort });
    if (action === "switch view") {
      expect(host.querySelector("table.tv")).toBeNull();
      await act(() => must(button("Table", host)).click());
      await vi.waitFor(() => expect(host.querySelector("thead [aria-sort=ascending]")?.textContent).toContain("Title"));
    } else {
      expect(header.closest("th")?.getAttribute("aria-sort")).toBe(action === "reverse" ? "descending" : "none");
    }
    expect(sdk.mini.portal.request.mock.calls.filter(([, method]) => method !== "GET")).toEqual([]);
  });

  it.each(["departed first choice", "changed current task", "departed replacement choice", "fresh choice"] as const)(
    "uses only current presence to start following: %s", async scenario => {
      const listeners = new Set<(event: unknown) => void>();
      const picked = { session: "fixture-peer", name: "Teammate", hue: 0, selection: ["t1"] };
      const other = { ...picked, session: "other-window", selection: ["t3"] };
      let peers = [picked, other];
      const room = {
        scope: {
          kind: "project", key: "j:acct/org_1/ws_1/prj_1", account: "acct", orgId: "org_1",
          workspaceId: "ws_1", projectId: "prj_1", role: "member",
          label: { workspace: "Engineering", project: "Mini 1.4" },
          capabilities: { canRead: true, canWrite: true, canArrange: false, isPersonal: false },
        },
        readOnly: false, status: "live", entries: () => [], arrangement: () => ({}), presence: () => peers,
        subscribe: (kind: string, fn: (event: unknown) => void) => {
          if (kind === "presence") listeners.add(fn);
          return () => { listeners.delete(fn); };
        },
        setPresence: () => {}, close: () => {},
      };
      const publish = (current: typeof peers, joined: typeof peers = [], left: typeof peers = []) => {
        peers = current;
        for (const notify of [...listeners]) notify({ peers, joined, left });
      };
      Object.assign(sdk.mini, { collab: { room: async () => room, onScope: () => () => {} } });
      try {
        await mount();
        const select = () => must(host.querySelector<HTMLSelectElement>('[aria-label="Follow teammate"]'));
        const choose = (id: string) => {
          const el = select();
          expect([...el.options].some(option => option.value === id)).toBe(true);
          el.value = id;
          el.dispatchEvent(new Event("change", { bubbles: true }));
        };
        const title = () => host.querySelector<HTMLInputElement>('[aria-label="Task title"]')?.value;
        const boardReads = boardCalls;
        if (scenario === "departed replacement choice") {
          await act(() => choose(other.session));
          await vi.waitFor(() => expect(title()).toBe("Ship pricing page"));
        }
        const updated = { ...picked, selection: ["t2"] };
        await act(() => {
          if (scenario === "departed first choice" || scenario === "departed replacement choice") {
            publish([other], [], [picked]);
          } else if (scenario === "changed current task") {
            publish([updated, other]);
          }
          choose(picked.session);
        });
        await flush();

        if (scenario === "departed first choice" || scenario === "departed replacement choice") {
          const stillFollowing = scenario === "departed replacement choice";
          expect(title(), "a stale dropdown choice must not open the departed task").toBe(stillFollowing ? "Ship pricing page" : undefined);
          await act(() => publish([updated, other], [updated]));
          await flush();
          expect(title(), "rejoining must not arm the earlier Follow attempt").toBe(stillFollowing ? "Ship pricing page" : undefined);
          expect(select().value).toBe(stillFollowing ? other.session : "");
          await act(() => choose(updated.session));
          await vi.waitFor(() => expect(title()).toBe("Write release notes"));
        } else {
          expect(title(), "the selected teammate’s current task").toBe(scenario === "fresh choice" ? "Fix login redirect" : "Write release notes");
        }
        expect(select().value).toBe(picked.session);
        expect(boardCalls).toBe(boardReads);
        expect(sdk.mini.ui.openView).not.toHaveBeenCalled();
        expect(sdk.mini.portal.request.mock.calls.filter(([, method]) => method !== "GET")).toEqual([]);
        expect(sdk.mini.request.mock.calls.filter(([method]) => method !== "GET")).toEqual([]);
      } finally {
        await act(() => render(null, host));
        Reflect.deleteProperty(sdk.mini, "collab");
      }
    },
  );

  it("stops following a teammate before a pending presence event can open another task", async () => {
    const listeners = new Set<(event: unknown) => void>();
    let peer = { session: "fixture-peer", name: "Teammate", hue: 0, selection: ["t1"] };
    const room = {
      scope: {
        kind: "project", key: "j:acct/org_1/ws_1/prj_1", account: "acct", orgId: "org_1",
        workspaceId: "ws_1", projectId: "prj_1", role: "member",
        label: { workspace: "Engineering", project: "Mini 1.4" },
        capabilities: { canRead: true, canWrite: true, canArrange: false, isPersonal: false },
      },
      readOnly: false, status: "live", entries: () => [], arrangement: () => ({}), presence: () => [peer],
      subscribe: (kind: string, fn: (event: unknown) => void) => {
        if (kind === "presence") listeners.add(fn);
        return () => { listeners.delete(fn); };
      },
      setPresence: () => {}, close: () => {},
    };
    Object.assign(sdk.mini, { collab: { room: async () => room, onScope: () => () => {} } });
    try {
      await mount();
      const follow = must(host.querySelector<HTMLSelectElement>('[aria-label="Follow teammate"]'));
      const choose = (id: string) => { follow.value = id; follow.dispatchEvent(new Event("change", { bubbles: true })); };
      const title = () => host.querySelector<HTMLInputElement>('[aria-label="Task title"]')?.value;
      await act(() => choose(peer.session));
      await vi.waitFor(() => expect(title()).toBe("Fix login redirect"));
      await act(() => {
        choose("");
        peer = { ...peer, selection: ["t2"] };
        for (const notify of [...listeners]) notify({ peers: [peer], joined: [], left: [] });
      });
      await flush();
      expect(title()).toBe("Fix login redirect");
      await act(() => choose(peer.session));
      await vi.waitFor(() => expect(title()).toBe("Write release notes"));
    } finally {
      Reflect.deleteProperty(sdk.mini, "collab");
    }
  });

  it.each([false, true])("does not reopen an already followed card on unrelated presence after deliberate navigation: %s", async openAnother => {
    const listeners = new Set<(event: unknown) => void>();
    let picked = { session: "fixture-peer", name: "Teammate", hue: 0, selection: ["t1"] };
    const other = { session: "other-window", name: "Another teammate", hue: 10, selection: ["t3"] };
    let peers = [picked];
    const room = {
      scope: {
        kind: "project", key: "j:acct/org_1/ws_1/prj_1", account: "acct", orgId: "org_1",
        workspaceId: "ws_1", projectId: "prj_1", role: "member",
        label: { workspace: "Engineering", project: "Mini 1.4" },
        capabilities: { canRead: true, canWrite: true, canArrange: false, isPersonal: false },
      },
      readOnly: false, status: "live", entries: () => [], arrangement: () => ({}), presence: () => peers,
      subscribe: (kind: string, fn: (event: unknown) => void) => {
        if (kind === "presence") listeners.add(fn);
        return () => { listeners.delete(fn); };
      },
      setPresence: () => {}, close: () => {},
    };
    function publish(current: typeof peers, joined: typeof peers = [], left: typeof peers = []) {
      peers = current;
      for (const notify of [...listeners]) notify({ peers, joined, left });
    }
    Object.assign(sdk.mini, { collab: { room: async () => room, onScope: () => () => {} } });
    try {
      await mount();
      const select = () => must(host.querySelector<HTMLSelectElement>('[aria-label="Follow teammate"]'));
      const choose = (id: string) => { select().value = id; select().dispatchEvent(new Event("change", { bubbles: true })); };
      const titleField = () => host.querySelector<HTMLInputElement>('[aria-label="Task title"]');
      const title = () => titleField()?.value;
      const close = () => must(titleField()?.closest('[role="dialog"]')?.querySelector<HTMLButtonElement>('button[aria-label="Close"]')).click();
      await act(() => choose(picked.session));
      await vi.waitFor(() => expect(title()).toBe("Fix login redirect"));
      await act(close);
      await vi.waitFor(() => expect(title()).toBeUndefined());
      const localTitle = openAnother ? "Ship pricing page" : undefined;
      if (openAnother) {
        await act(() => must(host.querySelector<HTMLButtonElement>('[data-task="t3"]')).click());
        await vi.waitFor(() => expect(title()).toBe(localTitle));
      }

      const reads = boardCalls;
      await act(() => publish([picked, other], [other]));
      await flush();
      expect(title()).toBe(localTitle);
      expect(select().value).toBe(picked.session);
      await act(() => publish([picked], [], [other]));
      expect(title()).toBe(localTitle);

      picked = { ...picked, selection: ["t2"] };
      await act(() => publish([picked]));
      await vi.waitFor(() => expect(title()).toBe("Write release notes"));
      await act(close);
      await act(() => {
        picked = { ...picked, selection: [] };
        publish([picked]);
        picked = { ...picked, selection: ["t2"] };
        publish([picked]);
      });
      await vi.waitFor(() => expect(title()).toBe("Write release notes"));
      await act(close);
      await act(() => { choose(""); choose(picked.session); });
      await vi.waitFor(() => expect(title()).toBe("Write release notes"));
      expect(boardCalls).toBe(reads);
      expect(sdk.mini.ui.openView).not.toHaveBeenCalled();
      expect(sdk.mini.portal.request.mock.calls.filter(([, method]) => method !== "GET")).toEqual([]);
      expect(sdk.mini.request.mock.calls.filter(([method]) => method !== "GET")).toEqual([]);
    } finally {
      await act(() => render(null, host));
      Reflect.deleteProperty(sdk.mini, "collab");
    }
  });

  it("does not silently resume following a departed teammate on the same session’s return", async () => {
    const listeners = new Set<(event: unknown) => void>();
    const picked = { session: "fixture-peer", name: "Teammate", hue: 0, selection: ["t1"] };
    const other = { ...picked, session: "other-window", selection: ["t3"] };
    let peers = [picked, other];
    const room = {
      scope: {
        kind: "project", key: "j:acct/org_1/ws_1/prj_1", account: "acct", orgId: "org_1",
        workspaceId: "ws_1", projectId: "prj_1", role: "member",
        label: { workspace: "Engineering", project: "Mini 1.4" },
        capabilities: { canRead: true, canWrite: true, canArrange: false, isPersonal: false },
      },
      readOnly: false, status: "live", entries: () => [], arrangement: () => ({}), presence: () => peers,
      subscribe: (kind: string, fn: (event: unknown) => void) => {
        if (kind === "presence") listeners.add(fn);
        return () => { listeners.delete(fn); };
      },
      setPresence: () => {}, close: () => {},
    };
    const presence = (current: typeof peers, joined: typeof peers, left: typeof peers) => {
      peers = current;
      for (const notify of [...listeners]) notify({ peers, joined, left });
    };
    Object.assign(sdk.mini, { collab: { room: async () => room, onScope: () => () => {} } });
    try {
      await mount();
      const select = () => must(host.querySelector<HTMLSelectElement>('[aria-label="Follow teammate"]'));
      const choose = (id: string) => { select().value = id; select().dispatchEvent(new Event("change", { bubbles: true })); };
      const title = () => host.querySelector<HTMLInputElement>('[aria-label="Task title"]')?.value;
      await act(() => choose(picked.session));
      await vi.waitFor(() => expect(title()).toBe("Fix login redirect"));
      await act(() => presence([picked], [], [other]));
      expect(select().value).toBe(picked.session);

      const returned = { ...picked, selection: ["t2"] };
      await act(() => {
        // Departure and reconnect can be delivered before the dropdown repaints.
        presence([], [], [picked]);
        presence([returned, other], [returned, other], []);
      });
      await flush();
      expect(title()).toBe("Fix login redirect");
      expect(select().value).toBe("");
      expect(host.textContent).toContain("Choose the teammate again to resume following.");
      await act(() => choose(returned.session));
      await vi.waitFor(() => expect(title()).toBe("Write release notes"));
      expect(host.textContent).not.toContain("Choose the teammate again to resume following.");
      expect(sdk.mini.portal.request.mock.calls.filter(([, method]) => method !== "GET")).toEqual([]);
    } finally {
      await act(() => render(null, host));
      Reflect.deleteProperty(sdk.mini, "collab");
    }
  });

  it.each([false, true])("requires a fresh Follow on a replacement Board room unless the exact session is already present: %s", async alreadyPresent => {
    const picked = { session: "fixture-peer", name: "Teammate", hue: 0, selection: ["t1"] };
    const next = { ...picked, selection: ["t2"] };
    const scope = {
      kind: "project", key: "j:acct/org_1/ws_1/prj_1", account: "acct", orgId: "org_1",
      workspaceId: "ws_1", projectId: "prj_1", role: "member",
      label: { workspace: "Engineering", project: "Mini 1.4" },
      capabilities: { canRead: true, canWrite: true, canArrange: false, isPersonal: false },
    };
    const room = (initial: typeof picked[]) => {
      let peers = initial;
      const listeners = new Set<(event: unknown) => void>();
      return {
        scope, readOnly: false, status: "live", entries: () => [], arrangement: () => ({}), presence: () => peers,
        subscribe(kind: string, fn: (event: unknown) => void) {
          if (kind === "presence") listeners.add(fn);
          return () => { listeners.delete(fn); };
        },
        setPresence: vi.fn(), close: vi.fn(),
        publish(peer: typeof picked) {
          const joined = peers.length ? [] : [peer];
          peers = [peer];
          for (const notify of [...listeners]) notify({ peers, joined, left: [] });
        },
      };
    };
    const first = room([picked]), replacement = room(alreadyPresent ? [picked] : []);
    const join = vi.fn().mockResolvedValueOnce(first).mockResolvedValueOnce(replacement);
    let replace = () => {};
    Object.assign(sdk.mini, { collab: { room: join, onScope: (notify: (at: typeof scope) => void) => {
      replace = () => notify(scope);
      return () => {};
    } } });
    try {
      await mount();
      const follow = () => must(host.querySelector<HTMLSelectElement>('[aria-label="Follow teammate"]'));
      const pick = () => { follow().value = picked.session; follow().dispatchEvent(new Event("change", { bubbles: true })); };
      const task = () => host.querySelector<HTMLInputElement>('input[aria-label="Task title"]')?.value;
      await act(() => pick());
      await vi.waitFor(() => expect(task()).toBe("Fix login redirect"));

      await act(() => replace());
      await vi.waitFor(() => expect(replacement.setPresence).toHaveBeenCalled());
      expect(join).toHaveBeenCalledTimes(2); // only the existing scope-triggered reopen
      expect(first.close).toHaveBeenCalledOnce();
      await act(() => replacement.publish(next));
      await flush();
      if (alreadyPresent) {
        expect(task()).toBe("Write release notes");
        expect(follow().value).toBe(picked.session);
      } else {
        expect(task()).toBe("Fix login redirect");
        expect(follow().value).toBe("");
        expect(host.textContent).toContain("Choose the teammate again to resume following.");
        await act(() => pick());
        await vi.waitFor(() => expect(task()).toBe("Write release notes"));
      }
      expect(host.textContent).not.toContain("Choose the teammate again to resume following.");
      expect(sdk.mini.portal.request.mock.calls.filter(([, method]) => method !== "GET")).toEqual([]);
    } finally {
      await act(() => render(null, host));
      Reflect.deleteProperty(sdk.mini, "collab");
    }
  });

  it("keeps a local task draft while following a teammate and follows again when clean", async () => {
    const listeners = new Set<(event: unknown) => void>();
    let peer = { session: "fixture-peer", name: "Teammate", hue: 0, selection: ["t1"] };
    const room = {
      scope: {
        kind: "project", key: "j:acct/org_1/ws_1/prj_1", account: "acct", orgId: "org_1",
        workspaceId: "ws_1", projectId: "prj_1", role: "member",
        label: { workspace: "Engineering", project: "Mini 1.4" },
        capabilities: { canRead: true, canWrite: true, canArrange: false, isPersonal: false },
      },
      readOnly: false, status: "live", entries: () => [], arrangement: () => ({}), presence: () => [peer],
      subscribe: (kind: string, fn: (event: unknown) => void) => {
        if (kind === "presence") listeners.add(fn);
        return () => { listeners.delete(fn); };
      },
      setPresence: () => {}, close: () => {},
    };
    Object.assign(sdk.mini, { collab: { room: async () => room, onScope: () => () => {} } });
    try {
      await mount();
      const follow = must(host.querySelector<HTMLSelectElement>('[aria-label="Follow teammate"]'), "follow control");
      await act(() => { follow.value = peer.session; follow.dispatchEvent(new Event("change", { bubbles: true })); });
      const title = () => host.querySelector<HTMLInputElement>('[aria-label="Task title"]')?.value;
      await vi.waitFor(() => expect(title()).toBe("Fix login redirect"));
      const notes = must(host.querySelector<HTMLTextAreaElement>("#ts-notes"), "followed task notes");
      const original = notes.value;
      const write = (value: string) => { notes.value = value; notes.dispatchEvent(new Event("input", { bubbles: true })); };
      const pick = (id: string) => {
        peer = { ...peer, selection: [id] };
        for (const notify of [...listeners]) notify({ peers: [peer], joined: [], left: [] });
      };
      await act(() => { write("Private unsaved notes"); pick("t2"); });
      await flush();
      expect(title()).toBe("Fix login redirect");
      expect(host.querySelector<HTMLTextAreaElement>("#ts-notes")?.value).toBe("Private unsaved notes");
      const pause = () => [...host.querySelectorAll('[role="status"]')].find(status => status.textContent?.startsWith("Following paused"));
      expect.soft(pause()?.textContent, "dirty task explains why Follow is paused")
        .toBe("Following paused while an edit or action is in progress.");
      expect(pause()?.textContent).not.toContain("Private unsaved notes");
      await act(() => write(original));
      await act(() => pick("t2"));
      await vi.waitFor(() => expect(title()).toBe("Write release notes"));
      expect(pause()).toBeUndefined();
      expect(sdk.mini.portal.request.mock.calls.filter(([, method]) => method === "PATCH" || method === "POST")).toHaveLength(0);
    } finally {
      await act(() => render(null, host));
      Reflect.deleteProperty(sdk.mini, "collab");
    }
  });

  it("keeps the current card while a teammate selects a new task not yet in this Board read", async () => {
    const listeners = new Set<(event: unknown) => void>();
    let peer = { session: "fixture-peer", name: "Teammate", hue: 0, selection: ["t1"] };
    const room = {
      scope: {
        kind: "project", key: "j:acct/org_1/ws_1/prj_1", account: "acct", orgId: "org_1", workspaceId: "ws_1",
        projectId: "prj_1", role: "member", label: { workspace: "Engineering", project: "Mini 1.4" },
        capabilities: { canRead: true, canWrite: true, canArrange: false, isPersonal: false },
      },
      readOnly: false, status: "live", entries: () => [], arrangement: () => ({}), presence: () => [peer],
      subscribe: (kind: string, fn: (event: unknown) => void) => {
        if (kind === "presence") listeners.add(fn);
        return () => { listeners.delete(fn); };
      },
      setPresence: () => {}, close: () => {},
    };
    const request = must(sdk.mini.request.getMockImplementation());
    sdk.mini.request.mockImplementation(async (method, path, body, options) => {
      if (method === "GET" && path === "/api/v1/portal/acct/projects/prj_1/board" && body === undefined && options?.cache === "no-store") {
        return sdk.mini.portal.request("acct", "GET", "projects/prj_1/board");
      }
      return request(method, path, body, options);
    });
    Object.assign(sdk.mini, { collab: { room: async () => room, onScope: () => () => {} } });
    const publishSelection = (id: string) => {
      peer = { ...peer, selection: [id] };
      for (const notify of [...listeners]) notify({ peers: [peer], joined: [], left: [] });
    };
    try {
      await mount();
      const follow = must(host.querySelector<HTMLSelectElement>('[aria-label="Follow teammate"]'));
      const title = () => host.querySelector<HTMLInputElement>('[aria-label="Task title"]')?.value;
      await act(() => { follow.value = peer.session; follow.dispatchEvent(new Event("change", { bubbles: true })); });
      await vi.waitFor(() => expect(title()).toBe("Fix login redirect"));
      const readsBefore = boardCalls;
      const pause = () => [...host.querySelectorAll('[role="status"]')].find(status => status.textContent?.startsWith("Following paused"));
      await act(() => publishSelection("new-task"));
      await flush();
      expect.soft(pause()?.textContent, "an unavailable task explains why Follow is paused")
        .toBe("Following paused. The teammate’s selected task isn’t available on this board yet.");
      expect(pause()?.textContent).not.toContain("new-task");
      expect(title()).toBe("Fix login redirect");
      expect(follow.value).toBe(peer.session);
      expect(boardCalls).toBe(readsBefore);
      expect(sdk.mini.ui.openView).not.toHaveBeenCalled();

      tasks.push(mk("new-task", "Teammate's new card", "todo", 2));
      await act(() => must(host.querySelector<HTMLButtonElement>('[aria-label="Refresh board"]')).click());
      await vi.waitFor(() => expect(host.querySelector('[data-task="new-task"]')).not.toBeNull());
      expect(title()).toBe("Fix login redirect");
      expect.soft(pause()).toBeDefined();
      await act(() => publishSelection("new-task"));
      await vi.waitFor(() => expect(title()).toBe("Teammate's new card"));
      expect(pause()).toBeUndefined();

      const pick = (session: string) => { follow.value = session; follow.dispatchEvent(new Event("change", { bubbles: true })); };
      await act(() => publishSelection("still-unavailable-task"));
      expect.soft(pause()).toBeDefined();
      await act(() => pick(""));
      expect(pause()).toBeUndefined();
      expect(title()).toBe("Teammate's new card");
      await act(() => pick(peer.session));
      expect.soft(pause()).toBeDefined();
      await act(() => {
        for (const notify of [...listeners]) notify({ peers: [], joined: [], left: [peer] });
      });
      expect(pause()).toBeUndefined();
      expect(host.textContent).toContain("Following stopped.");
      expect(title()).toBe("Teammate's new card");
      expect(boardCalls).toBe(readsBefore + 1);
      expect(sdk.mini.portal.request.mock.calls.filter(([, method]) => method !== "GET")).toEqual([]);
    } finally {
      await act(() => render(null, host));
      Reflect.deleteProperty(sdk.mini, "collab");
      sdk.mini.request.mockImplementation(request);
    }
  });

  it("keeps Board keyboard shortcuts out of the completion review dialog", async () => {
    reviewWorkflow = { reviewColumn: "review", doneColumn: "done", reviewerId: "u1", revision: "rule-1" };
    tasks.push(mk("t5", "Review fixture", "review", 0));
    await mount();
    await key("ArrowRight", must(host.querySelector('[data-task="t5"]'), "review card"), { altKey: true });
    await vi.waitFor(() => expect(button("Mark as done")).toBeTruthy());
    const finish = must(button("Mark as done"), "finish action");
    const dialog = must(finish.closest('[role="dialog"]'), "review dialog");
    finish.focus();
    await key("j", finish);
    expect(document.activeElement).toBe(finish);
    await key("v", finish);
    expect(host.querySelector(".tb-cols")).not.toBeNull();
    await act(() => must(button("Cancel", dialog), "cancel action").click());
    expect(button("Mark as done")).toBeUndefined();
    await key("v");
    await vi.waitFor(() => expect(host.querySelector("table.tv")).not.toBeNull());
    expect(sdk.mini.portal.request.mock.calls.filter(([, method]) => method === "PATCH" || method === "POST")).toHaveLength(0);
  });

  it("previews fresh saved work from the task sheet without publishing unsaved edits", async () => {
    reviewWorkflow = { reviewColumn: "review", doneColumn: "done", reviewerId: "u1", revision: "rule-1" };
    tasks.push(mk("t5", "Check release", "review", 0));
    await mount();
    const open = async (id: string) => {
      await act(async () => { (host.querySelector(`[data-task="${id}"]`) as HTMLButtonElement).click(); });
      for (let i = 0; i < 20 && !document.querySelector("#ts-col"); i++) await flush(2);
      return must(document.querySelector<HTMLSelectElement>("#ts-col"), "column select");
    };
    const done = (s: HTMLSelectElement) => must([...s.options].find((o) => o.value === "done"), "done option");
    const early = await open("t2");
    expect(done(early).disabled).toBe(true);
    expect(done(early).textContent).toContain("Move this task to Review first");
    await act(async () => { (document.querySelector('button[aria-label="Close"]') as HTMLButtonElement).click(); });
    const ready = await open("t5");
    expect(done(ready).disabled).toBe(false);
    const note = must(document.querySelector<HTMLTextAreaElement>("#ts-notes"), "task notes");
    note.value = "Unsaved checklist";
    await act(async () => { note.dispatchEvent(new Event("input", { bubbles: true })); });
    ready.value = "done";
    await act(async () => { ready.dispatchEvent(new Event("change", { bubbles: true })); });
    const writes = () => sdk.mini.portal.request.mock.calls.filter(([, method, path]) => method === "PATCH" && path === "tasks/t5");
    expect(document.body.textContent).toContain("Save your edits in Review before marking this task done.");
    const review = () => must(button("Review completion"), "review completion");
    expect(review().disabled).toBe(true);
    expect(writes()).toEqual([]);
    const row = must(tasks.find((t) => t.id === "t5"), "review task");
    ready.value = "review";
    await act(async () => { ready.dispatchEvent(new Event("change", { bubbles: true })); });
    await act(async () => { must(button("Save"), "save edits").click(); });
    await flush();
    expect(writes()).toEqual([["acct", "PATCH", "tasks/t5", expect.objectContaining({ notes: "Unsaved checklist" })]]);
    expect(writes()[0]?.[3]).not.toHaveProperty("column");
    expect(row.column).toBe("review");
    const reopened = await open("t5");
    // Another teammate saved these notes while our task sheet was open.
    row.notes = "Teammate saved checklist";
    row.updatedAt++;
    reopened.value = "done";
    await act(async () => { reopened.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(review().disabled).toBe(false);
    await act(async () => { review().click(); });
    await flush();
    const finish = () => must(button("Mark as done"), "finish button");
    expect(document.querySelector("aside.mini-sheet")).toBeNull();
    expect(document.body.textContent).toContain("Teammate saved checklist");
    expect(writes()).toHaveLength(1);
    await act(async () => { finish().click(); });
    await flush();
    expect(writes()).toHaveLength(2);
    expect(writes()[1]).toEqual(["acct", "PATCH", "tasks/t5",
      expect.objectContaining({ column: "done", workflowRevision: "rule-1", reviewedRevision: "task-3" })]);
    expect(writes()[1]?.[3]).not.toHaveProperty("notes");
    expect(row.notes).toBe("Teammate saved checklist");
    expect(row.column).toBe("done");
  });

  it("moves only the task revision the reviewer confirmed; a teammate's edit requires a new review", async () => {
    reviewWorkflow = { reviewColumn: "review", doneColumn: "done", reviewerId: "u1", revision: "rule-1" };
    const task = mk("t5", "Check release", "review", 0, { notes: "Original release checklist",
      fields: { priority: "normal" }, blockedBy: [{ id: "removed", title: "Old private dependency" }] });
    tasks.push(task);
    const portal = must(sdk.mini.portal.request.getMockImplementation(), "Portal fixture");
    const attempts: string[] = [];
    let allowSave = () => {};
    const saving = new Promise<void>((resolve) => { allowSave = resolve; });
    sdk.mini.portal.request.mockImplementation(async (account, method, path, body) => {
      if (path === "tasks/t5" && method === "PATCH") {
        attempts.push(body.reviewedRevision);
        if (body.reviewedRevision !== `task-${task.updatedAt}`) {
          throw Object.assign(new Error("The task changed after review. Open the latest task and review the changes again."),
            { code: "conflict", detail: { reason: "reviewed_task_changed" } });
        }
        await saving;
      }
      const result = await portal(account, method, path, body);
      if (/\/board$/.test(path)) result.board.fields = [{ id: "priority", name: "Urgency", type: "text" }];
      return result;
    });
    await mount();
    const card = () => must(host.querySelector('[data-task="t5"]'), "review card");
    const column = () => card().closest("section.col")?.getAttribute("aria-label");
    const move = async () => { await key("ArrowRight", card(), { altKey: true }); await flush(); };
    const confirm = async () => {
      await act(async () => { must(button("Mark as done"), "completion button").click(); });
      await flush();
    };
    await move();
    expect(document.body.textContent).toContain("Original release checklist");
    expect(attempts).toEqual([]);
    expect(column()).toMatch(/^Review,/);
    await act(async () => { must(button("Cancel"), "cancel button").click(); });
    expect(attempts).toEqual([]);
    expect(column()).toMatch(/^Review,/);
    await move();
    task.notes = "New release checklist";
    task.fields = { priority: "urgent" };
    task.blockedBy = [{ id: "new", title: "Release dependency", done: true }];
    task.updatedAt++;
    await confirm();
    expect(attempts).toEqual(["task-1"]);
    expect(task.column).toBe("review");
    expect(column()).toMatch(/^Review,/);
    expect(sdk.mini.ui.toastError).toHaveBeenCalledWith(expect.stringContaining("The task changed after review."));
    expect(sdk.mini.portal.request.mock.calls.some(([, , path]) => path.includes("/completion-receipt"))).toBe(false);
    await move();
    expect(document.body.textContent).toContain("New release checklist");
    const comparison = must(document.querySelector('[aria-label="Changes since your earlier review"]'), "comparison");
    expect(comparison.textContent).toContain("Previous notes or checklist: Original release checklist");
    expect(comparison.textContent).toContain("Current version");
    expect(comparison.textContent).toContain("Urgency: normal → urgent");
    expect(comparison.textContent).toContain("Added: Release dependency");
    expect(comparison.textContent).toContain("1 dependency no longer shown");
    expect(comparison.textContent).not.toContain("Old private dependency");
    expect(attempts).toEqual(["task-1"]);
    try {
      await confirm();
      expect(column()).toMatch(/^Review,/);
      await move();
      expect(attempts).toEqual(["task-1", "task-2"]);
      expect(button("Mark as done")).toBeUndefined();
    } finally {
      allowSave();
      await flush();
    }
    expect(task.column).toBe("done");
    expect(column()).toMatch(/^Done,/);
  });

  it("reviews the exact linked reference and hides old details after the source disconnects", async () => {
    reviewWorkflow = { reviewColumn: "review", doneColumn: "done", reviewerId: "u1", revision: "rule-1" };
    const task = mk("t5", "Check release", "review", 0);
    tasks.push(task);
    const original = { availability: "current", revision: "a".repeat(64),
      item: { kind: "pull_request", number: 42, title: "Exact provider title", state: "open", url: "https://fixture.invalid/private" } };
    const disconnected = { availability: "disconnected", revision: "b".repeat(64), item: original.item };
    let reference = original as unknown;
    let revision = "exact-1";
    const attempts: string[] = [];
    const portal = must(sdk.mini.portal.request.getMockImplementation(), "Portal fixture");
    sdk.mini.portal.request.mockImplementation(async (account, method, path, body) => {
      if (path === "tasks/t5" && method === "GET") return { task, reviewedRevision: revision, completionReference: reference };
      if (path === "tasks/t5" && method === "PATCH") {
        attempts.push(body.reviewedRevision);
        if (body.reviewedRevision !== revision) throw Object.assign(new Error("The task changed after review."), {
          code: "conflict", detail: { reason: "reviewed_task_changed" },
        });
      }
      return portal(account, method, path, body);
    });
    await mount();
    const move = async () => { await key("ArrowRight", must(host.querySelector('[data-task="t5"]'), "card"), { altKey: true }); await flush(); };
    const section = () => must(document.querySelector('[aria-label="Linked review reference"]'), "linked reference");
    await move();
    expect(section().textContent).toContain("Pull request #42: Exact provider title");
    expect(section().textContent).toContain("Mirrored status: open");
    expect(section().querySelector("a")).toBeNull();
    expect(section().textContent).not.toContain("fixture.invalid");
    expect(attempts).toEqual([]);
    reference = disconnected; revision = "exact-2";
    await act(async () => { must(button("Mark as done"), "finish").click(); });
    await flush();
    expect(task.column).toBe("review");
    expect(attempts).toEqual(["exact-1"]);
    await move();
    expect(section().textContent).toContain("The source is disconnected.");
    expect(document.body.textContent).toContain("The linked review reference changed.");
    expect(document.body.textContent).not.toContain("Exact provider title");
    await act(async () => { must(button("Cancel"), "cancel").click(); });
    reference = { ...original, revision: "malformed" };
    await move();
    expect(document.body.textContent).toContain("Portal did not confirm a readable linked review.");
    expect(button("Mark as done")).toBeUndefined();
    expect(attempts).toEqual(["exact-1"]);
  });

  it.each([
    ["own recorded review", "done", { column: "done", receipt: { recordedAt: 100 } }, "Portal recorded your review of this task version."],
    ["someone else's completion", "done", { column: "done", receipt: null }, "The task is now in Done, but Portal has no matching record of your review."],
    ["task not moved", "review", { column: "review", receipt: null }, "Portal has no matching record of your review. Mini did not resend the move."],
    ["receipt not reachable", "review", null, "Mini could not confirm whether Portal recorded your review. Mini did not resend the move."],
  ] as const)("checks an uncertain close without a second write: %s", async (_name, current, receipt, message) => {
    reviewWorkflow = { reviewColumn: "review", doneColumn: "done", reviewerId: "u1", revision: "rule-1" };
    const task = mk("t5", "Check release", "review", 0);
    tasks.push(task);
    const portal = must(sdk.mini.portal.request.getMockImplementation(), "Portal fixture");
    const attempt = "/completion-receipt?taskRevision=task-1&workflowRevision=rule-1";
    sdk.mini.portal.request.mockImplementation(async (account, method, path, body) => {
      if (method === "PATCH" && path === "tasks/t5") {
        task.column = current;
        throw Object.assign(new Error("Portal answer was cut off"), { code: "upstream_error" });
      }
      if (method === "GET" && path === `tasks/t5${attempt}`) {
        if (!receipt) throw Object.assign(new Error("No such endpoint"), { code: "not_found" });
        return receipt;
      }
      return portal(account, method, path, body);
    });
    await mount();
    await key("ArrowRight", must(host.querySelector('[data-task="t5"]'), "review card"), { altKey: true });
    await flush();
    await act(async () => { must(button("Mark as done"), "finish").click(); });
    await flush();
    expect([...sdk.mini.ui.toast.mock.calls, ...sdk.mini.ui.toastError.mock.calls].flat()).toContain(message);
    expect(sdk.mini.portal.request.mock.calls.filter(([, method, path]) => method === "PATCH" && path === "tasks/t5")).toHaveLength(1);
    expect(sdk.mini.portal.request.mock.calls.filter(([, method, path]) => method === "GET" && path === `tasks/t5${attempt}`)).toHaveLength(1);
    expect(host.querySelector(".tb-undo")).toBeNull();
    expect(host.querySelector('[data-task="t5"]')?.closest("section.col")?.getAttribute("aria-label"))
      .toMatch(current === "done" ? /^Done,/ : /^Review,/);
  });

  it.each(["still in review", "missing task", "exact done"] as const)(
    "requires a confirmed reviewed move before retiring its saved check (%s)", async reply => {
      reviewWorkflow = { reviewColumn: "review", doneColumn: "done", reviewerId: "u1", revision: "rule-1" };
      const task = mk("t5", "Check release", "review", 0);
      tasks.push(task);
      const portal = must(sdk.mini.portal.request.getMockImplementation(), "Portal fixture");
      const route = "tasks/t5";
      const receiptRoute = `${route}/completion-receipt?taskRevision=task-1&workflowRevision=rule-1`;
      let recorded = false;
      sdk.mini.portal.request.mockImplementation(async (account, method, path, body) => {
        if (method === "PATCH" && path === route && reply !== "exact done") {
          return reply === "missing task" ? {} : { task: structuredClone(task) };
        }
        if (method === "GET" && path === receiptRoute) {
          return { column: task.column, receipt: recorded ? { recordedAt: 100 } : null };
        }
        return portal(account, method, path, body);
      });
      await mount();
      const card = () => must(host.querySelector('[data-task="t5"]'), "review card");
      const column = () => card().closest("section.col")?.getAttribute("aria-label");
      const writes = () => sdk.mini.portal.request.mock.calls.filter(([, method, path]) => method === "PATCH" && path === route);
      const reads = () => sdk.mini.portal.request.mock.calls.filter(([, method, path]) => method === "GET" && path === receiptRoute);
      const checks = () => JSON.stringify([...sdk.kv.values()]);
      await key("ArrowRight", card(), { altKey: true });
      await flush();
      await act(async () => { must(button("Mark as done"), "finish").click(); });
      await flush();
      expect(writes()).toEqual([["acct", "PATCH", route, expect.objectContaining({
        column: "done", reviewedRevision: "task-1", workflowRevision: "rule-1",
      })]]);

      if (reply === "exact done") {
        expect(column()).toMatch(/^Done,/);
        expect(reads()).toHaveLength(0);
        expect(checks()).not.toContain("task-1");
        expect(button("Check Portal")).toBeUndefined();
        expect(host.querySelector(".tb-undo")).not.toBeNull();
        return;
      }
      expect(column()).toMatch(/^Review,/);
      expect(checks()).toContain("task-1");
      expect(reads()).toHaveLength(1);
      expect(host.querySelector(".tb-undo")).toBeNull();
      expect(host.querySelector(".tb-sr")?.textContent).toBe("Portal has no matching record of your review. Mini did not resend the move.");
      expect(sdk.mini.ui.toastError).toHaveBeenCalledWith("Portal has no matching record of your review. Mini did not resend the move.");

      // Later the already-sent move is recorded. The saved exact check recovers it without replay.
      recorded = true;
      task.column = "done";
      await act(async () => { must(button("Check Portal"), "saved completion check").click(); });
      await flush();
      expect(reads()).toHaveLength(2);
      expect(writes()).toHaveLength(1);
      expect(column()).toMatch(/^Done,/);
      expect(checks()).not.toContain("task-1");
      expect(sdk.mini.ui.toast).toHaveBeenCalledWith("Portal recorded your review of this task version.");
      expect(host.querySelector(".tb-undo")).toBeNull();
    },
  );

  it("reopens an uncertain completion for the same reviewer and checks it without resending", async () => {
    reviewWorkflow = { reviewColumn: "review", doneColumn: "done", reviewerId: "u1", revision: "rule-1" };
    const task = mk("t5", "Check release", "review", 0, { notes: "A private test checklist" });
    tasks.push(task);
    const portal = must(sdk.mini.portal.request.getMockImplementation(), "Portal fixture");
    const path = "tasks/t5/completion-receipt?taskRevision=task-1&workflowRevision=rule-1";
    let reviewer = "u1";
    let online = false;
    sdk.mini.portal.request.mockImplementation(async (account, method, route, body) => {
      if (route === "me") return { user: { id: reviewer, name: "Reviewer" } };
      if (method === "PATCH" && route === "tasks/t5") {
        expect(JSON.stringify([...sdk.kv.values()])).toContain("task-1");
        expect(JSON.stringify([...sdk.kv.values()])).not.toContain("private test checklist");
        task.column = "done";
        throw Object.assign(new Error("Portal answer was cut off"), { code: "upstream_error" });
      }
      if (method === "GET" && route === path) {
        if (!online) throw Object.assign(new Error("Still offline"), { code: "upstream_error" });
        return { column: "done", receipt: { recordedAt: 100 } };
      }
      return portal(account, method, route, body);
    });
    await mount();
    await key("ArrowRight", must(host.querySelector('[data-task="t5"]'), "review card"), { altKey: true });
    await flush();
    await act(async () => { must(button("Mark as done"), "finish").click(); });
    await flush();
    const reads = () => sdk.mini.portal.request.mock.calls.filter(([, method, route]) => method === "GET" && route === path).length;
    expect(reads()).toBe(1);
    await act(async () => render(null, host));
    reviewer = "u2";
    await mount();
    expect(button("Check Portal")).toBeUndefined();
    expect(reads()).toBe(1);
    await act(async () => render(null, host));
    reviewer = "u1";
    online = true;
    await mount();
    expect(reads()).toBe(1);
    await act(async () => { must(button("Check Portal"), "reopened completion check").click(); });
    await flush();
    expect(reads()).toBe(2);
    expect(sdk.mini.portal.request.mock.calls.filter(([, method, route]) => method === "PATCH" && route === "tasks/t5")).toHaveLength(1);
    expect(sdk.mini.ui.toast).toHaveBeenCalledWith("Portal recorded your review of this task version.");
    expect(button("Check Portal")).toBeUndefined();
    expect(host.querySelector(".tb-undo")).toBeNull();
  });

  it("does not send a reviewed close if Mini cannot save the pending check", async () => {
    reviewWorkflow = { reviewColumn: "review", doneColumn: "done", reviewerId: "u1", revision: "rule-1" };
    tasks.push(mk("t5", "Check release", "review", 0));
    sdk.mini.kv.compareExchange.mockRejectedValueOnce(new Error("Storage unavailable"));
    await mount();
    await key("ArrowRight", must(host.querySelector('[data-task="t5"]'), "review card"), { altKey: true });
    await flush();
    await act(async () => { must(button("Mark as done"), "finish").click(); });
    await flush();
    expect(sdk.mini.portal.request.mock.calls.some(([,method,route]) => method === "PATCH" && route === "tasks/t5")).toBe(false);
    expect(sdk.mini.ui.toastError).toHaveBeenCalledWith(expect.stringContaining("Mini did not send the move."));
  });

  it("does not close reviewed work through an older Portal that cannot supply a task revision", async () => {
    reviewWorkflow = { reviewColumn: "review", doneColumn: "done", reviewerId: "u1", revision: "rule-1" };
    const task = mk("t5", "Check release", "review", 0);
    tasks.push(task);
    const portal = must(sdk.mini.portal.request.getMockImplementation(), "Portal fixture");
    sdk.mini.portal.request.mockImplementation(async (account, method, path, body) =>
      path === "tasks/t5" && method === "GET" ? { task: structuredClone(task) } : portal(account, method, path, body));
    await mount();
    await key("ArrowRight", must(host.querySelector('[data-task="t5"]'), "review card"), { altKey: true });
    await flush();
    expect(document.body.textContent).toContain("This Portal cannot confirm the exact task version");
    expect(button("Mark as done")).toBeUndefined();
    expect(task.column).toBe("review");
    expect(sdk.mini.portal.request).not.toHaveBeenCalledWith("acct", "POST", "tasks/t5/move", expect.anything());
    expect(sdk.mini.portal.request).not.toHaveBeenCalledWith("acct", "PATCH", "tasks/t5", expect.anything());
  });

  it.each(["already listed", "stale title", "stale column", "missing task", "exact"] as const)(
    "keeps a Board Quick Add draft unless a new exact card is confirmed (%s)", async reply => {
      const title = "Continue the launch handoff";
      const known = mk("known", title, "todo", 8);
      tasks.push(known);
      const portal = must(sdk.mini.portal.request.getMockImplementation(), "Portal fixture");
      sdk.mini.portal.request.mockImplementation(async (account, method, path, body) => {
        if (method === "POST" && path === "projects/prj_1/tasks") {
          if (reply === "missing task") return {};
          if (reply === "already listed") return { task: { ...known } };
          const made = mk("made", reply === "stale title" ? "An earlier title" : title, reply === "stale column" ? "doing" : "todo", 9);
          if (reply === "exact") tasks.push(made);
          return { task: { ...made } };
        }
        return portal(account, method, path, body);
      });

      await mount();
      await act(() => must(button("New task", host), "New task").click());
      const input = must(host.querySelector<HTMLInputElement>('input[aria-label="New task in To do"]'), "Quick Add title");
      const draft = `  ${title}  `;
      await type(input, draft);
      const add = must(button("Add task", must(input.closest(".quick"))), "Quick Add action");
      await act(async () => { add.click(); add.click(); });
      await flush();
      expect(sdk.mini.portal.request.mock.calls.filter(([, method, path]) => method === "POST" && path === "projects/prj_1/tasks"))
        .toEqual([["acct", "POST", "projects/prj_1/tasks", expect.objectContaining({ title, column: "todo" })]]);
      expect(host.querySelectorAll('[data-task="known"]')).toHaveLength(1);

      if (reply === "exact") {
        expect(input.value).toBe("");
        expect(host.querySelectorAll('[data-task="made"]')).toHaveLength(1);
        expect(sdk.mini.ui.toastError).not.toHaveBeenCalled();
      } else {
        expect(input.value).toBe(draft);
        expect(input.readOnly).toBe(false);
        expect(host.querySelector('[data-task="made"]')).toBeNull();
        expect(sdk.mini.ui.toastError).toHaveBeenCalledWith(expect.stringContaining("could not confirm this new task"));
      }
    },
  );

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
    const bar = must(host.querySelector(".tb-undo"), "host.querySelector(\".tb-undo\")");
    expect(bar.textContent).toContain("Moved to Review");
    expect(must(host.querySelector("[aria-live]"), "host.querySelector(\"[aria-live]\")").textContent).toBe("Moved Write release notes to Review, position 1 of 1");
    await key("z");
    await flush();
    expect(sdk.mini.portal.request).toHaveBeenLastCalledWith("acct", "POST", "tasks/t2/move", { column: "todo", index: 0 });
    expect(host.querySelector(".tb-undo")).toBeNull();
    expect(must(host.querySelector("[aria-live]"), "host.querySelector(\"[aria-live]\")").textContent).toBe("Move undone. Write release notes is back in To do, position 1");
  });

  it.each(["confirmed", "refused"] as const)("allows only one pending shared move per card until the first is %s", async outcome => {
    const original = must(sdk.mini.portal.request.getMockImplementation());
    let release = () => {};
    const held = new Promise<void>(resolve => { release = resolve; });
    sdk.mini.portal.request.mockImplementation(async (account, method, path, body) => {
      if (method === "POST" && path === "tasks/t2/move" && body.column === "review") {
        await held;
        if (outcome === "refused") throw new Error("The first move was refused");
      }
      return original(account, method, path, body);
    });
    const moves = () => sdk.mini.portal.request.mock.calls.filter(([, method, path]) => method === "POST" && path.endsWith("/move"))
      .map(([, , path, body]) => [path, body.column]);
    const status = (title: string) => must(host.querySelector<HTMLSelectElement>(`select[aria-label="Status of ${title}"]`));
    const choose = (select: HTMLSelectElement, value: string) => {
      select.value = value;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    };
    try {
      sdk.kv.set("teamboard.view.prj_1", { view: "table", sort: null });
      await mount();
      const pick = await vi.waitFor(() => status("Write release notes"));
      await act(() => { choose(pick, "review"); choose(pick, "doing"); });
      expect(moves()).toEqual([["tasks/t2/move", "review"]]);
      expect(sdk.mini.ui.toast).toHaveBeenCalledWith("Wait for the current move before moving this card again.");

      // The other card still works while this one waits for its result.
      await act(() => choose(status("Fix login redirect"), "review"));
      expect(moves()).toEqual([["tasks/t2/move", "review"], ["tasks/t1/move", "review"]]);
      await act(async () => { release(); await held; });
      await flush();
      expect(status("Write release notes").value).toBe(outcome === "confirmed" ? "review" : "todo");
      expect(moves()).toHaveLength(2); // no replay of the suppressed click

      await act(() => choose(status("Write release notes"), "doing"));
      await flush();
      expect(moves()).toEqual([["tasks/t2/move", "review"], ["tasks/t1/move", "review"], ["tasks/t2/move", "doing"]]);
      expect(status("Write release notes").value).toBe("doing");
      expect(status("Fix login redirect").value).toBe("review");
    } finally {
      await act(async () => { release(); await held; });
    }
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

  it.each(["focus stayed", "reader focused search"] as const)("settles a keyboard move without overriding newer Board focus: %s", async mode => {
    const request = must(sdk.mini.portal.request.getMockImplementation());
    let release = () => {};
    const held = new Promise<void>(resolve => { release = resolve; });
    sdk.mini.portal.request.mockImplementation(async (account, method, path, body) => {
      if (method === "POST" && path === "tasks/t2/move") await held;
      return request(account, method, path, body);
    });
    try {
      await mount();
      const card = () => must(host.querySelector<HTMLElement>('[data-task="t2"]'));
      const original = card();
      const search = must(host.querySelector<HTMLInputElement>('input[aria-label="Search tasks"]'));
      original.focus();
      expect(document.activeElement).toBe(original);

      await key("ArrowRight", original, { altKey: true });
      expect(sdk.mini.portal.request.mock.calls.filter(([, method]) => method === "POST")).toEqual([
        ["acct", "POST", "tasks/t2/move", { column: "doing", index: undefined }],
      ]);
      await vi.waitFor(() => expect(card().closest(".col")?.textContent).toContain("Doing"));
      if (mode === "reader focused search") search.focus();
      await act(async () => { release(); await held; });
      await vi.waitFor(() => expect(host.querySelector(".tb-undo")?.textContent).toContain("Moved to Doing"));
      await act(async () => { await new Promise<void>(done => requestAnimationFrame(() => done())); });
      expect(document.activeElement).toBe(mode === "reader focused search" ? search : card());
      expect(sdk.mini.portal.request.mock.calls.filter(([, method]) => method === "POST")).toHaveLength(1);
    } finally {
      release();
    }
  });

  it.each(["old column", "another task", "another board"] as const)(
    "does not claim an ordinary Team Board move when the reply identifies %s", async reply => {
      await mount();
      const before = boardCalls;
      const original = must(tasks.find(t => t.id === "t2"));
      const request = must(sdk.mini.portal.request.getMockImplementation());
      sdk.mini.portal.request.mockImplementation(async (account, method, path, body) => {
        if (method === "POST" && path === "tasks/t2/move") {
          if (reply === "old column") return { task: { ...original } };
          if (reply === "another task") return { task: { ...original, column: "doing", id: "t3" } };
          return { task: { ...original, column: "doing", boardId: "different-board" } };
        }
        return request(account, method, path, body);
      });

      const card = () => must(host.querySelector<HTMLElement>('[data-task="t2"]'));
      const same = () => must(host.querySelector<HTMLElement>('[data-task="t3"]'));
      const otherTitle = same().querySelector(".t-title")?.textContent;
      await key("ArrowRight", card(), { altKey: true });
      await flush();

      expect(host.querySelector(".tb-undo")).toBeNull();
      expect(host.querySelector(".tb-sr")?.textContent).toContain("Team Board could not confirm this move.");
      expect(sdk.mini.ui.toastError).toHaveBeenCalledWith(expect.stringContaining("Team Board could not confirm this move."));
      expect(boardCalls).toBe(before + 1);
      expect(card().closest(".col")?.textContent).toContain("To do");
      expect(same().querySelector(".t-title")?.textContent).toBe(otherTitle);
      expect(sdk.mini.portal.request.mock.calls.filter(([, method, path]) => method === "POST" && path === "tasks/t2/move")).toHaveLength(1);
    },
  );

  it.each(["moved again", "edited in destination", "no newer board read"] as const)(
    "keeps the latest teammate state when an exact earlier move receipt arrives: %s", async scenario => {
      const original = must(sdk.mini.portal.request.getMockImplementation());
      const before = structuredClone(must(tasks.find(t => t.id === "t2")));
      const receipt = { ...before, column: "doing", updatedAt: 2 };
      let release!: () => void;
      const held = new Promise<void>(resolve => { release = resolve; });
      sdk.mini.portal.request.mockImplementation(async (account, method, path, body) => {
        if (method === "POST" && path === "tasks/t2/move") {
          expect(body.column).toBe("doing");
          tasks = tasks.map(task => task.id === receipt.id ? { ...receipt } : task);
          await held;
          return { task: receipt };
        }
        return original(account, method, path, body);
      });
      const latestTitle = "Teammate’s newer release notes";
      const nextColumn = scenario === "moved again" ? "review" : "doing";
      const title = (id: string) => host.querySelector(`[data-task="${id}"] .t-title`)?.textContent;
      const column = (id: string) => host.querySelector(`[data-task="${id}"]`)?.closest(".col")?.querySelector(".col-head")?.textContent;
      const moves = () => sdk.mini.portal.request.mock.calls.filter(([, method, path]) => method === "POST" && path.endsWith("/move"));
      try {
        await mount();
        const initialReadCount = boardCalls;
        const other = title("t3");
        await key("ArrowRight", must(host.querySelector('[data-task="t2"]')), { altKey: true });
        expect(moves()).toHaveLength(1);
        if (scenario !== "no newer board read") {
          tasks = tasks.map(task => task.id === before.id ? { ...task, title: latestTitle, column: nextColumn, updatedAt: 3 } : task);
          await act(() => must(host.querySelector<HTMLButtonElement>('button[aria-label="Refresh board"]')).click());
          await vi.waitFor(() => expect(title(before.id)).toBe(latestTitle));
          expect(column(before.id)).toContain(nextColumn === "review" ? "Review" : "Doing");
        }
        await act(async () => { release(); await held; });
        await flush();
        expect.soft(title(before.id)).toBe(scenario === "no newer board read" ? before.title : latestTitle);
        expect.soft(column(before.id)).toContain(nextColumn === "review" ? "Review" : "Doing");
        expect(title("t3")).toBe(other);
        if (scenario === "moved again") {
          expect.soft(host.querySelector(".tb-undo")).toBeNull();
          expect.soft(host.querySelector(".tb-sr")?.textContent).not.toContain("Moved Write release notes to Doing");
        } else {
          expect(host.querySelector(".tb-undo")?.textContent).toContain("Moved to Doing");
        }
        expect(moves()).toHaveLength(1);
        expect(boardCalls).toBe(initialReadCount + (scenario === "no newer board read" ? 0 : 1));
      } finally {
        release();
      }
    },
  );

  it.each(["newer placement", "newer title only", "neighbor renumbering only"] as const)(
    "keeps a delivered newer shared placement from being overwritten by Undo: %s", async change => {
      const original = must(sdk.mini.portal.request.getMockImplementation());
      const card = (id: string) => must(host.querySelector<HTMLElement>(`[data-task="${id}"]`));
      const visibleOrder = () => [...must(card("t2").closest(".col")).querySelectorAll<HTMLElement>("[data-task]")].map(el => el.dataset.task);
      const current = () => must(tasks.find(t => t.id === "t2"));
      const title = "A newer title from the shared board";
      const moves = () => sdk.mini.portal.request.mock.calls.filter(([, method, path]) => method === "POST" && path === "tasks/t2/move");
      sdk.mini.portal.request.mockImplementation(async (account, method, path, body) => {
        if (method !== "POST" || path !== "tasks/t2/move") return original(account, method, path, body);
        const t = current();
        if (body.column === "doing") Object.assign(t, { column: "doing", order: 1, updatedAt: 2 });
        else Object.assign(t, { column: "todo", order: 0, updatedAt: t.updatedAt + 1 });
        return { task: structuredClone(t) };
      });

      await mount();
      await key("ArrowRight", card("t2"), { altKey: true });
      const undo = await vi.waitFor(() => must(button("Undo", host)));
      expect(current()).toMatchObject({ column: "doing", order: 1, updatedAt: 2 });
      expect(visibleOrder()).toEqual(["t1", "t2"]);
      expect(moves()).toHaveLength(1);

      // Both variants can shift the observed ordinal. Only the explicitly moved target has a newer placement revision.
      if (change === "newer placement") {
        Object.assign(current(), { order: 0, updatedAt: 3 });
        Object.assign(must(tasks.find(t => t.id === "t1")), { order: 1 });
      } else if (change === "newer title only") {
        Object.assign(current(), { title, updatedAt: 3 });
      } else {
        Object.assign(current(), { order: 2 });
        tasks.push(mk("neighbor-moved", "Other teammate’s card", "doing", 1));
      }

      const reads = boardCalls;
      await act(() => must(host.querySelector<HTMLButtonElement>('[aria-label="Refresh board"]')).click());
      if (change === "newer title only") await vi.waitFor(() => expect(card("t2").textContent).toContain(title));
      else await vi.waitFor(() => expect(visibleOrder()).toEqual(change === "newer placement" ? ["t2", "t1"] : ["t1", "neighbor-moved", "t2"]));
      await act(() => { undo.click(); undo.click(); });
      await flush();
      if (change === "newer placement") {
        expect(moves(), "Undo must not write over the exact card’s newer position").toHaveLength(1);
        expect(current()).toMatchObject({ column: "doing", order: 0, updatedAt: 3 });
        expect(visibleOrder()).toEqual(["t2", "t1"]);
        expect(sdk.mini.ui.toast).toHaveBeenCalledWith("This task’s position changed. The earlier move was not undone.");
        expect(host.querySelector(".tb-sr")?.textContent).not.toContain("Move undone");
      } else {
        expect(moves()).toHaveLength(2);
        expect(moves()[1]).toEqual(["acct", "POST", "tasks/t2/move", { column: "todo", index: 0 }]);
        expect(current().column).toBe("todo");
        if (change === "newer title only") expect(current().title).toBe(title);
        else expect(must(tasks.find(t => t.id === "neighbor-moved"))).toMatchObject({ column: "doing", order: 1 });
      }
      expect(boardCalls).toBe(reads + 1);
    },
  );

  it.each(["moved again", "still blocked", "unblocked", "no newer board read", "failed Board refresh", "refreshed after refusal"] as const)(
    "keeps shared Board state after a delayed dependency refusal: %s", async scenario => {
      const original = must(sdk.mini.portal.request.getMockImplementation());
      const before = structuredClone(must(tasks.find(task => task.id === "t2")));
      const denied = new MiniApiError("conflict", "Waiting on a dependency", 409, {
        reason: "blocked_by_dependencies", blockers: [{ id: "then", title: "Original dependency" }],
      });
      let release!: () => void;
      const held = new Promise<void>(resolve => { release = resolve; });
      let failRead = false;
      sdk.mini.portal.request.mockImplementation(async (account, method, path, body) => {
        if (method === "POST" && path === "tasks/t2/move" && !body.force) {
          expect(body.column).toBe("doing");
          await held;
          throw denied;
        }
        if (method === "GET" && /\/board$/.test(path) && failRead) {
          boardCalls++;
          throw new Error("Shared board temporarily unavailable");
        }
        return original(account, method, path, body);
      });
      const otherTitle = "Teammate’s newer sign-in task";
      const exactTitle = "Teammate’s revised release notes";
      const card = (id: string) => must(host.querySelector<HTMLElement>(`[data-task="${id}"]`));
      const title = (id: string) => card(id).querySelector(".t-title")?.textContent;
      const col = (id: string) => card(id).closest(".col")?.querySelector(".col-head")?.textContent;
      const refresh = () => act(() => must(host.querySelector<HTMLButtonElement>('button[aria-label="Refresh board"]')).click());
      const moves = () => sdk.mini.portal.request.mock.calls.filter(([, method, path]) => method === "POST" && path.endsWith("/move"));
      const prompt = () => [...document.querySelectorAll('[role="dialog"]')].find(n => n.textContent?.includes("Move a blocked task?"));
      const publishLatest = async () => {
        tasks = tasks.map(task => task.id === "t1"
          ? { ...task, title: otherTitle, column: "done", updatedAt: 2 }
          : task.id === "t2"
            ? { ...task, title: exactTitle, column: scenario === "moved again" ? "review" : "todo", updatedAt: 2,
                ...(scenario === "still blocked" ? { blocked: true, blockedBy: [{ id:"now", title:"Current dependency" }] } : {}) }
            : task);
        await refresh();
        await vi.waitFor(() => expect(title("t1")).toBe(otherTitle));
      };
      try {
        await mount();
        const initial = boardCalls;
        const unchangedTitle = title("t1");
        await key("ArrowRight", card("t2"), { altKey: true });
        expect(col("t2")).toContain("Doing");
        expect(moves()).toHaveLength(1);
        const newer = scenario === "moved again" || scenario === "still blocked" || scenario === "unblocked";
        if (newer) await publishLatest();
        if (scenario === "failed Board refresh") {
          failRead = true;
          await refresh();
          await vi.waitFor(() => expect(host.textContent).toContain("Last confirmed"));
        }
        await act(async () => { release(); await held; });
        await flush();
        expect.soft(title("t1"), "do not replace a newly confirmed teammate card on refusal").toBe(newer ? otherTitle : unchangedTitle);
        expect.soft(col("t1")).toContain(newer ? "Done" : "Doing");
        expect.soft(title("t2")).toBe(newer ? exactTitle : before.title);
        expect.soft(col("t2")).toContain(scenario === "moved again" ? "Review" : "To do");
        expect(host.querySelector(".tb-undo")).toBeNull();
        expect(moves()).toHaveLength(1);
        expect(boardCalls).toBe(initial + (newer || failRead ? 1 : 0));

        if (scenario === "moved again" || scenario === "unblocked") {
          expect.soft(prompt()).toBeUndefined();
          expect.soft(sdk.mini.ui.toast).toHaveBeenCalledWith("Portal did not apply this move. Review the current board before moving the task again.");
        } else {
          const blocked = must(prompt(), "dependency prompt");
          expect.soft(blocked.textContent).toContain(scenario === "still blocked" ? "Current dependency" : "Original dependency");
          const confirm = must(button("Move anyway", blocked));
          if (scenario === "refreshed after refusal") {
            await publishLatest();
            expect.soft(prompt()).toBeUndefined();
            await act(() => confirm.click());
            expect(moves()).toHaveLength(1);
          } else {
            await act(() => confirm.click());
            await flush();
            expect(moves()).toHaveLength(2);
            expect(moves()[1]?.[3]).toMatchObject({ column: "doing", force: true });
            expect(col("t2")).toContain("Doing");
          }
        }
      } finally {
        release();
      }
    },
  );

  it.each(["confirmed", "unavailable"] as const)(
    "preserves independent milestone progress after a delayed dependency refusal: %s", async milestoneRead => {
      const original = must(sdk.mini.portal.request.getMockImplementation());
      const denied = new MiniApiError("conflict", "Waiting on a dependency", 409, {
        reason: "blocked_by_dependencies", blockers: [{ id: "then", title: "Original dependency" }],
      });
      let release!: () => void;
      const held = new Promise<void>(resolve => { release = resolve; });
      let nextRead = false;
      const milestone = "release";
      tasks = [mk("t2", "Release notes", "todo", 0, { milestoneId: milestone })];
      sdk.mini.portal.request.mockImplementation(async (account, method, path, body) => {
        if (method === "GET" && /\/board$/.test(path)) {
          const data = await original(account, method, path, body);
          return { ...data, board: { ...data.board, columns: data.board.columns.slice(0, 2) } };
        }
        if (method === "GET" && path === "projects/prj_1/milestones") {
          if (nextRead && milestoneRead === "unavailable") throw new Error("Milestones temporarily unavailable");
          return { milestones: [{ id: milestone, title: "Release milestone", status: "open", dueDate: null,
            totalTasks: 3, doneTasks: nextRead ? 2 : 1 }] };
        }
        if (method === "POST" && path === "tasks/t2/move") {
          await held;
          throw denied;
        }
        return original(account, method, path, body);
      });
      const progress = () => must(host.querySelector('option[value="release"]')).textContent;
      try {
        await mount();
        expect(progress()).toContain("1/3");
        await key("ArrowRight", must(host.querySelector('[data-task="t2"]')), { altKey: true });
        expect(progress()).toContain("2/3");
        nextRead = true;
        const beforeRefresh = boardCalls;
        await act(() => must(host.querySelector<HTMLButtonElement>('button[aria-label="Refresh board"]')).click());
        await vi.waitFor(() => expect(boardCalls).toBe(beforeRefresh + 1));
        await flush();
        expect(progress()).toContain("2/3");
        await act(async () => { release(); await held; });
        await flush();
        expect(progress(), "keep the confirmed count but reverse the optimistic count after an unavailable read")
          .toContain(milestoneRead === "confirmed" ? "2/3" : "1/3");
        expect(sdk.mini.portal.request.mock.calls.filter(([, method, path]) => method === "POST" && path.endsWith("/move"))).toHaveLength(1);
      } finally {
        release();
      }
    },
  );

  it("does not announce an Undo as confirmed when the board refuses the move", async () => {
    await mount();
    const card = must(host.querySelector<HTMLElement>('[data-task="t2"]'));
    await key("ArrowRight", card, { altKey: true });
    await flush();
    const request = must(sdk.mini.portal.request.getMockImplementation());
    let refuse!: () => void;
    sdk.mini.portal.request.mockImplementation(async (account, method, path, body) => {
      if (method === "POST" && path === "tasks/t2/move" && body.column === "todo") {
        return new Promise((_resolve, reject) => { refuse = () => reject(new Error("Undo was refused")); });
      }
      return request(account, method, path, body);
    });
    await act(() => must(button("Undo", host)).click());
    await vi.waitFor(() => expect(refuse).toBeTypeOf("function"));
    const announcement = () => host.querySelector("[aria-live]")?.textContent;
    expect(announcement()).not.toContain("Move undone");
    await act(async () => { refuse(); });
    await flush();
    expect(sdk.mini.ui.toastError).toHaveBeenCalledWith("Undo was refused");
    expect(announcement()).not.toContain("Move undone");
    expect(sdk.mini.portal.request.mock.calls.filter(([, method, path]) => method === "POST" && path === "tasks/t2/move")).toHaveLength(2);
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

  it.each(["narrow agenda", "wide timeline"] as const)("uses Team Board keyboard shortcuts on exact dated and unscheduled tasks in the %s", async layout => {
    const narrow = layout === "narrow agenda";
    const media = vi.spyOn(window, "matchMedia").mockReturnValue({ matches: narrow } as MediaQueryList);
    const title = "Release handoff";
    const notes = "The unscheduled teammate task has this exact checklist";
    tasks = [
      mk("scheduled", title, "todo", 0, { due: offset(2), notes: "This is the dated card's checklist" }),
      mk("unscheduled", title, "todo", 1, { notes }),
    ];
    try {
      await mount();
      const timeline = must(button("Timeline", host), "the Timeline view");
      await act(() => timeline.click());
      const dated = await vi.waitFor(() => must(host.querySelector<HTMLButtonElement>(
        narrow ? '[data-agenda-task="scheduled"]' : '.tl-pill[data-task="scheduled"]'), "the scheduled task"));
      const undated = must(host.querySelector<HTMLButtonElement>('[data-unscheduled="unscheduled"]'), "the unscheduled task");
      timeline.focus();

      await key("j", timeline);
      expect(document.activeElement).toBe(dated);
      await key("j", dated);
      expect(document.activeElement).toBe(undated);
      await key("k", undated);
      expect(document.activeElement).toBe(dated);
      await key("j", dated);
      expect(document.activeElement).toBe(undated);
      await key("e", undated);
      expect(host.querySelector<HTMLInputElement>('input[aria-label="Task title"]')?.value).toBe(title);
      expect(host.querySelector<HTMLTextAreaElement>("#ts-notes")?.value).toBe(notes);
      expect(sdk.mini.portal.request.mock.calls.filter(([, method]) => method !== "GET")).toEqual([]);
    } finally { media.mockRestore(); }
  });

  it("reloads when a teammate changes a task, and polls slowly while live", async () => {
    await mount();
    const before = boardCalls;
    expect(host.textContent).toContain("Live");
    tasks.push(mk("t9", "Added by a teammate", "todo", 5));
    await act(async () => { for (const cb of must(sdk.handlers.get("portal.invalidate"), "sdk.handlers.get(\"portal.invalidate\")")) cb({ type: "portal.invalidate", account: "acct", orgId: "org_1", scopes: ["tasks"], workspaceIds: ["ws_1"], projectIds: ["prj_1"], seq: 3 }); });
    await wait(400);
    await flush();
    expect(boardCalls).toBe(before + 1);
    expect(titles()).toContain("Added by a teammate");
    // somebody else's project: nothing happens
    await act(async () => { for (const cb of must(sdk.handlers.get("portal.invalidate"), "sdk.handlers.get(\"portal.invalidate\")")) cb({ type: "portal.invalidate", orgId: "org_1", scopes: ["tasks"], workspaceIds: ["ws_1"], projectIds: ["prj_7"] }); });
    await wait(400);
    expect(boardCalls).toBe(before + 1);
  });

  it("a live change that arrives during a write is applied after it, not on top of it", async () => {
    await mount();
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const base = must(sdk.mini.portal.request.getMockImplementation(), "sdk.mini.portal.request.getMockImplement");
    sdk.mini.portal.request.mockImplementation(async (a: string, m: string, p: string, b?: any) => { if (/\/move$/.test(p)) await gate; return base(a, m, p, b); });
    const card = host.querySelector('[data-task="t2"]') as HTMLElement;
    await key("ArrowRight", card, { altKey: true });
    const during = boardCalls;
    await act(async () => { for (const cb of must(sdk.handlers.get("portal.invalidate"), "sdk.handlers.get(\"portal.invalidate\")")) cb({ type: "portal.invalidate", orgId: "org_1", scopes: ["tasks"], workspaceIds: ["ws_1"], projectIds: ["prj_1"] }); });
    await wait(400);
    expect(boardCalls).toBe(during); // held back: the card would flicker
    release();
    await flush();
    expect(boardCalls).toBe(during + 1); // then refreshed
  });

  it.each([
    ["milestone", "Milestone: Review release", ["t1"]],
    ["no milestone", "No milestone", ["t3", "t4"]],
    ["Decisions", "Decisions only", ["t3"]],
    ["Tasks", "Tasks only", ["t1", "t2", "t4"]],
  ] as const)("names the exact %s filter before sharing a Board snapshot", async (pick, description, ids) => {
    const milestone: Milestone = {id: "target-release", title: "Review release", status: "open", dueDate: null};
    const other = {...milestone, id: "other-release"};
    tasks = [
      mk("t1", "Target milestone task", "todo", 0, {milestoneId: milestone.id}),
      mk("t2", "Different milestone task", "todo", 1, {milestoneId: other.id}),
      mk("t3", "Recorded choice", "todo", 2, {labels: ["Decision"]}),
      mk("t4", "Unscheduled task", "todo", 3),
    ];
    const original = must(sdk.mini.portal.request.getMockImplementation());
    sdk.mini.portal.request.mockImplementation(async (account, method, path, body) => {
      if (method === "GET" && path === "projects/prj_1/milestones") return {milestones: [milestone, other]};
      return original(account, method, path, body);
    });
    await mount();
    await act(() => {
      if (pick === "milestone" || pick === "no milestone") {
        const control = must(host.querySelector<HTMLSelectElement>('[aria-label="Filter by milestone"]'));
        control.value = pick === "milestone" ? milestone.id : "none";
        control.dispatchEvent(new Event("change", {bubbles: true}));
      } else {
        const group = must(host.querySelector('[aria-label="Show tasks or decisions"]'));
        must([...group.querySelectorAll<HTMLButtonElement>("button")].find(item => item.textContent?.trim() === pick)).click();
      }
    });
    expect([...host.querySelectorAll("[data-task]")].map(row => row.getAttribute("data-task"))).toEqual(ids);
    const reads = sdk.mini.portal.request.mock.calls.length;
    await act(() => must(button("Share snapshot", host)).click());
    const dialog = must(document.querySelector('[role="dialog"][aria-label="Share a snapshot"]'));
    expect(dialog.querySelector(".tb-share-sum")?.textContent).toBe(`${ids.length} of 4 tasks, filtered by ${description}. It does not change when the board does.`);
    expect(dialog.querySelector<HTMLInputElement>('input[type="text"]')?.value)
      .toBe(`Engineering · Mini 1.4 board: ${description} (${ids.length} of 4)`);
    expect(sdk.mini.portal.request).toHaveBeenCalledTimes(reads);
    expect(sdk.mini.portal.request.mock.calls.filter(([, method]) => method !== "GET")).toEqual([]);
  });

  it("shares a snapshot of the filtered board through the portal", async () => {
    await mount();
    await act(async () => { ([...host.querySelectorAll('[aria-label="Quick filters"] button')].find((c) => c.textContent?.startsWith("Overdue")) as HTMLButtonElement).click(); });
    await act(async () => { button("Share snapshot", host).click(); });
    const dialog = must(document.querySelector('[role="dialog"]'), "document.querySelector('[role=\"dialog\"]'");
    expect(dialog.textContent).toContain("1 of 4 tasks, filtered by Overdue");
    await act(async () => { button("Share snapshot", dialog).click(); });
    await flush();
    const call = must(sdk.mini.portal.request.mock.calls.find((c) => /snapshots$/.test(c[2] as string)), "sdk.mini.portal.request.mock.calls.find(");
    expect(call.slice(0, 3)).toEqual(["acct", "POST", "orgs/org_1/snapshots"]);
    const req = call[3] as any;
    expect(req).toMatchObject({ kind: "report", visibility: "org", workspaceId: "ws_1", projectId: "prj_1" });
    expect(req.title).toBe("Engineering · Mini 1.4 board: Overdue (1 of 4)");
    const content = JSON.parse(req.content);
    expect(content).toMatchObject({ filter: { quick: ["overdue"] }, counts: { shown: 1, total: 4 } });
    expect(content.tasks.map((t: any) => t.title)).toEqual(["Fix login redirect"]);
    expect(sdk.mini.ui.toast).toHaveBeenCalledWith(expect.stringContaining("Shared with members of Engineering · Mini 1.4"));
  });

  it("does not share a board snapshot after Cancel even before the dialog repaints", async () => {
    await mount();
    await act(() => { button("Share snapshot", host).click(); });
    const dialog = must(document.querySelector('[role="dialog"]'));
    await act(async () => {
      const priorShare = button("Share snapshot", dialog);
      button("Cancel", dialog).click();
      priorShare.click();
    });
    await flush();
    const writes = () => sdk.mini.portal.request.mock.calls.filter(([, method, path]) => method === "POST" && path.endsWith("/snapshots"));
    expect(writes()).toEqual([]);
    expect(sdk.mini.ui.toast).not.toHaveBeenCalled();
    expect(document.querySelector('[role="dialog"]')).toBeNull();

    await act(() => { button("Share snapshot", host).click(); });
    const reopened = must(document.querySelector('[role="dialog"]'));
    await act(async () => { const share = button("Share snapshot", reopened); share.click(); share.click(); });
    await flush();
    expect(writes()).toHaveLength(1);
  });

  it("shares the settled title and notes choice once before the dialog repaints", async () => {
    must(tasks[0], "fixture task").notes = "PRIVATE-FIXTURE-NOTE";
    await mount();
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const base = must(sdk.mini.portal.request.getMockImplementation());
    sdk.mini.portal.request.mockImplementation(async (a: string, method: string, path: string, body?: unknown) => {
      if (method === "POST" && path.endsWith("/snapshots")) await gate;
      return base(a, method, path, body);
    });
    await act(async () => { button("Share snapshot", host).click(); });
    const dialog = must(document.querySelector('[role="dialog"]'));
    const title = must(dialog.querySelector<HTMLInputElement>('input[type="text"]'));
    const notes = must(dialog.querySelector<HTMLInputElement>('input[type="checkbox"]'));
    const share = button("Share snapshot", dialog);
    try {
      await act(async () => {
        title.value = "Reviewed project view";
        title.dispatchEvent(new Event("input", { bubbles: true }));
        notes.checked = false;
        notes.dispatchEvent(new Event("change", { bubbles: true }));
        share.click();
        share.click();
        button("Cancel", dialog).click();
      });
      const writes = sdk.mini.portal.request.mock.calls.filter(([, method, path]) => method === "POST" && path.endsWith("/snapshots"));
      expect(writes).toHaveLength(1);
      expect(writes[0]?.[3]).toMatchObject({ title: "Reviewed project view", visibility: "org", workspaceId: "ws_1", projectId: "prj_1" });
      expect(JSON.stringify(writes[0]?.[3])).not.toContain("PRIVATE-FIXTURE-NOTE");
      expect(document.querySelector('[role="dialog"]')).toBe(dialog);
      expect(sdk.mini.ui.toast).not.toHaveBeenCalled();
    } finally {
      await act(async () => { release(); });
    }
    await flush();
    expect(sdk.mini.ui.toast).toHaveBeenCalledTimes(1);
  });

  it("shows which task holds a secret when the portal refuses the snapshot", async () => {
    refuse = Object.assign(new Error("invalid input"), { code: "invalid_input", detail: { reason: "secret_detected", paths: ["body.tasks[0].notes"] } });
    await mount();
    await act(async () => { button("Share snapshot", host).click(); });
    const dialog = must(document.querySelector('[role="dialog"]'), "document.querySelector('[role=\"dialog\"]'");
    await act(async () => { button("Share snapshot", dialog).click(); });
    await flush();
    expect(document.querySelector('[role="dialog"]')?.textContent).toMatch(/Not shared: .* secret in “/);
    expect(sdk.mini.ui.toast).not.toHaveBeenCalled();
  });

  it("announces the filter count to screen readers", async () => {
    await mount();
    await type(host.querySelector('input[aria-label="Search tasks"]') as HTMLInputElement, "login");
    await wait(650);
    expect(must(host.querySelector("[aria-live]"), "host.querySelector(\"[aria-live]\")").textContent).toBe("1 of 4 tasks shown");
  });

  it("announces the new filtered total after a teammate adds a nonmatching task", async () => {
    await mount();
    const liveCount = must(host.querySelector('.tb-sr[aria-live="polite"]'));
    expect(liveCount.textContent).toBe("");
    const search = must(host.querySelector<HTMLInputElement>('input[aria-label="Search tasks"]'));
    search.focus();
    await type(search, "login");
    await vi.waitFor(() => expect(liveCount.textContent).toBe("1 of 4 tasks shown"));
    const before = boardCalls;
    const change = (projectId: string) => act(() => {
      for (const cb of must(sdk.handlers.get("portal.invalidate"), "live Board listener")) {
        cb({ type: "portal.invalidate", account: "acct", orgId: "org_1", scopes: ["tasks"],
          workspaceIds: ["ws_1"], projectIds: [projectId] });
      }
    });

    // An ordinary collaborator saved a new task which does not match the current local filter.
    tasks.push(mk("peer-added", "New team checklist", "todo", 5));
    await change("prj_7");
    await wait(350);
    expect(boardCalls).toBe(before);
    expect(liveCount.textContent).toBe("1 of 4 tasks shown");

    await change("prj_1");
    await vi.waitFor(() => expect(host.querySelector(".tb-count")?.textContent).toBe("1 of 5 tasks"));
    await wait(650);
    expect.soft(liveCount.textContent).toBe("1 of 5 tasks shown");
    expect(titles()).toEqual(["Fix login redirect"]);
    expect(boardCalls).toBe(before + 1);
    expect(search.value).toBe("login");
    expect(document.activeElement).toBe(search);

    tasks = tasks.map(t => t.id === "peer-added" ? { ...t, title: "Revised team checklist" } : t);
    await change("prj_1");
    await vi.waitFor(() => expect(boardCalls).toBe(before + 2));
    await wait(650);
    expect.soft(liveCount.textContent).toBe("1 of 5 tasks shown"); // no duplicate live-region wording
    expect(host.querySelector(".tb-count")?.textContent).toBe("1 of 5 tasks");
    expect(document.activeElement).toBe(search);
    expect(sdk.mini.portal.request.mock.calls.every(([, method]) => method === "GET")).toBe(true);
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

async function previewDone(id: string) {
  const selector = `[data-task="${id}"]`;
  await vi.waitFor(() => expect(host.querySelector(selector)).not.toBeNull());
  await act(async () => { must(host.querySelector<HTMLButtonElement>(selector), "task card").click(); });
  await vi.waitFor(() => expect(document.querySelector("#ts-col")).not.toBeNull());
  const select = must(document.querySelector<HTMLSelectElement>("#ts-col"), "column select");
  expect([...select.options].find(o => o.value === "done")?.disabled).toBe(false);
  select.value = "done";
  await act(async () => { select.dispatchEvent(new Event("change", { bubbles: true })); });
  await act(async () => { must(button("Review completion")).click(); });
  await flush();
}

it("opens the covered task but denies completion if Portal did not authorize this reviewer", async () => {
  reviewWorkflow = { reviewColumn:"review", doneColumn:"done", reviewerId:"u1", revision:"rule-1", requireExactReview:true };
  const covered = mk("covered", "Covered release", "review", 0);
  tasks.push(covered);
  const next = sdk.mini.portal.request.getMockImplementation();
  sdk.mini.portal.request.mockImplementation(async (account, method, path, data) => {
    if (method === "GET" && path === "tasks/covered") return { task:covered, reviewedRevision:"r",
      completionAuthority:{ workflowRevision:"rule-1", canComplete:false } };
    return next?.(account, method, path, data);
  });
  await mount();
  await previewDone("covered");
  await vi.waitFor(() => expect(document.body.textContent).toContain("You are not the current reviewer"));
  expect(button("Mark as done")).toBeUndefined();
  expect(sdk.mini.portal.request.mock.calls.filter(([, method]) => method === "PATCH")).toHaveLength(0);
});

const coverageFixture = process.env.P93_FIXTURE;
it.skipIf(!coverageFixture)("closes a real covered review only for its acting reviewer", async () => {
  const f = JSON.parse(coverageFixture ?? "{}") as {
    base:string; org:string; backup:string; token:string; leadId:string; leadToken:string; task:Task; neighbor:Task; rankPredecessor?:Task;
  };
  async function request(token: string, method: string, path: string, body?: unknown) {
    const res = await fetch(`${f.base}/portal/v1/${path}`, {method, headers:{
      Authorization:`Bearer ${token}`, "Content-Type":"application/json",
    }, ...(body === undefined ? {} : {body:JSON.stringify(body)})});
    if (!res.ok) throw new Error(`Portal returned ${res.status}`);
    return res.json();
  }
  const context = (account: string) => ({ account, org:`${account}/${f.org}`, workspace:`${account}/${f.task.workspaceId}`,
    project:`${account}/${f.task.projectId}` });
  sdk.mini.portal.request.mockImplementation((account, method, path, body) => request(
    account === "lead" ? f.leadToken : f.token, method, path, body));
  await mount(context("lead"));
  await previewDone(f.task.id);
  await vi.waitFor(() => expect(document.body.textContent).toContain("You are not the current reviewer"));
  expect(button("Mark as done")).toBeUndefined();
  expect(sdk.mini.portal.request.mock.calls.filter(([, method]) => method === "PATCH")).toHaveLength(0);
  const neighborPath = `tasks/${f.neighbor.id}`;
  const neighborBefore = await request(f.leadToken, "GET", neighborPath);

  await act(async () => render(null, host));
  await mount(context("backup"));
  const taskPath = `tasks/${f.task.id}`;
  const backup = await request(f.token, "GET", taskPath);
  await previewDone(f.task.id);
  await vi.waitFor(() => expect(button("Mark as done")?.disabled).toBe(false));
  if (f.rankPredecessor) {
    const predecessorPath = `tasks/${f.rankPredecessor.id}`;
    const predecessor = await request(f.leadToken, "GET", predecessorPath);
    await request(f.leadToken, "PATCH", predecessorPath, { column:"done",
      workflowRevision:predecessor.completionAuthority.workflowRevision, reviewedRevision:predecessor.completionReviewedRevision });
    const compacted = await request(f.token, "GET", taskPath);
    expect(compacted.task.order).toBeLessThan(backup.task.order);
    expect(compacted.reviewedRevision).not.toBe(backup.reviewedRevision);
    expect(compacted.completionReviewedRevision).toBe(backup.completionReviewedRevision);
  }
  await act(async () => { must(button("Mark as done")).click(); });
  await vi.waitFor(async () => expect((await request(f.token, "GET", taskPath)).task.column).toBe("done"));
  expect(sdk.mini.portal.request.mock.calls.filter(([, method, path]) => method === "PATCH" && path === taskPath)).toHaveLength(1);
  const query = `taskRevision=${backup.completionReviewedRevision ?? backup.reviewedRevision}&workflowRevision=${backup.completionAuthority.workflowRevision}`;
  expect((await request(f.token, "GET", `${taskPath}/completion-receipt?${query}`)).receipt).not.toBeNull();
  expect((await request(f.leadToken, "GET", `${taskPath}/completion-receipt?${query}`)).receipt).toBeNull();
  const neighborAfter = await request(f.leadToken, "GET", neighborPath);
  expect(neighborAfter.reviewedRevision).toBe(neighborBefore.reviewedRevision);
  expect(neighborAfter.task.column).toBe("review");
  expect(neighborAfter.completionAuthority.canComplete).toBe(true);
});


it("opens an exact Agent text plan only on request and discards closed or mismatched reads", async () => {
  reviewWorkflow = { reviewColumn: "review", doneColumn: "done", reviewerId: "u1", revision: "workflow-plan", requireExactReview: true };
  tasks = [mk("t-planned", "Review shared plan", "review", 0)];
  const proof = "b".repeat(64);
  const output = "<strong>Exact proposed plan</strong>\nVerify the current task.";
  const exact = { taskId: "t-planned", workflowRevision: reviewWorkflow.revision, reviewedRevision: proof,
    plan: { id: "plan1", digest: createHash("sha256").update(output).digest("hex"), output } };
  let release: (value: unknown) => void = () => { throw new Error("No request to release"); };
  let response: "defer" | "stale" | "exact" = "defer";
  const original = must(sdk.mini.portal.request.getMockImplementation());
  sdk.mini.portal.request.mockImplementation((account, method, path, body) => {
    if (method === "GET" && path === "tasks/t-planned") return Promise.resolve({
      task: structuredClone(tasks[0]), completionReviewedRevision: proof,
      completionAuthority: { workflowRevision: must(reviewWorkflow, "reviewWorkflow").revision, canComplete: true },
    });
    if (method === "GET" && path.endsWith("/assigned-agent/review-plan")) {
      if (response === "defer") return new Promise(resolve => { release = resolve; });
      return Promise.resolve(response === "exact" ? exact : { ...exact, reviewedRevision: "a".repeat(64) });
    }
    return original(account, method, path, body);
  });
  const opens = () => sdk.mini.portal.request.mock.calls.filter(([, method, path]) =>
    method === "GET" && path.endsWith("/assigned-agent/review-plan")).length;
  await mount();
  await previewDone("t-planned");
  expect(opens()).toBe(0);
  await act(async () => { must(button("Open Agent text plan")).click(); });
  expect(opens()).toBe(1);
  await act(async () => { must(button("Cancel")).click(); });
  await act(async () => release(exact));
  expect(document.body.textContent).not.toContain("Exact proposed plan");

  response = "stale";
  await previewDone("t-planned");
  await act(async () => { must(button("Open Agent text plan")).click(); });
  await vi.waitFor(() => expect(document.body.textContent).toContain("Mini could not verify an Agent text plan"));
  expect(document.body.textContent).not.toContain("Exact proposed plan");
  await act(async () => { must(button("Cancel")).click(); });

  response = "exact";
  await previewDone("t-planned");
  await act(async () => { must(button("Open Agent text plan")).click(); });
  const section = () => must(document.querySelector("[aria-label='Agent text plan']"));
  await vi.waitFor(() => expect(section().textContent).toContain(output));
  expect(section().querySelector("strong")).toBeNull();
  expect(section().textContent).toContain("not proof that the work was done");
  expect(opens()).toBe(3);
  expect(tasks[0]?.column).toBe("review");
  expect(sdk.mini.portal.request.mock.calls.filter(([, method]) => method === "PATCH" || method === "POST")).toHaveLength(0);
});


it("checks the exact sign-off before allowing a reopened plan to be signed again", async () => {
  reviewWorkflow = { reviewColumn: "review", doneColumn: "done", reviewerId: "u1", revision: "workflow-plan", requireExactReview: true };
  tasks = [mk("t-signed", "Previously signed plan", "review", 0)];
  const reviewedRevision = "b".repeat(64);
  const output = "Check release notes.";
  const plan = { id: "plan1", digest: createHash("sha256").update(output).digest("hex"), output };
  const exact = { taskId: "t-signed", workflowRevision: reviewWorkflow.revision, reviewedRevision, plan };
  const prior = must(sdk.mini.portal.request.getMockImplementation());
  let lookup: "bad" | "saved" = "bad";
  sdk.mini.portal.request.mockImplementation((account, method, path, body) => {
    if (path === "tasks/t-signed") return Promise.resolve({ task: structuredClone(tasks[0]),
      completionReviewedRevision: reviewedRevision, completionAuthority: { workflowRevision: must(reviewWorkflow, "reviewWorkflow").revision, canComplete: true } });
    if (path.endsWith("/review-plan")) return Promise.resolve(exact);
    if (path.endsWith("/sign-off")) return Promise.resolve({ kind: "text-plan-only", receipt: {
      taskId: exact.taskId, workflowRevision: exact.workflowRevision, reviewedRevision, reviewerId: "u1",
      resultId: lookup === "saved" ? plan.id : "different-plan", planDigest: plan.digest, recordedAt: 1,
    } });
    return prior(account, method, path, body);
  });
  await mount();
  await previewDone("t-signed");
  await act(async () => { must(button("Open Agent text plan")).click(); });
  await vi.waitFor(() => expect(document.body.textContent).toContain("Mini could not check the plan sign-off"));
  expect(button("Sign off on text plan")).toBeUndefined();
  lookup = "saved";
  await act(async () => { must(button("Check plan sign-off")).click(); });
  await vi.waitFor(() => expect(document.body.textContent).toContain("Signed off on the text plan."));
  expect(button("Sign off on text plan")).toBeUndefined();
  expect(sdk.mini.portal.request.mock.calls.filter(([, method, path]) => method === "POST" && String(path).endsWith("/sign-off"))).toEqual([]);
});

describe("unsent Team Board plan feedback on passive close", () => {
  let planVersion: 1 | 2 | 3;
  const revisedField = (version: 2 | 3) => must(document.querySelector<HTMLTextAreaElement>(
    version === 2 ? 'textarea[aria-label="Revised plan feedback"]' : 'textarea[aria-label="Version 3 plan feedback"]'));
  const requestRevised = (version: 2 | 3) => version === 2 ? "Request changes to revised plan" : "Request changes to version 3";
  async function openRevisedFeedback(id: string, version: 2 | 3) {
    await previewDone(id);
    await act(() => must(button("Open Agent text plan")).click());
    await vi.waitFor(() => expect(button("Open revised plan")?.disabled).toBe(false));
    await act(() => must(button("Open revised plan")).click());
    if (version === 3) {
      await vi.waitFor(() => expect(button("Open version 3")?.disabled).toBe(false));
      await act(() => must(button("Open version 3")).click());
    }
    await vi.waitFor(() => expect(button(requestRevised(version))?.disabled).toBe(false));
    await act(() => must(button(requestRevised(version))).click());
    return revisedField(version);
  }

  async function openFeedback(id: string) {
    await previewDone(id);
    await act(() => must(button("Open Agent text plan")).click());
    await vi.waitFor(() => expect(button("Request changes to text plan")?.disabled).toBe(false));
    await act(() => must(button("Request changes to text plan")).click());
    return must(document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Plan change feedback"]'));
  }

  const review = () => document.querySelector('[role="dialog"][aria-label="Review task before closing"]');
  const dismiss = async (way: "Escape" | "backdrop" | "header close", field: HTMLTextAreaElement) => {
    if (way === "Escape") await key("Escape", field);
    else if (way === "backdrop") await act(() => must(review()?.previousElementSibling as HTMLElement | undefined, "review backdrop").click());
    else await act(() => must(review()?.querySelector<HTMLButtonElement>('.dh [aria-label="Close"]')).click());
  };
  const expectNoWrites = () => {
    expect(sdk.mini.portal.request.mock.calls.filter(([, method]) => method !== "GET")).toEqual([]);
    expect(sdk.mini.kv.compareExchange).not.toHaveBeenCalled();
  };

  beforeEach(() => {
    planVersion = 1;
    const workflowRevision = "workflow-feedback";
    reviewWorkflow = { reviewColumn: "review", doneColumn: "done", reviewerId: "u1", revision: workflowRevision, requireExactReview: true };
    tasks = [mk("feedback-a", "Review release", "review", 0), mk("feedback-b", "Review release", "review", 1)];
    const original = must(sdk.mini.portal.request.getMockImplementation());
    sdk.mini.portal.request.mockImplementation(async (account, method, path, body) => {
      const [, id, tail] = /^tasks\/(feedback-[ab])(.*)$/.exec(path) ?? [];
      if (method === "GET" && id) {
        const reviewedRevision = (id === "feedback-a" ? "a" : "b").repeat(64);
        if (!tail) return { task: structuredClone(tasks.find(task => task.id === id)), completionReviewedRevision: reviewedRevision,
          completionAuthority: { workflowRevision, canComplete: true },
          ...(planVersion > 1 ? { assignedPlanCompletion: { status: "awaiting-decision" } } : {}) };
        const route = "/assigned-agent/review-plan";
        const record = { taskId: id, workflowRevision, reviewedRevision };
        const originalId = `plan-${id}`, revisionId = `revision-${id}`;
        const plan = (planId: string, output: string) => ({ id: planId, output,
          digest: createHash("sha256").update(output).digest("hex") });
        const rootPlan = plan(originalId, `Plan for ${id}`);
        const revisedPlan = plan(revisionId, `Version 2 for ${id}`);
        const review = { ...record, reviewerId: "u1", recordedAt: 1 };
        if (tail === route) return { ...record, supportsChangeRequests: true, plan: rootPlan };
        const originalRoute = `${route}/${originalId}`, revisionRoute = `${originalRoute}/published-revision`;
        const successorRoute = `${revisionRoute}/${revisionId}/successor`;
        if (planVersion > 1 && tail === `${originalRoute}/request-changes`) return {
          kind: "text-plan-changes-requested", receipt: { ...review, resultId: originalId,
            planDigest: rootPlan.digest, feedback: "Recorded feedback on the original plan." },
        };
        if (planVersion > 1 && tail === revisionRoute) return { ...record, originalResultId: originalId, version: 2,
          publishedAt: 2, supportsRevisionDecision: true, plan: revisedPlan };
        if (planVersion === 3 && tail === `${revisionRoute}/${revisionId}/decision`) return {
          kind: "revised-text-plan-decision", version: 2, receipt: { ...review, originalResultId: originalId,
            draftId: revisionId, planDigest: revisedPlan.digest, decision: "changes-requested", feedback: "Recorded version 2 feedback." },
        };
        if (planVersion === 3 && tail === successorRoute) return { ...record, kind: "assigned-plan-published-successor",
          originalResultId: originalId, version: 3, parentVersion: 2, parentId: revisionId, publishedAt: 3,
          supportsRevisionDecision: true, plan: plan(`successor-${id}`, `Version 3 for ${id}`) };
        if (tail?.endsWith("/sign-off") || tail?.endsWith("/request-changes") || tail?.endsWith("/decision"))
          throw new MiniApiError("not_found", "No decision recorded", 404);
      }
      return original(account, method, path, body);
    });
  });

  it.each(["Escape", "backdrop", "header close"] as const)("keeps raw feedback after %s unless the reviewer explicitly discards it", async way => {
    await mount();
    const field = await openFeedback("feedback-a");
    const text = "  Keep the release check.\nReview rollback.  ";
    await act(() => {
      field.focus();
      field.value = text;
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const reads = sdk.mini.portal.request.mock.calls.length;
    const localWrites = sdk.mini.kv.set.mock.calls.length;
    await dismiss(way, field);
    expect(review()).not.toBeNull();
    expect(review()?.textContent).toContain("Discard unsent plan feedback?");
    expect(review()?.querySelector('textarea[aria-label="Plan change feedback"]')).toBe(field);
    expect(field.value).toBe(text);
    await act(() => must(button("Keep editing", must(review()))).click());
    expect(review()?.textContent).not.toContain("Discard unsent plan feedback?");
    expect(field.value).toBe(text);
    expect(document.activeElement).toBe(field);
    expect(review()?.textContent).toContain("Plan for feedback-a");
    expect(sdk.mini.portal.request).toHaveBeenCalledTimes(reads);
    expect(sdk.mini.kv.set).toHaveBeenCalledTimes(localWrites);
    expectNoWrites();

    await dismiss(way, field);
    await act(() => must(button("Discard draft", must(review()))).click());
    expect(review()).toBeNull();
    const decoy = await openFeedback("feedback-b");
    expect(review()?.textContent).toContain("Plan for feedback-b");
    expect(decoy.value).toBe("");
    expectNoWrites();
  });

  it.each(["typed", "composing"] as const)("keeps %s original Agent feedback when checking plan sign-off", async mode => {
    await mount();
    const field = await openFeedback("feedback-a");
    const check = must(button("Check plan sign-off", must(review())));
    const realFixture = must(sdk.mini.portal.request.getMockImplementation());
    const signOffReads = vi.fn();
    let fail = true;
    sdk.mini.portal.request.mockImplementation(async (account, method, path, body) => {
      if (method === "GET" && path === "tasks/feedback-a/assigned-agent/review-plan/plan-feedback-a/sign-off") {
        signOffReads();
        if (fail) throw new MiniApiError("network_error", "Synthetic sign-off unavailable", 503);
      }
      return realFixture(account, method, path, body);
    });
    const text = "  Check the deployment notes.\nReview rollback.  ";
    const interim = mode === "composing" ? "下書き" : text;
    const reads = sdk.mini.portal.request.mock.calls.length;
    const localWrites = sdk.mini.kv.set.mock.calls.length;
    await act(() => {
      field.focus();
      if (mode === "composing") field.dispatchEvent(new Event("compositionstart", { bubbles: true }));
      field.value = interim;
      field.dispatchEvent(new Event("input", { bubbles: true }));
      // A queued Check can run before the button has repainted as disabled.
      expect(check.disabled).toBe(false);
      check.click();
    });
    await flush(3);
    expect.soft(signOffReads, "unsent original feedback must block the sign-off read").not.toHaveBeenCalled();
    expect.soft(field.isConnected, "the original feedback editor must stay mounted").toBe(true);
    expect.soft(check.disabled).toBe(true);
    expect.soft(review()?.textContent).toContain("Finish or cancel your plan feedback before checking sign-off.");
    expectNoWrites();
    if (!field.isConnected || !check.disabled) return;
    expect(sdk.mini.portal.request).toHaveBeenCalledTimes(reads);
    expect(field.value).toBe(interim);
    expect(document.activeElement).toBe(field);

    if (mode === "composing") {
      await dismiss("backdrop", field);
      expect(review()?.textContent).not.toContain("Discard unsent plan feedback?");
      expect(field.isConnected).toBe(true);
      await act(() => {
        field.value = text;
        field.dispatchEvent(new Event("compositionend", { bubbles: true }));
      });
    }
    await dismiss("backdrop", field);
    expect(review()?.textContent).toContain("Discard unsent plan feedback?");
    await act(() => must(button("Keep editing", must(review()))).click());
    expect(field.value).toBe(text);
    expect(document.activeElement).toBe(field);

    await act(() => must(button("Cancel change request", must(review()))).click());
    const cleanCheck = must(button("Check plan sign-off", must(review())));
    expect(cleanCheck.disabled).toBe(false);
    expect(review()?.textContent).not.toContain("Finish or cancel your plan feedback before checking sign-off.");
    await act(() => { cleanCheck.click(); cleanCheck.click(); });
    await vi.waitFor(() => expect(review()?.textContent).toContain("Mini could not check the plan sign-off."));
    expect(signOffReads).toHaveBeenCalledTimes(1);
    fail = false;
    await act(() => must(button("Check plan sign-off", must(review()))).click());
    await vi.waitFor(() => expect(button("Request changes to text plan")?.disabled).toBe(false));
    expect(signOffReads).toHaveBeenCalledTimes(2);
    expect(sdk.mini.kv.set).toHaveBeenCalledTimes(localWrites);
    expect(review()?.textContent).toContain("Plan for feedback-a");
    await dismiss("backdrop", field);
    expect(review()).toBeNull();
    const decoy = await openFeedback("feedback-b");
    expect(review()?.textContent).toContain("Plan for feedback-b");
    expect(decoy.value).toBe("");
    expectNoWrites();
  });

  it("continues composing on a passive close and still closes a clean feedback review", async () => {
    await mount();
    const field = await openFeedback("feedback-a");
    await act(() => { field.dispatchEvent(new Event("compositionstart", { bubbles: true })); });
    await dismiss("backdrop", field);
    expect(review()?.querySelector('textarea[aria-label="Plan change feedback"]')).toBe(field);
    expect(review()?.textContent).not.toContain("Discard unsent plan feedback?");
    await act(() => { field.dispatchEvent(new Event("compositionend", { bubbles: true })); });
    await dismiss("backdrop", field);
    expect(review()).toBeNull();
    expectNoWrites();
  });

  describe.each([2, 3] as const)("published Agent plan version %s", version => {
    it.each(["Escape", "backdrop", "header close"] as const)("keeps unsent revised feedback after %s", async way => {
      planVersion = version;
      await mount();
      const field = await openRevisedFeedback("feedback-a", version);
      const text = "  Check the revised rollout.\nKeep the rollback note.  ";
      await act(() => { field.focus(); field.value = text; field.dispatchEvent(new Event("input", { bubbles: true })); });
      const reads = sdk.mini.portal.request.mock.calls.length;
      const localWrites = sdk.mini.kv.set.mock.calls.length;

      await dismiss(way, field);
      expect(review(), "the exact review dialog stayed open").not.toBeNull();
      expect(review()?.textContent).toContain("Discard unsent plan feedback?");
      expect(revisedField(version)).toBe(field);
      expect(field.value).toBe(text);
      await act(() => must(button("Keep editing", must(review()))).click());
      expect(review()?.textContent).not.toContain("Discard unsent plan feedback?");
      expect(document.activeElement).toBe(field);
      expect(field.value).toBe(text);
      expect(review()?.textContent).toContain(`Version ${version} for feedback-a`);
      expect(sdk.mini.portal.request).toHaveBeenCalledTimes(reads);
      expect(sdk.mini.kv.set).toHaveBeenCalledTimes(localWrites);
      expectNoWrites();

      await dismiss(way, field);
      await act(() => must(button("Discard draft", must(review()))).click());
      expect(review()).toBeNull();
      const decoy = await openRevisedFeedback("feedback-b", version);
      expect(review()?.textContent).toContain(`Version ${version} for feedback-b`);
      expect(decoy.value).toBe("");
      expectNoWrites();
    });

    it.each(["typed", "composing"] as const)("keeps %s feedback when completion readiness is requested", async mode => {
      planVersion = version;
      await mount();
      const field = await openRevisedFeedback("feedback-a", version);
      const check = must(button("Check completion readiness", must(review())));
      const realFixture = must(sdk.mini.portal.request.getMockImplementation());
      const readinessReads = vi.fn();
      let fail = true;
      sdk.mini.portal.request.mockImplementation(async (account, method, path, body) => {
        if (method === "GET" && path === "tasks/feedback-a") {
          readinessReads();
          if (fail) throw new MiniApiError("network_error", "Synthetic readiness unavailable", 503);
        }
        return realFixture(account, method, path, body);
      });
      const typed = "  Keep the rollout note.\nReview rollback.  ";
      await act(() => {
        if (mode === "composing") field.dispatchEvent(new Event("compositionstart", { bubbles: true }));
        field.value = mode === "composing" ? "下書き" : typed;
        field.dispatchEvent(new Event("input", { bubbles: true }));
        check.click();
      });
      await flush(2);
      const concreteField = review()?.querySelector(version === 2
        ? 'textarea[aria-label="Revised plan feedback"]' : 'textarea[aria-label="Version 3 plan feedback"]');
      expect.soft(readinessReads).not.toHaveBeenCalled();
      expect.soft(concreteField === field, "the exact feedback editor must remain mounted").toBe(true);
      expect.soft(sdk.mini.ui.toast).toHaveBeenCalledWith("Finish or cancel your plan feedback before checking completion readiness.");
      expectNoWrites();
      if (!field.isConnected) return;

      if (mode === "composing") await act(() => {
        field.value = typed;
        field.dispatchEvent(new Event("compositionend", { bubbles: true }));
      });
      expect(field.value).toBe(typed);
      fail = false;
      await act(() => { must(button("Cancel revised decision", must(review()))).click(); check.click(); });
      await vi.waitFor(() => expect(readinessReads).toHaveBeenCalledTimes(1));
      expect(review()?.textContent).toContain(`Version ${version} for feedback-a`);
      expect(review()?.textContent).not.toContain("Synthetic readiness unavailable");
      expectNoWrites();
    });

    it("continues composing revised feedback on passive close and explicit Cancel still discards it", async () => {
      planVersion = version;
      await mount();
      const field = await openRevisedFeedback("feedback-a", version);
      await act(() => { field.dispatchEvent(new Event("compositionstart", { bubbles: true })); });
      await dismiss("backdrop", field);
      expect(review()).not.toBeNull();
      expect(revisedField(version)).toBe(field);
      expect(review()?.textContent).not.toContain("Discard unsent plan feedback?");
      await act(() => { field.value = "Exact finished feedback"; field.dispatchEvent(new Event("compositionend", { bubbles: true })); });
      await act(() => must(button("Cancel revised decision", must(review()))).click());
      expect(review()?.textContent).not.toContain("Discard unsent plan feedback?");
      await act(() => must(button(requestRevised(version), must(review()))).click());
      const fresh = revisedField(version);
      expect(fresh.value).toBe("");
      await dismiss("backdrop", fresh);
      expect(review()).toBeNull();
      expectNoWrites();
    });
  });
});

const assignedPlanFixture = process.env.MINI_P110_TEAMBOARD_FIXTURE;
it.skipIf(!assignedPlanFixture)("reviews an Agent plan on a real Portal only in the named reviewer's exact view", async () => {
  const f = JSON.parse(assignedPlanFixture ?? "{}") as {
    base: string; org: string; reviewerToken: string; otherToken: string; allocatorToken: string; task: Task; workspace?: string; project?: string;
    plan: { id: string; output: string }; reviewerEmail?: string; otherEmail?: string; reviewerId?: string;
    latePublication?: { authorToken: string; path: string; body: unknown };
    mode: "stale" | "recover" | "changes" | "revised" | "revised-decision" | "revision-close" | "successor-close"; successorId?: string; versionThree?: string; restoredBase?: string; restoredSignedProof?: string; feedback?: string; versionTwo?: string; draftId?: string; secondFeedback?: string; finishTask?: boolean; workflowRevision: string; reviewedRevision: string;
  };
  const url = new URL(f.base);
  if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || !url.port) throw new Error("Not a disposable Portal");
  if (f.restoredBase) {
    const restored = new URL(f.restoredBase);
    if (restored.protocol !== "http:" || restored.hostname !== "127.0.0.1" || !restored.port || restored.origin === url.origin)
      throw new Error("Not a separate disposable Portal");
  }
  const route = `tasks/${f.task.id}`;
  const readPath = `${route}/assigned-agent/review-plan`;
  const signoffPath = `${readPath}/${f.plan.id}/sign-off`;
  const feedbackPath = `${readPath}/${f.plan.id}/request-changes`;
  const completionPath = `${route}/completion-receipt?taskRevision=${f.reviewedRevision}&workflowRevision=${f.workflowRevision}`;
  const context = (account: string) => ({ account, org: `${account}/${f.org}`, workspace: `${account}/${f.workspace ?? f.task.workspaceId}`,
    project: `${account}/${f.project ?? f.task.projectId}` });
  const request = async (token: string, method: string, path: string, body?: unknown, base = f.base) => {
    const res = await fetch(`${base}/${path}`, { method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    if (!res.ok) throw new MiniApiError(res.status === 404 ? "not_found" : "upstream_error", `Portal returned ${res.status}`, res.status);
    return res.json();
  };
  const binary = process.env.MINI_P110_HOST;
  const packageDigest = process.env.MINI_P110_TEAMBOARD_SHA256;
  if (binary && (!/^[a-f0-9]{64}$/.test(packageDigest ?? "") ||
    createHash("sha256").update(readFileSync(binary)).digest("hex") !== process.env.MINI_P110_HOST_SHA256)) {
    throw new Error("Expected a pinned private Mini binary and Team Board package.");
  }
  const reviewerFixture = binary ? await coverageHostFixture(binary) : undefined;
  const otherFixture = binary ? await coverageHostFixture(binary) : undefined;
  type Running = Awaited<ReturnType<NonNullable<typeof reviewerFixture>["open"]>>;
  const verify = async (host: Running) => expect(await host.shell("GET", "/apps/dev.mini.teamboard"))
    .toMatchObject({ id: "dev.mini.teamboard", firstParty: true, enabled: true, sha256: packageDigest });
  const connect = async (fixture: NonNullable<typeof reviewerFixture>, email: string) => {
    const host = await fixture.open();
    const { id: account } = await host.shell("POST", "/accounts", { portalUrl: url.origin, email, password: "correct horse" });
    const ctx = context(account);
    await host.shell("PUT", "/contexts/active", { account, org: f.org, workspace: ctx.workspace });
    const installed = await host.shell("POST", "/apps/install", { source: { kind: "catalog", from: "local", packageId: "dev.mini.teamboard" }, trustFirstParty: true });
    if (installed.status === "review") await host.shell("POST", "/apps/install/confirm", { reviewId: installed.review.id,
      grants: installed.review.capabilities.filter((c: { id: string; autoGranted: boolean }) => !c.autoGranted && ["portal.api", "storage.kv"].includes(c.id)).map((c: { id: string }) => c.id) });
    await verify(host);
    return { host, ctx };
  };
  let wrongReceipt = true;
  let wrongRevision = true, delayRevision = false, resolveRevision: (() => void) | undefined;
  const revisedPath = `${readPath}/${f.plan.id}/published-revision`;
  const revisedDecisionPath = `${revisedPath}/${f.draftId}/decision`;
  const versionThree = f.mode === "successor-close";
  const revisionView = f.mode === "revised" || f.mode === "revised-decision" || f.mode === "revision-close" || versionThree;
  const successorPath = `${revisedPath}/${f.draftId}/successor`;
  const successorDecisionPath = `${successorPath}/${f.successorId}/decision`;
  let wrongSuccessor = true, wrongSuccessorDecision = true;
  let restoredView = false, unavailableDecision = false;
  let wrongDecision = true;
  let badCompletion = false, delayCompletion = false;
  let resolveCompletion: (() => void) | undefined;
  try {
    const reviewer = reviewerFixture ? await connect(reviewerFixture, f.reviewerEmail ?? "alternate-review@acme.test") : undefined;
    const other = otherFixture ? await connect(otherFixture, f.otherEmail ?? "priya@acme.test") : undefined;
    const reviewerContext = reviewer?.ctx ?? context("reviewer"), otherContext = other?.ctx ?? context("other");
    if (f.reviewerId && reviewer) {
      const who = reviewer && await reviewer.host.teamboard("GET", `/portal/${reviewerContext.account}/me`);
      expect(who).toMatchObject({ user: { id: f.reviewerId } });
    }
    let realJournal: Awaited<ReturnType<Running["appKv"]>> | undefined;
    let savedKey = "";
    if ((f.mode === "changes" || f.mode === "revised-decision" || versionThree) && reviewer) {
      realJournal = await reviewer.host.appKv();
      const get = must(sdk.mini.kv.get.getMockImplementation(), "sdk.mini.kv.get.getMockImplementation()");
      const exchange = must(sdk.mini.kv.compareExchange.getMockImplementation(), "sdk.mini.kv.compareExchange.getMockImple");
      const heldKey = (key:string) => key.startsWith("teamboard.plan-change:") || key.startsWith("teamboard.revised-plan-decision:");
      sdk.mini.kv.get.mockImplementation((key:string) => heldKey(key)
        ? must(realJournal, "realJournal").get(key,reviewerContext.workspace) : get(key));
      sdk.mini.kv.compareExchange.mockImplementation((key:string,before:unknown,after:unknown) => {
        if (!heldKey(key)) return exchange(key,before,after);
        savedKey = key;
        return must(realJournal, "realJournal").compareExchange(key,before,after,reviewerContext.workspace);
      });
    }
    sdk.mini.portal.request.mockImplementation(async (account, method, path, body) => {
      const isReviewer = account === reviewerContext.account;
      const profile = isReviewer ? reviewer : other;
      if (isReviewer && versionThree && method === "GET") {
        if (path === successorDecisionPath && unavailableDecision) throw new Error("Portal connection interrupted");
        if (restoredView && f.restoredBase && (path === route || path === successorDecisionPath))
          return request(f.reviewerToken, "GET", path, undefined, f.restoredBase);
      }
      const result = profile ? await profile.host.teamboard(method, `/portal/${account}/${path}`, body)
        : await request(isReviewer ? f.reviewerToken : f.otherToken, method, path, body);
      if (isReviewer && path === route && method === "GET") {
        if (delayCompletion) await new Promise<void>(resolve => { resolveCompletion = resolve; });
        if (badCompletion) return {...result,assignedPlanCompletion:{status:"signed-off",reviewedRevision:f.reviewedRevision}};
      }
      if (revisionView && path === revisedPath && method === "GET") {
        if (delayRevision) await new Promise<void>(resolve => { resolveRevision = resolve; });
        if (wrongRevision) return {...result,originalResultId:"different-plan"};
      }
      if (versionThree && path === successorPath && wrongSuccessor) return {...result,parentId:"wrong-parent"};
      if (versionThree && path === successorDecisionPath) {
        if (method === "POST") {
          expect(body).toHaveProperty("acknowledgment","successor-text-plan-only");
          expect(realJournal ? await realJournal.get(savedKey,reviewerContext.workspace) : undefined)
            .toEqual({witness:expect.stringMatching(/^[a-f0-9]{64}$/)});
          throw new Error("Dropped committed version 3 decision");
        }
        if (wrongSuccessorDecision) return {...result,parentId:"wrong-parent"};
      }
      if (f.mode === "revised-decision" && path === revisedDecisionPath) {
        if (method === "POST") {
          const saved = realJournal ? await realJournal.get(savedKey,reviewerContext.workspace) :
            [...sdk.kv.entries()].find(([key]) => key.startsWith("teamboard.revised-plan-decision:"))?.[1];
          expect(saved).toEqual({witness:expect.stringMatching(/^[a-f0-9]{64}$/)});
          expect(JSON.stringify(saved)).not.toContain(f.secondFeedback);
          throw new Error("Dropped committed revised plan decision");
        }
        if (wrongDecision) return {...result,receipt:{...result.receipt,feedback:"Unexpected substitute note"}};
      }
      if (f.mode === "changes" && path === feedbackPath) {
        if (method === "POST") {
          const saved = realJournal ? await realJournal.get(savedKey,reviewerContext.workspace) :
            [...sdk.kv.entries()].find(([key]) => key.startsWith("teamboard.plan-change:"))?.[1];
          expect(saved).toEqual({witness:expect.stringMatching(/^[a-f0-9]{64}$/)});
          expect(JSON.stringify(saved)).not.toContain(f.feedback);
          throw new Error("Dropped committed change request");
        }
        if (wrongReceipt) return {...result,receipt:{...result.receipt,feedback:"Different valid feedback"}};
      }
      if (f.mode === "recover" && path === signoffPath) {
        if (method === "POST") throw new Error("Dropped committed plan sign-off");
        if (wrongReceipt) return { ...result, receipt: { ...result.receipt, resultId: "different-plan" } };
      }
      return result;
    });
    await mount(otherContext);
    await previewDone(f.task.id);
    await vi.waitFor(() => expect(document.body.textContent).toContain("You are not the current reviewer"));
    expect(button("Open Agent text plan")).toBeUndefined();
    expect(document.body.textContent).not.toContain(f.plan.output);
    expect(sdk.mini.portal.request.mock.calls.filter(([, ,path]) => path === readPath)).toHaveLength(0);
    await act(async () => render(null, host));

    await mount(reviewerContext);
    await previewDone(f.task.id);
    expect(document.body.textContent).not.toContain(f.plan.output);
    await vi.waitFor(() => expect(button("Open Agent text plan")?.disabled).toBe(false));
    await act(async () => { must(button("Open Agent text plan")).click(); });
    await vi.waitFor(() => expect(document.querySelector("[aria-label='Agent text plan']")?.textContent).toContain(f.plan.output));
    expect(sdk.mini.portal.request.mock.calls.filter(([, method, path]) => method === "GET" && path === readPath)).toHaveLength(1);
    expect(sdk.mini.portal.request.mock.calls.filter(([, method, path]) => method === "PATCH" && path === route)).toHaveLength(0);
    expect((await request(f.reviewerToken, "GET", route)).task.column).toBe("review");
    expect(JSON.stringify(await request(f.otherToken, "GET", route))).not.toContain(f.plan.output);

    if (f.restoredSignedProof) {
      expect(reviewer && other && realJournal).toBeDefined();
      wrongRevision = wrongSuccessor = wrongSuccessorDecision = false;
      const readiness = () => document.querySelector('[aria-label="Assigned plan completion"]')?.textContent;
      const decision = () => document.querySelector('[aria-label="Decision on version 3 plan"]')?.textContent;
      await vi.waitFor(() => expect(button("Open revised plan")?.disabled).toBe(false));
      await act(async () => must(button("Open revised plan")).click());
      await vi.waitFor(() => expect(document.querySelector('[aria-label="Published revised plan"]')?.textContent).toContain(must(f.versionTwo)));
      await vi.waitFor(() => expect(button("Open version 3")?.disabled).toBe(false));
      await act(async () => must(button("Open version 3")).click());
      await vi.waitFor(() => expect(document.querySelector('[aria-label="Published version 3 plan"]')?.textContent).toContain(must(f.versionThree)));
      await vi.waitFor(() => expect(decision()).toContain("Signed off on the version 3 text plan. The card did not move."));
      expect(document.body.textContent).toContain(must(f.secondFeedback));
      expect(button("Review version 3 sign-off")).toBeUndefined();
      expect(button("Check version 3 decision")).toBeUndefined();
      expect(sdk.mini.portal.request.mock.calls.filter(([,method,path]) => method === "GET" && path === successorDecisionPath)).toHaveLength(1);
      await act(async () => must(button("Check completion readiness")).click());
      await vi.waitFor(() => expect(readiness()).toContain("Closing the task is separate."));
      await vi.waitFor(() => expect(button("Mark as done")?.disabled).toBe(false));
      expect(host.querySelector(`[data-task="${f.task.id}"]`)?.closest("section.col")?.getAttribute("aria-label")).toMatch(/^Review,/);
      expect(sdk.mini.portal.request.mock.calls.filter(([,method]) => method !== "GET")).toEqual([]);
      expect(savedKey).toBe("");
      expect(await request(f.reviewerToken,"GET",`${route}/completion-receipt?taskRevision=${f.restoredSignedProof}&workflowRevision=${f.workflowRevision}`))
        .toMatchObject({column:"review",receipt:null});
      return;
    }

    if (revisionView) {
      const v2 = must(f.versionTwo);
      const originalNote = must(f.feedback);
      const reads = () => sdk.mini.portal.request.mock.calls.filter(([,m,p]) => m === "GET" && p === revisedPath);
      await vi.waitFor(() => expect(button("Open revised plan")?.disabled).toBe(false));
      expect(document.body.textContent).toContain(originalNote);
      expect(document.body.textContent).not.toContain(v2);
      expect(reads()).toHaveLength(0);
      await act(async () => must(button("Open revised plan")).click());
      await vi.waitFor(() => expect(document.body.textContent).toContain("Mini could not verify the published revision."));
      expect(document.body.textContent).not.toContain(v2);
      wrongRevision = false;
      delayRevision = true;
      await act(async () => must(button("Open revised plan")).click());
      await vi.waitFor(() => expect(resolveRevision).toBeDefined());
      await act(async () => { render(null,host); must(resolveRevision, "resolveRevision")(); });
      expect(document.body.textContent).not.toContain(v2);
      delayRevision = false;
      await mount(reviewerContext);
      await previewDone(f.task.id);
      await vi.waitFor(() => expect(button("Open Agent text plan")?.disabled).toBe(false));
      await act(async () => must(button("Open Agent text plan")).click());
      await vi.waitFor(() => expect(button("Open revised plan")?.disabled).toBe(false));
      expect(reads()).toHaveLength(2);
      await act(async () => must(button("Open revised plan")).click());
      await vi.waitFor(() => expect(document.querySelector('[aria-label="Published revised plan"]')?.textContent).toContain(v2));
      expect(document.body.textContent).toContain(originalNote);
      expect(document.body.textContent).toContain(f.plan.output);
      const initialDiff = () => document.querySelector('[aria-label="Plan comparison: versions 1 and 2"]');
      await act(async () => must(button("Compare versions 1 and 2")).click());
      await vi.waitFor(() => expect(initialDiff()?.querySelector('[aria-label="Added lines in version 2"]')?.textContent).toContain(v2));
      expect(initialDiff()?.querySelector('[aria-label="Removed lines in version 1"]')?.textContent).toContain(f.plan.output);
      expect(initialDiff()?.textContent).not.toContain(originalNote);
      if (f.latePublication) {
        const oldText = initialDiff()?.textContent;
        const third = must(f.versionThree);
        await expect(request(f.reviewerToken, "GET", successorPath)).rejects.toMatchObject({status:404});
        expect(button("Review version 3 sign-off")).toBeUndefined();
        const saved = await request(f.latePublication.authorToken, "POST", f.latePublication.path, f.latePublication.body);
        expect(saved).toMatchObject({version:3, receipt:{draftId:f.successorId}});
        expect(initialDiff()?.textContent).toBe(oldText);
        expect(initialDiff()?.textContent).not.toContain(third);
        expect(document.querySelector('[aria-label="Plan comparison: versions 2 and 3"]')).toBeNull();
        expect(button("Review version 3 sign-off")).toBeUndefined();
        expect(button("Review version 2 sign-off")).toBeUndefined();
        expect(button("Mark as done")).toBeUndefined();
        expect((await request(f.reviewerToken,"GET",completionPath)).receipt).toBeNull();
        const v2Choice = { planDigest:createHash("sha256").update(v2).digest("hex"),
          workflowRevision:f.workflowRevision,reviewedRevision:f.reviewedRevision,
          decision:"signed-off",acknowledgment:"revised-text-plan-only" };
        await expect(request(f.reviewerToken, "POST", revisedDecisionPath, v2Choice)).rejects.toMatchObject({status:409});
        expect((await request(f.reviewerToken,"GET",revisedDecisionPath)).receipt.decision).toBe("changes-requested");
        expect((await request(f.reviewerToken,"GET",route)).task.column).toBe("review");
      }
      await act(async () => must(button("Close plan comparison")).click());
      expect(button("Sign off on text plan")).toBeUndefined();
      expect(button("Mark as done")).toBeUndefined();
      expect(sdk.mini.portal.request.mock.calls.filter(([,method,path]) => (method === "POST" || method === "PATCH") && String(path).startsWith(route))).toEqual([]);
      expect((await request(f.reviewerToken,"GET",route)).task.column).toBe("review");
      expect((await request(f.reviewerToken,"GET",completionPath)).receipt).toBeNull();
      if (versionThree) {
        const third = must(f.versionThree);
        const v2Note = must(f.secondFeedback);
        const decisions = (method:string) => sdk.mini.portal.request.mock.calls.filter(([,m,p]) => m === method && p === successorDecisionPath);
        const moves = () => sdk.mini.portal.request.mock.calls.filter(([,m,p]) => m === "PATCH" && p === route);
        await vi.waitFor(() => expect(button("Open version 3")?.disabled).toBe(false));
        expect(document.body.textContent).toContain(v2Note);
        expect(document.body.textContent).not.toContain(third);
        await act(async () => must(button("Open version 3")).click());
        await vi.waitFor(() => expect(document.body.textContent).toContain("could not verify the published version 3"));
        expect(document.body.textContent).not.toContain(third);
        wrongSuccessor = false;
        await act(async () => must(button("Open version 3")).click());
        await vi.waitFor(() => expect(document.querySelector('[aria-label="Published version 3 plan"]')?.textContent).toContain(third));
        const comparison = () => document.querySelector('[aria-label="Plan comparison: versions 2 and 3"]');
        expect(comparison()).toBeNull();
        wrongSuccessor = true;
        const writesBefore = sdk.mini.portal.request.mock.calls.filter(([,method]) => method !== "GET").length;
        await act(async () => must(button("Compare versions 2 and 3")).click());
        await vi.waitFor(() => expect(comparison()?.textContent).toContain("No comparison was shown."));
        expect(comparison()?.textContent).not.toContain(third);
        expect(comparison()?.textContent).not.toContain(v2);
        await act(async () => must(button("Close plan comparison")).click());
        wrongSuccessor = false;
        await act(async () => must(button("Compare versions 2 and 3")).click());
        await vi.waitFor(() => expect(comparison()?.querySelector('[aria-label="Added lines in version 3"]')?.textContent).toContain(third));
        expect(comparison()?.querySelector('[aria-label="Removed lines in version 2"]')?.textContent).toContain(v2);
        expect(comparison()?.textContent).not.toContain(v2Note);
        expect(sdk.mini.portal.request.mock.calls.filter(([,method]) => method !== "GET")).toHaveLength(writesBefore);
        expect((await request(f.reviewerToken,"GET",completionPath)).receipt).toBeNull();
        await act(async () => { window.dispatchEvent(new Event("focus")); });
        expect(comparison()).toBeNull();
        await vi.waitFor(() => expect(button("Review version 3 sign-off")?.disabled).toBe(false));
        expect(button("Mark as done")).toBeUndefined();
        await act(async () => must(button("Review version 3 sign-off")).click());
        expect(decisions("POST")).toHaveLength(0);
        await act(async () => must(button("Confirm version 3 sign-off")).click());
        await vi.waitFor(() => expect(button("Check version 3 decision")?.disabled).toBe(false));
        expect(decisions("POST")).toHaveLength(1);
        expect(moves()).toHaveLength(0);
        await act(async () => render(null,host));
        if (reviewer && reviewerFixture) {
          const pid = reviewer.host.pid;
          reviewer.host = await reviewerFixture.restart();
          expect(reviewer.host.pid).not.toBe(pid);
          await verify(reviewer.host);
          realJournal = await reviewer.host.appKv();
          expect(await realJournal.get(savedKey,reviewerContext.workspace)).toBeDefined();
          if (other) expect(await (await other.host.appKv()).get(savedKey,otherContext.workspace)).toBeUndefined();
        }
        restoredView = !!f.restoredBase;
        await mount(reviewerContext);
        await previewDone(f.task.id);
        await vi.waitFor(() => expect(button("Open Agent text plan")?.disabled).toBe(false));
        await act(async () => must(button("Open Agent text plan")).click());
        await vi.waitFor(() => expect(button("Open revised plan")?.disabled).toBe(false));
        await act(async () => must(button("Open revised plan")).click());
        await vi.waitFor(() => expect(button("Open version 3")?.disabled).toBe(false));
        const previousReads = decisions("GET").length;
        await act(async () => must(button("Open version 3")).click());
        await vi.waitFor(() => expect(button("Check version 3 decision")?.disabled).toBe(false));
        expect(decisions("GET")).toHaveLength(previousReads);
        if (f.restoredBase) {
          const unmatched = "Portal did not return a matching decision for this version.";
          const decisionPane = () => document.querySelector('[aria-label="Decision on version 3 plan"]')?.textContent;
          unavailableDecision = true;
          await act(async () => must(button("Check version 3 decision")).click());
          await vi.waitFor(() => expect(decisionPane()).toContain("The revised plan decision needs checking."));
          expect(decisionPane()).not.toContain(unmatched);
          unavailableDecision = false;
          await act(async () => must(button("Check version 3 decision")).click());
          await vi.waitFor(() => expect(decisionPane()).toContain(unmatched));
          expect(decisions("GET")).toHaveLength(previousReads + 2);
          expect(decisions("POST")).toHaveLength(1);
          expect(moves()).toHaveLength(0);
          expect(button("Review version 3 sign-off")).toBeUndefined();
          expect(button("Mark as done")).toBeUndefined();
          if (realJournal) expect(await realJournal.get(savedKey,reviewerContext.workspace)).toBeDefined();
          restoredView = false;
        }
        await act(async () => must(button("Check version 3 decision")).click());
        await vi.waitFor(() => expect(button("Check version 3 decision")?.disabled).toBe(false));
        expect(document.body.textContent).not.toContain("Signed off on the version 3 text plan.");
        wrongSuccessorDecision = false;
        await act(async () => must(button("Check version 3 decision")).click());
        await vi.waitFor(() => expect(document.body.textContent).toContain("Signed off on the version 3 text plan."));
        expect(document.body.textContent).toContain(v2Note);
        expect(document.body.textContent).toContain(originalNote);
        expect(decisions("POST")).toHaveLength(1);
        expect(moves()).toHaveLength(0);
        if (realJournal) expect(await realJournal.get(savedKey,reviewerContext.workspace)).toBeUndefined();
        const current = await request(f.reviewerToken,"GET",route);
        expect(current.task.column).toBe("review");
        const proof = current.assignedPlanCompletion.reviewedRevision;
        expect(proof).not.toBe(f.reviewedRevision);
        if (f.restoredBase) await act(async () => must(button("Check completion readiness")).click());
        await vi.waitFor(() => expect(button("Mark as done")?.disabled).toBe(false));
        await act(async () => must(button("Mark as done")).click());
        await vi.waitFor(() => expect(host.querySelector(`[data-task="${f.task.id}"]`)?.closest("section.col")?.getAttribute("aria-label")).toMatch(/^Done,/));
        expect(moves()).toHaveLength(1);
        expect(moves()[0]?.[3]).toMatchObject({column:"done",reviewedRevision:proof});
        expect(await request(f.reviewerToken,"GET",`${route}/completion-receipt?taskRevision=${proof}&workflowRevision=${f.workflowRevision}`))
          .toMatchObject({column:"done",receipt:{recordedAt:expect.any(Number)}});
        return;
      }
      if (f.mode === "revision-close") {
        const state = () => document.querySelector('[aria-label="Assigned plan completion"]')?.textContent;
        const writes = () => sdk.mini.portal.request.mock.calls.filter(([, method, path]) => method === "PATCH" && path === route);
        expect(state()).toContain("Sign off on the revised Agent plan");
        expect(button("Mark as done")).toBeUndefined();
        await vi.waitFor(() => expect(button("Review revised plan sign-off")?.disabled).toBe(false));
        await act(async () => must(button("Review revised plan sign-off")).click());
        await act(async () => must(button("Confirm revised plan sign-off")).click());
        await vi.waitFor(() => expect(document.body.textContent).toContain("Signed off on the revised text plan."));
        expect(writes()).toHaveLength(0);
        expect((await request(f.reviewerToken,"GET",route)).task.column).toBe("review");
        badCompletion = true;
        await act(async () => must(button("Check completion readiness")).click());
        await vi.waitFor(() => expect(document.body.textContent).toContain("Portal did not confirm the assigned plan's completion status."));
        expect(button("Mark as done")).toBeUndefined();
        expect(writes()).toHaveLength(0);
        badCompletion = false;
        await act(async () => must(button("Close")).click());
        await previewDone(f.task.id);
        await vi.waitFor(() => expect(state()).toContain("The revised Agent plan is signed off."));
        delayCompletion = true;
        await act(async () => must(button("Check completion readiness")).click());
        await vi.waitFor(() => expect(resolveCompletion).toBeDefined());
        expect(button("Mark as done")?.disabled).toBe(true);
        const dialog = must(must(button("Mark as done")).closest('[role="dialog"]'), "must(button(\"Mark as done\")).closest('[r");
        const cancel = must([...dialog.querySelectorAll("button")].find(b => b.textContent === "Cancel"), "[...dialog.querySelectorAll(\"button\")].f");
        await act(async () => { cancel.click(); must(resolveCompletion, "resolveCompletion")(); });
        expect(state()).toBeUndefined();
        delayCompletion = false;
        await previewDone(f.task.id);
        await vi.waitFor(() => expect(button("Mark as done")?.disabled).toBe(false));
        expect(writes()).toHaveLength(0);
        const reviewed = await request(f.reviewerToken,"GET",route);
        const proof = reviewed.assignedPlanCompletion.reviewedRevision;
        expect(proof).not.toBe(f.reviewedRevision);
        await act(async () => must(button("Mark as done")).click());
        await vi.waitFor(() => expect(host.querySelector(`[data-task="${f.task.id}"]`)?.closest("section.col")?.getAttribute("aria-label")).toMatch(/^Done,/));
        expect(writes()).toHaveLength(1);
        expect(writes()[0]?.[3]).toMatchObject({column:"done",reviewedRevision:proof,workflowRevision:f.workflowRevision});
        const receipt = `${route}/completion-receipt?taskRevision=${proof}&workflowRevision=${f.workflowRevision}`;
        expect(await request(f.reviewerToken,"GET",receipt)).toMatchObject({column:"done",receipt:{recordedAt:expect.any(Number)}});
        expect(await request(f.otherToken,"GET",receipt)).toMatchObject({column:"done",receipt:null});
      }
      if (f.mode === "revised-decision") {
        const note = must(f.secondFeedback);
        const checks = (m:string) => sdk.mini.portal.request.mock.calls.filter(([,method,path]) => method === m && path === revisedDecisionPath);
        await vi.waitFor(() => expect(button("Request changes to revised plan")?.disabled).toBe(false));
        await act(async () => must(button("Review revised plan sign-off")).click());
        expect(checks("POST")).toHaveLength(0);
        await act(async () => must(button("Cancel revised decision")).click());
        await act(async () => must(button("Request changes to revised plan")).click());
        expect(button("Confirm revised plan changes")?.disabled).toBe(true);
        const input = must(document.querySelector<HTMLTextAreaElement>('[aria-label="Revised plan feedback"]'), "document.querySelector<HTMLTextAreaEleme");
        await act(async () => { input.value = note; input.dispatchEvent(new Event("input",{bubbles:true})); });
        expect(checks("POST")).toHaveLength(0);
        await act(async () => must(button("Confirm revised plan changes")).click());
        await vi.waitFor(() => expect(button("Check revised decision")?.disabled).toBe(false));
        expect(checks("POST")).toHaveLength(1);
        const priorChecks = checks("GET").length;
        await act(async () => render(null,host));
        if (reviewer && reviewerFixture) {
          const pid = reviewer.host.pid;
          reviewer.host = await reviewerFixture.restart();
          expect(reviewer.host.pid).not.toBe(pid);
          await verify(reviewer.host);
          realJournal = await reviewer.host.appKv();
          expect(await realJournal.get(savedKey,reviewerContext.workspace)).toEqual({witness:expect.stringMatching(/^[a-f0-9]{64}$/)});
          if (other) expect(await (await other.host.appKv()).get(savedKey,otherContext.workspace)).toBeUndefined();
        }
        await mount(reviewerContext);
        await previewDone(f.task.id);
        await vi.waitFor(() => expect(button("Open Agent text plan")?.disabled).toBe(false));
        await act(async () => must(button("Open Agent text plan")).click());
        await vi.waitFor(() => expect(button("Open revised plan")?.disabled).toBe(false));
        await act(async () => must(button("Open revised plan")).click());
        await vi.waitFor(() => expect(button("Check revised decision")?.disabled).toBe(false));
        expect(checks("GET")).toHaveLength(priorChecks);
        await act(async () => must(button("Check revised decision")).click());
        await vi.waitFor(() => expect(button("Check revised decision")?.disabled).toBe(false));
        expect(document.body.textContent).not.toContain("Unexpected substitute note");
        expect(document.body.textContent).not.toContain(note);
        wrongDecision = false;
        await act(async () => must(button("Check revised decision")).click());
        await vi.waitFor(() => expect(document.body.textContent).toContain(note));
        expect(document.body.textContent).toContain(originalNote);
        expect(checks("POST")).toHaveLength(1);
        expect(document.body.textContent).toContain("Changes to the revised Agent plan are still unresolved.");
        expect(button("Mark as done")).toBeUndefined();
        expect((await request(f.reviewerToken,"GET",route)).task.column).toBe("review");
        expect((await request(f.reviewerToken,"GET",completionPath)).receipt).toBeNull();
      }
      return;
    }
    await vi.waitFor(() => expect(button("Sign off on text plan")?.disabled).toBe(false));
    if (f.mode === "changes") {
      const note = must(f.feedback);
      const calls = (method:string,path:string) => sdk.mini.portal.request.mock.calls.filter(([,m,p]) => m === method && p === path);
      expect(calls("POST",feedbackPath)).toHaveLength(0);
      await act(async () => must(button("Request changes to text plan")).click());
      expect(button("Sign off on text plan")).toBeUndefined();
      expect(button("Confirm change request")?.disabled).toBe(true);
      const field = must(document.querySelector<HTMLTextAreaElement>('[aria-label="Plan change feedback"]'), "document.querySelector<HTMLTextAreaEleme");
      await act(async () => { field.value = note; field.dispatchEvent(new Event("input",{bubbles:true})); });
      expect(calls("POST",feedbackPath)).toHaveLength(0);
      await act(async () => must(button("Confirm change request")).click());
      await vi.waitFor(() => expect(button("Check plan change receipt")?.disabled).toBe(false));
      await vi.waitFor(() => expect(document.body.textContent).toContain("Waiting for the author to publish the revised Agent plan."));
      expect(button("Mark as done")).toBeUndefined();
      expect(calls("POST",feedbackPath)).toHaveLength(1);
      expect(calls("POST",signoffPath)).toHaveLength(0);
      await act(async () => render(null,host));
      if (reviewerFixture && reviewer) {
        const pid = reviewer.host.pid;
        reviewer.host = await reviewerFixture.restart();
        expect(reviewer.host.pid).not.toBe(pid);
        await verify(reviewer.host);
        realJournal = await reviewer.host.appKv();
        expect(await realJournal.get(savedKey,reviewerContext.workspace)).toEqual({witness:expect.stringMatching(/^[a-f0-9]{64}$/)});
        if (other) expect(await (await other.host.appKv()).get(savedKey,otherContext.workspace)).toBeUndefined();
      }
      const earlierChecks = calls("GET",feedbackPath).length;
      await mount(reviewerContext);
      await previewDone(f.task.id);
      await vi.waitFor(() => expect(button("Open Agent text plan")?.disabled).toBe(false));
      await act(async () => must(button("Open Agent text plan")).click());
      await vi.waitFor(() => expect(button("Check plan change receipt")?.disabled).toBe(false));
      expect(calls("GET",feedbackPath)).toHaveLength(earlierChecks);
      await act(async () => must(button("Check plan change receipt")).click());
      await vi.waitFor(() => expect(button("Check plan change receipt")?.disabled).toBe(false));
      expect(document.body.textContent).not.toContain("Different valid feedback");
      expect(document.body.textContent).not.toContain(note);
      wrongReceipt = false;
      await act(async () => must(button("Check plan change receipt")).click());
      await vi.waitFor(() => expect(document.body.textContent).toContain(note));
      expect(button("Sign off on text plan")).toBeUndefined();
      expect(calls("POST",feedbackPath)).toHaveLength(1);
      expect(calls("PATCH",route)).toHaveLength(0);
      expect((await request(f.reviewerToken,"GET",route)).task.column).toBe("review");
      expect((await request(f.reviewerToken,"GET",completionPath)).receipt).toBeNull();
      return;
    }
    if (f.mode === "stale") {
      await request(f.allocatorToken, "PATCH", route, { notes: "A newer task the plan does not describe" });
    }
    await act(async () => {
      const sign = must(button("Sign off on text plan"));
      sign.click();
      sign.click();
    });
    await vi.waitFor(() => expect(document.body.textContent).toContain("Portal did not confirm this plan sign-off."));
    expect(button("Sign off on text plan")).toBeUndefined();
    expect(sdk.mini.portal.request.mock.calls.filter(([, method, path]) => method === "POST" && path === signoffPath)).toHaveLength(1);
    if (f.mode === "stale") {
      await expect(request(f.reviewerToken, "GET", signoffPath)).rejects.toThrow("Portal returned 404");
      expect((await request(f.reviewerToken, "GET", route)).task.notes).toBe("A newer task the plan does not describe");
    } else {
      await act(async () => { must(button("Check plan sign-off")).click(); });
      await vi.waitFor(() => expect(must(button("Check plan sign-off")).disabled).toBe(false));
      expect(document.body.textContent).not.toContain("Signed off on the text plan.");
      wrongReceipt = false;
      await act(async () => render(null, host));
      if (reviewerFixture && reviewer) {
        const pid = reviewer.host.pid;
        reviewer.host = await reviewerFixture.restart();
        expect(reviewer.host.pid).not.toBe(pid);
        expect((await reviewer.host.shell("GET", "/contexts")).active).toMatchObject({
          account: reviewerContext.account, org: f.org, workspace: reviewerContext.workspace,
        });
        await verify(reviewer.host);
      }
      await mount(reviewerContext);
      await previewDone(f.task.id);
      await vi.waitFor(() => expect(button("Open Agent text plan")?.disabled).toBe(false));
      await act(async () => { must(button("Open Agent text plan")).click(); });
      await vi.waitFor(() => expect(document.body.textContent).toContain("Signed off on the text plan."));
      expect(button("Sign off on text plan")).toBeUndefined();
      expect(sdk.mini.portal.request.mock.calls.filter(([, method, path]) => method === "POST" && path === signoffPath)).toHaveLength(1);
    }
    expect((await request(f.reviewerToken, "GET", route)).task.column).toBe("review");
    expect((await request(f.reviewerToken, "GET", completionPath)).receipt).toBeNull();
    if (f.finishTask) {
      const writes = () => sdk.mini.portal.request.mock.calls.filter(([, method, path]) => method === "PATCH" && path === route);
      expect(writes()).toHaveLength(0);
      await vi.waitFor(() => expect(button("Mark as done")?.disabled).toBe(false));
      await act(async () => { must(button("Mark as done")).click(); });
      await vi.waitFor(() => expect(host.querySelector(`[data-task="${f.task.id}"]`)?.closest("section.col")?.getAttribute("aria-label")).toMatch(/^Done,/));
      expect(writes()).toHaveLength(1);
      expect(writes()[0]?.[3]).toMatchObject({ column: "done", reviewedRevision: f.reviewedRevision, workflowRevision: f.workflowRevision });
      expect(await request(f.reviewerToken, "GET", route)).toMatchObject({
        task: { id: f.task.id, column: "done", assignee: f.task.assignee, notes: f.task.notes },
      });
      expect(await request(f.reviewerToken, "GET", completionPath))
        .toMatchObject({ column: "done", receipt: { recordedAt: expect.any(Number) } });
      expect(await request(f.otherToken, "GET", completionPath)).toMatchObject({ column: "done", receipt: null });
      const own = sdk.mini.portal.request.mock.calls.filter(([, method, path]) => method === "POST" && path === signoffPath);
      expect(own).toHaveLength(1);
    }
  } finally {
    await act(async () => render(null, host));
    await Promise.all([reviewerFixture?.close(), otherFixture?.close()]);
  }
}, 25000);

it("opens only the newest chosen task while an older Agent assignment check is pending", async () => {
  tasks[1] = { ...must(tasks[1]), assignee: "user:u1", assigneeLabel: "Priya Raman" };
  const request = must(sdk.mini.portal.request.getMockImplementation());
  let finish!: () => void;
  const gate = new Promise<void>(resolve => { finish = resolve; });
  sdk.mini.portal.request.mockImplementation(async (account, method, path, body) => {
    if (method === "GET" && (path === "tasks/t1" || path === "tasks/t2")) {
      if (path === "tasks/t1") await gate;
      return { task: structuredClone(tasks.find(t => t.id === path.slice(6))), reviewedRevision: "a".repeat(64) };
    }
    return request(account, method, path, body);
  });
  try {
    await mount();
    const plan = (id: string) => must(host.querySelector(`[data-task="${id}"]`)?.parentElement?.querySelector<HTMLButtonElement>(".t-run"), id);
    await act(() => plan("t1").click());
    const reads = () => sdk.mini.portal.request.mock.calls.filter(([, method, path]) => method === "GET" && (path === "tasks/t1" || path === "tasks/t2")).map(([, , path]) => path);
    expect(reads()).toEqual(["tasks/t1"]);
    await act(() => { plan("t2").click(); plan("t2").click(); });
    await flush();
    expect(reads()).toEqual(["tasks/t1", "tasks/t2"]);
    expect(sdk.mini.ui.openView).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      view: "assigned-task-plan", params: { assignment: expect.objectContaining({ taskId: "t2" }) },
    }));
    await act(async () => { finish(); await gate; });
    await flush();
    expect(sdk.mini.ui.openView).toHaveBeenCalledTimes(1);
  } finally { finish(); }
});

it.each(["stale data", "stale error"] as const)("does not let an older Board refresh publish %s after a newer response", async (outcome) => {
  await mount();
  const portal = must(sdk.mini.portal.request.getMockImplementation());
  let release = () => {};
  const held = new Promise<void>(resolve => { release = resolve; });
  let boardReads = 0;
  sdk.mini.portal.request.mockImplementation(async (account, method, path, body) => {
    const response = await portal(account, method, path, body);
    if (method === "GET" && /\/board$/.test(path) && ++boardReads === 1) {
      await held;
      if (outcome === "stale error") throw new Error("The old request failed");
    }
    return response;
  });
  const refresh = must(host.querySelector<HTMLButtonElement>('button[aria-label="Refresh board"]'), "Refresh board");
  try {
    await act(() => refresh.click());
    await vi.waitFor(() => expect(boardReads).toBe(1));
    tasks.push(mk("newer", "Teammate's latest task", "todo", 10));
    await act(() => refresh.click());
    await vi.waitFor(() => expect(titles()).toContain("Teammate's latest task"));
    await act(async () => { release(); await held; });
    await flush();
    expect(titles()).toContain("Teammate's latest task");
    expect(host.textContent).not.toContain("The old request failed");
    expect(boardReads).toBe(2);
  } finally { release(); }
});

it("keeps unsaved task notes through Portal resync while a teammate's task changes stay current", async () => {
  tasks.push(mk("decoy", "Write release notes", "todo", 9));
  await mount();
  const card = (id: string) => must(host.querySelector<HTMLElement>(`[data-task="${id}"]`), id);
  const patchCalls = () => sdk.mini.portal.request.mock.calls.filter(([, method]) => method === "PATCH");
  await act(() => card("t2").click());
  const notes = await vi.waitFor(() => must(document.querySelector<HTMLTextAreaElement>("#ts-notes"), "task notes"));
  await act(() => {
    notes.value = "Notes from this draft";
    notes.dispatchEvent(new Event("input", { bubbles: true }));
  });

  const portal = must(sdk.mini.portal.request.getMockImplementation());
  const request = must(sdk.mini.request.getMockImplementation());
  const boardPath = "/api/v1/portal/acct/projects/prj_1/board";
  let release = () => {};
  const held = new Promise<void>(resolve => { release = resolve; });
  let boardReads = 0;
  sdk.mini.portal.request.mockImplementation(async (account, method, path, body) => {
    if (method === "PATCH" && path === "tasks/t2") {
      // Portal merges a nonconflicting field against the reviewed baseline, not the whole stale card.
      expect(body.base.notes).toBe("");
      expect(body).not.toHaveProperty("title");
    }
    return portal(account, method, path, body);
  });
  // With the task sheet open, Board reads use the scope-bound no-store transport.
  sdk.mini.request.mockImplementation(async (method, path, body, options) => {
    if (path !== boardPath) return request(method, path, body, options);
    expect([method, body, options]).toEqual(["GET", undefined, { cache: "no-store" }]);
    const snapshot = await portal("acct", "GET", "projects/prj_1/board");
    if (++boardReads === 1) await held;
    return snapshot;
  });
  const resync = () => act(() => {
    for (const cb of must(sdk.handlers.get("portal.resync"), "Portal resync handlers")) {
      cb({ type: "portal.resync", account: "acct", orgId: "org_1" });
    }
  });
  try {
    await resync();
    await vi.waitFor(() => expect(boardReads).toBe(1));
    const task = must(tasks.find(t => t.id === "t2"), "exact task");
    Object.assign(task, { title: "Teammate's revised release notes", updatedAt: 2, blocked: true, blockedBy: [{ id: "t1", title: "Fix login redirect" }] });
    await resync();
    await vi.waitFor(() => expect(card("t2").textContent).toContain("Teammate's revised release notes"));
    expect(boardReads).toBe(2);
    await act(async () => { release(); await held; });
    await flush();
    expect(card("t2").textContent).toContain("Teammate's revised release notes");
    expect(card("t2").querySelector(".blocked-pill")?.getAttribute("title")).toBe("Waiting on: Fix login redirect");
    expect(card("decoy").textContent).toContain("Write release notes");
    expect(notes.isConnected).toBe(true);
    expect(notes.value).toBe("Notes from this draft");
    expect(patchCalls()).toEqual([]);

    const dialog = must(notes.closest('[role="dialog"]'), "task dialog");
    await act(() => must(button("Save", dialog), "Save").click());
    await flush();
    expect(patchCalls()).toEqual([["acct", "PATCH", "tasks/t2", expect.objectContaining({ notes: "Notes from this draft", base: expect.objectContaining({ id: "t2", notes: "" }) })]]);
    expect(task).toMatchObject({ title: "Teammate's revised release notes", notes: "Notes from this draft", blocked: true });
    expect(must(tasks.find(t => t.id === "decoy"), "same-title control").notes).toBe("");
  } finally {
    release();
    sdk.mini.request.mockImplementation(request);
  }
});

it("preserves an unsaved task draft when following a blocker until discard is confirmed", async () => {
  tasks[2] = mk("t3", "Ship pricing page", "todo", 1, { blocked: true, blockedBy: [{ id: "t1", title: "Fix login redirect" }] });
  await mount();
  await act(() => must(host.querySelector<HTMLElement>('[data-task="t3"]'), "blocked card").click());
  const notes = await vi.waitFor(() => must(document.querySelector<HTMLTextAreaElement>("#ts-notes"), "task notes"));
  const sheet = must(notes.closest('[role="dialog"]'), "task sheet");
  const link = must(sheet.querySelector<HTMLButtonElement>("button.dep-open"), "blocker link");
  await act(() => {
    notes.value = "Draft for the blocked task";
    notes.dispatchEvent(new Event("input", { bubbles: true }));
    link.click();
  });
  expect(notes.isConnected).toBe(true);
  const staleDiscard = must(button("Discard", sheet), "discard for blocker navigation");
  await act(() => { must(button("Keep editing", sheet)).click(); staleDiscard.click(); });
  expect(notes.isConnected).toBe(true);
  expect(notes.value).toBe("Draft for the blocked task");
  await act(() => link.click());
  await act(() => must(button("Discard", sheet)).click());
  await vi.waitFor(() => {
    expect(document.querySelector<HTMLInputElement>('input[aria-label="Task title"]')?.value).toBe("Fix login redirect");
  });
  expect(sdk.mini.portal.request.mock.calls.filter(([, method]) => method === "PATCH")).toEqual([]);
});

it("keeps a task draft and leaves another task's mention unread until deliberate navigation", async () => {
  const initial = must(sdk.mini.portal.request.getMockImplementation());
  const mention = { id: "mention-local", kind: "task", taskId: "t2", body: "Please read the release task",
    actor: { id: "another-user", name: "Teammate" } };
  const mark = vi.fn();
  sdk.mini.portal.request.mockImplementation(async (account, method, path, body) => {
    if (path === "orgs/org_1/notifications") return { notifications: [{ ...mention, ...(mark.mock.calls.length ? { readAt: 20 } : {}) }] };
    if (path === "orgs/org_1/notifications/mention-local/read" && method === "POST") { mark(); return {}; }
    return initial(account, method, path, body);
  });
  await mount();
  const details = must([...host.querySelectorAll("details")].find(node => node.querySelector("summary")?.textContent === "Mentions inbox"));
  await act(() => { details.open = true; details.dispatchEvent(new Event("toggle")); });
  const openMention = () => must([...details.querySelectorAll("button")].find(b => b.textContent?.trim() === "Open task"));
  await vi.waitFor(() => expect(details.textContent).toContain("Unread"));
  await act(() => must(host.querySelector<HTMLElement>('[data-task="t1"]')).click());
  const notes = await vi.waitFor(() => must(host.querySelector<HTMLTextAreaElement>("#ts-notes")));
  const original = notes.value;
  await act(() => {
    notes.value = "Do not discard my local notes";
    notes.dispatchEvent(new Event("input", { bubbles: true }));
    openMention().click();
  });
  await flush();
  expect(notes.isConnected).toBe(true);
  expect(notes.value).toBe("Do not discard my local notes");
  expect(mark).not.toHaveBeenCalled();
  expect(details.textContent).toContain("Unread");
  expect(details.textContent).toContain("Finish or close the current task");
  await act(() => {
    notes.value = original;
    notes.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(() => openMention().click());
  await vi.waitFor(() => expect(host.querySelector<HTMLInputElement>('input[aria-label="Task title"]')?.value).toBe("Write release notes"));
  expect(mark).toHaveBeenCalledTimes(1);
});

it.each([true, false])("keeps mention readback honest when the read update acknowledgement is %s", async acknowledged => {
  const initial = must(sdk.mini.portal.request.getMockImplementation());
  const mention = { id: "mention-exact", kind: "task", taskId: "t2", commentId: "c2", body: "Please review these release notes",
    sender: "Teammate", workspaceId: null, projectId: null, title: "Write release notes", createdAt: 10, readAt: null };
  const adjacent = { ...mention, id: "mention-adjacent", taskId: "t1", commentId: "c1", body: "Follow up on login" };
  let readState: "initial" | "unavailable" | "confirmed" = "initial";
  const mark = vi.fn(), list = vi.fn();
  sdk.mini.portal.request.mockImplementation(async (account, method, path, body) => {
    if (path === "orgs/org_1/notifications" && method === "GET") {
      list();
      if (readState === "unavailable") throw new Error("Mentions check unavailable");
      return { notifications: [{ ...mention, readAt: readState === "confirmed" ? 20 : null }, adjacent] };
    }
    if (path === "orgs/org_1/notifications/mention-exact/read" && method === "POST") {
      mark(account, body);
      readState = "unavailable";
      return acknowledged ? { ok: true } : {};
    }
    return initial(account, method, path, body);
  });
  await mount();
  const details = must([...host.querySelectorAll("details")]
    .find(node => node.querySelector("summary")?.textContent === "Mentions inbox"));
  const row = (body: string) => must([...details.querySelectorAll("p")]
    .find(el => el.textContent?.includes(body)), body);
  const openMention = () => must(button("Open task", row(mention.body)), "exact open mention");
  await act(() => { details.open = true; details.dispatchEvent(new Event("toggle")); });
  await vi.waitFor(() => expect(row(mention.body).textContent).toContain("Unread"));
  const firstListCount = list.mock.calls.length;
  await act(() => openMention().click());
  await vi.waitFor(() => expect(details.textContent).toContain("Mentions check unavailable"));
  expect(host.querySelector<HTMLInputElement>('input[aria-label="Task title"]')?.value).toBe("Write release notes");
  expect(mark.mock.calls).toEqual([["acct", {}]]);
  expect(list).toHaveBeenCalledTimes(firstListCount + 1);

  await act(() => openMention().click());
  await flush();
  expect(mark).toHaveBeenCalledTimes(acknowledged ? 1 : 2);
  expect(list).toHaveBeenCalledTimes(firstListCount + (acknowledged ? 1 : 2));
  expect(row(mention.body).textContent).toContain(acknowledged ? "Read update sent; status not yet confirmed" : "Unread");
  expect(row(adjacent.body).textContent).toContain("Unread");

  readState = "confirmed";
  await act(() => must(button("Retry mentions", details)).click());
  await vi.waitFor(() => expect(details.textContent).not.toContain("Mentions check unavailable"));
  expect(row(mention.body).textContent).not.toMatch(/Unread|status not yet confirmed/);
  expect(row(adjacent.body).textContent).toContain("Unread");
  expect(list).toHaveBeenCalledTimes(firstListCount + (acknowledged ? 2 : 3));
  expect(mark).toHaveBeenCalledTimes(acknowledged ? 1 : 2);
});

it.each(["present", "removed"] as const)("uses the latest confirmed board when a mentioned teammate task is %s after lookup", async state => {
  const initial = must(sdk.mini.portal.request.getMockImplementation());
  const target = mk("newly-mentioned", "Write release notes", "todo", 8, { notes: "Exact teammate task" });
  const mention = { id: "mention-new", kind: "task", taskId: target.id, body: "Can you review my new task?",
    actor: { id: "another-user", name: "Teammate" } };
  let release = () => {};
  const held = new Promise<void>(resolve => { release = resolve; });
  const lookup = vi.fn(), mark = vi.fn();
  sdk.mini.portal.request.mockImplementation(async (account, method, path, body) => {
    if (method === "GET" && path === "tasks/newly-mentioned") {
      lookup();
      await held;
      return { task: { ...target, orgId: "org_1" } };
    }
    if (method === "GET" && path === "orgs/org_1/notifications") {
      return { notifications: [{ ...mention, ...(mark.mock.calls.length ? { readAt: 20 } : {}) }] };
    }
    if (method === "POST" && path === "orgs/org_1/notifications/mention-new/read") { mark(); return {}; }
    return initial(account, method, path, body);
  });
  const request = must(sdk.mini.request.getMockImplementation());
  sdk.mini.request.mockImplementation(async (method, path, body, options) => {
    if (path !== "/api/v1/portal/acct/projects/prj_1/board") return request(method, path, body, options);
    expect([method, body, options]).toEqual(["GET", undefined, { cache: "no-store" }]);
    return initial("acct", "GET", "projects/prj_1/board");
  });
  await mount();
  const card = () => host.querySelector('[data-task="newly-mentioned"]');
  const details = must([...host.querySelectorAll("details")].find(node => node.querySelector("summary")?.textContent === "Mentions inbox"));
  const refresh = must(host.querySelector<HTMLButtonElement>('button[aria-label="Refresh board"]'));
  const taskNotes = () => host.querySelector<HTMLTextAreaElement>("#ts-notes")?.value;
  try {
    expect(card()).toBeNull();
    await act(() => must(host.querySelector<HTMLElement>('[data-task="t1"]')).click());
    await vi.waitFor(() => expect(taskNotes()).toBe("Bounces to sign-in"));
    await act(() => { details.open = true; details.dispatchEvent(new Event("toggle")); });
    await vi.waitFor(() => expect(details.textContent).toContain("Unread"));
    await act(() => must(button("Open task", details)).click());
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(mark).not.toHaveBeenCalled();

    const reads = boardCalls;
    tasks.push(target);
    await act(() => refresh.click());
    await vi.waitFor(() => expect(card()).not.toBeNull());
    if (state === "removed") {
      tasks = tasks.filter(task => task !== target);
      await act(() => refresh.click());
      await vi.waitFor(() => expect(card()).toBeNull());
    }
    await act(async () => { release(); await held; });
    await flush();

    if (state === "present") {
      expect(taskNotes()).toBe("Exact teammate task");
      expect(mark).toHaveBeenCalledTimes(1);
      expect(details.textContent).not.toContain("Unread");
    } else {
      expect(taskNotes()).toBe("Bounces to sign-in");
      expect(mark).not.toHaveBeenCalled();
      expect(details.textContent).toContain("Unread");
      expect(details.textContent).toContain("Refresh this board");
    }
    expect(sdk.mini.ui.openView).not.toHaveBeenCalled();
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(boardCalls).toBe(reads + (state === "present" ? 1 : 2));
  } finally { release(); sdk.mini.request.mockImplementation(request); }
});

it("keeps an off-board mention unread after requesting the exact board route", async () => {
  const initial = must(sdk.mini.portal.request.getMockImplementation());
  const remote = { ...mk("other-card", "Release checklist", "todo", 1, { workspaceId: "ws_2", projectId: "prj_2" }), orgId: "org_1" };
  const mention = { id: "mention-other", kind: "task", taskId: remote.id,
    body: "Please review this other project task", actor: { id: "another-user", name: "Teammate" } };
  let available = false, read = false;
  sdk.mini.portal.request.mockImplementation(async (account, method, path, body) => {
    if (path === "tasks/other-card" && method === "GET") {
      if (!available) throw new Error("Task lookup unavailable");
      return { task: remote };
    }
    if (path === "orgs/org_1/notifications") return { notifications: [{ ...mention, ...(read ? { readAt: 20 } : {}) }] };
    if (path === "orgs/org_1/notifications/mention-other/read" && method === "POST") { read = true; return {}; }
    return initial(account, method, path, body);
  });
  await mount();
  const details = must([...host.querySelectorAll("details")].find(node => node.querySelector("summary")?.textContent === "Mentions inbox"));
  await act(() => { details.open = true; details.dispatchEvent(new Event("toggle")); });
  const openMention = () => must([...details.querySelectorAll("button")].find(button => button.textContent?.trim() === "Open task"));
  await vi.waitFor(() => expect(details.textContent).toContain("Unread"));
  await act(() => openMention().click());
  await flush();
  expect(read).toBe(false);
  expect(sdk.mini.ui.openView).not.toHaveBeenCalled();
  expect(details.textContent).toContain("Unread");
  expect(details.textContent).toContain("Task lookup unavailable");

  available = true;
  await act(() => { openMention().click(); openMention().click(); });
  await vi.waitFor(() => expect(sdk.mini.ui.openView).toHaveBeenCalled());
  expect(sdk.mini.ui.openView).toHaveBeenCalledExactlyOnceWith({ view: "main", params: { task: "other-card" },
    context: { account: "acct", org: "org_1", workspace: "acct/ws_2", project: "prj_2" } });
  expect(read).toBe(false);
  expect(details.textContent).toContain("Unread");
  await vi.waitFor(() => expect(details.textContent).toContain("This stays unread until you open the mention from that board."));
  expect(sdk.mini.portal.request.mock.calls.filter(([, method, path]) => method === "POST" && path.endsWith("/mention-other/read"))).toHaveLength(0);
});

it("keeps an open milestone draft through a failed board refresh", async () => {
  const initial = must(sdk.mini.portal.request.getMockImplementation());
  const milestone = { id: "release-1", title: "Shared release", description: "Last confirmed description", dueDate: null, status: "open" };
  let failMilestones = false;
  const reads = vi.fn();
  sdk.mini.portal.request.mockImplementation(async (account, method, path, body) => {
    if (method === "GET" && path.endsWith("/milestones")) {
      reads(failMilestones);
      if (failMilestones) throw new Error("Temporary milestone connection error");
      return { milestones: [milestone] };
    }
    return initial(account, method, path, body);
  });
  await mount();
  const manage = must(host.querySelector<HTMLButtonElement>('button[aria-label="Manage milestones"]'));
  await act(() => manage.click());
  await vi.waitFor(() => expect(host.querySelector(".ms-row")).not.toBeNull());
  await act(() => must(host.querySelector<HTMLButtonElement>(".ms-row")).click());
  const description = must(host.querySelector<HTMLTextAreaElement>("#ms-desc"), "milestone description");
  await act(() => {
    description.value = "My unsent description";
    description.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const resync = () => act(() => {
    for (const cb of must(sdk.handlers.get("portal.resync"), "Portal resync handlers")) cb({ type: "portal.resync", account: "acct", orgId: "org_1" });
  });
  failMilestones = true;
  await resync();
  await vi.waitFor(() => expect(reads).toHaveBeenLastCalledWith(true));
  await flush();
  expect(host.querySelector("#ms-desc")).toBe(description);
  expect(description.value).toBe("My unsent description");

  failMilestones = false;
  await resync();
  await vi.waitFor(() => expect(reads).toHaveBeenLastCalledWith(false));
  await flush();
  expect(host.querySelector("#ms-desc")).toBe(description);
  expect(description.value).toBe("My unsent description");
  expect(sdk.mini.portal.request.mock.calls.filter(([, method]) => method === "POST" || method === "PATCH")).toEqual([]);
});

it.each([true, false])("marks a shared Board as last confirmed after a failed teammate refresh (last board had a card: %s)", async hasCard => {
  const original = must(sdk.mini.portal.request.getMockImplementation());
  tasks = hasCard ? [mk("existing", "Already confirmed", "todo", 0)] : [];
  await mount();
  const status = () => must(host.querySelector(".tb-sync"), "Board sync status").textContent;
  const liveStatus = status();
  expect(liveStatus).toMatch(/^Live/);
  const oldTitles = titles();
  const mightFail = "Live board read temporarily unavailable";
  const lateFailure = "Superseded live read failed later";
  let reads = 0;
  let rejectOlder: ((e: Error) => void) | undefined;
  sdk.mini.portal.request.mockImplementation(async (account, method, path, body) => {
    if (method === "GET" && path.endsWith("/board")) {
      if (++reads === 1) throw Error(mightFail);
      if (reads === 2) return new Promise((_, reject) => { rejectOlder = reject; });
    }
    return original(account, method, path, body);
  });
  const peerEvent = () => act(() => {
    for (const cb of must(sdk.handlers.get("portal.invalidate"))) {
      cb({ type:"portal.invalidate", account:"acct", orgId:"org_1", scopes:["tasks"], workspaceIds:["ws_1"], projectIds:["prj_1"] });
    }
  });
  try {
    tasks.push(mk("peer", "New teammate work", "todo", 1));
    await peerEvent();
    await vi.waitFor(() => expect(reads).toBe(1));
    await flush();
    expect(host.textContent).toContain(`Showing the last confirmed board. ${mightFail}`);
    expect(status()).toBe(liveStatus?.replace(/^Live/, "Last confirmed"));
    expect(titles()).toEqual(oldTitles);
    if (!hasCard) expect(host.querySelector(".tb-empty")?.textContent).toContain("Current task list unavailable");

    await peerEvent();
    await vi.waitFor(() => expect(reads).toBe(2));
    expect(host.textContent).toContain(mightFail);
    await peerEvent();
    await vi.waitFor(() => expect(titles()).toContain("New teammate work"));
    expect(reads).toBe(3);
    expect(host.textContent).not.toContain(mightFail);
    expect(status()).toMatch(/^Live/);
    const currentTitles = titles();

    await act(() => { must(rejectOlder, "held automatic read")(Error(lateFailure)); });
    rejectOlder = undefined;
    await flush();
    expect(host.textContent).not.toContain(lateFailure);
    expect(status()).toMatch(/^Live/);
    expect(titles()).toEqual(currentTitles);
    expect(reads).toBe(3);
    expect(sdk.mini.portal.request.mock.calls.filter(([, method]) => method !== "GET")).toEqual([]);
  } finally { rejectOlder?.(Error(lateFailure)); }
});

it("keeps last confirmed Team Board cards visible and reports a failed deliberate refresh", async () => {
  await mount();
  const original = must(sdk.mini.portal.request.getMockImplementation());
  let unavailable = true;
  sdk.mini.portal.request.mockImplementation(async (account, method, path, body) => {
    if (method === "GET" && path.endsWith("/board") && unavailable) throw Error("Board temporarily unavailable");
    return original(account, method, path, body);
  });
  const refresh = () => must(host.querySelector<HTMLButtonElement>('[aria-label="Refresh board"]'));
  await act(() => refresh().click());
  await vi.waitFor(() => expect(host.textContent).toContain("Board temporarily unavailable"));
  expect(host.textContent).toContain("Showing the last confirmed board.");
  expect(host.querySelector('[data-task="t1"]')).not.toBeNull();
  unavailable = false;
  await act(() => refresh().click());
  await vi.waitFor(() => expect(host.textContent).not.toContain("Board temporarily unavailable"));
  expect(host.querySelector('[data-task="t1"]')).not.toBeNull();
  expect(sdk.mini.portal.request.mock.calls.filter(([, method]) => method === "POST")).toEqual([]);
});

it("does not call the last empty Team Board current after a failed refresh", async () => {
  tasks = [];
  await mount();
  const refresh = () => must(host.querySelector<HTMLButtonElement>('[aria-label="Refresh board"]'));
  const empty = () => must(host.querySelector(".tb-empty"));
  expect(empty().textContent).toContain("No tasks yet");
  expect(empty().textContent).toContain("Add the first task for your team");

  const original = must(sdk.mini.portal.request.getMockImplementation());
  let available = false;
  const reads = vi.fn();
  sdk.mini.portal.request.mockImplementation(async (account, method, path, body) => {
    if (method === "GET" && path.endsWith("/board")) {
      reads();
      if (!available) throw new Error("Board temporarily unavailable");
    }
    return original(account, method, path, body);
  });
  // A teammate adds work while our last confirmed board still has no tasks.
  tasks = [mk("teammate-add", "Review the rollout", "todo", 0, { createdBy: { id: "u2", name: "Teammate" } })];
  await act(() => refresh().click());
  await vi.waitFor(() => expect(host.textContent).toContain("Board temporarily unavailable"));
  expect(empty().textContent).not.toContain("No tasks yet");
  expect(empty().textContent).not.toContain("Add the first task for your team");
  expect(empty().textContent).toContain("Current task list unavailable");
  expect(empty().textContent).toContain("The last confirmed board was empty");
  expect(empty().querySelector("button")).toBeNull();
  expect(host.querySelector(".tb-head-row")?.textContent ?? host.querySelector(".tb-head")?.textContent).toContain("New task");
  expect(titles()).toEqual([]);
  expect(reads).toHaveBeenCalledTimes(1);

  available = true;
  await act(() => refresh().click());
  await vi.waitFor(() => expect(titles()).toEqual(["Review the rollout"]));
  expect(host.querySelector(".tb-empty")).toBeNull();
  expect(host.textContent).not.toContain("Board temporarily unavailable");
  expect(reads).toHaveBeenCalledTimes(2);

  tasks = [];
  await act(() => refresh().click());
  await vi.waitFor(() => expect(empty().textContent).toContain("No tasks yet"));
  expect(empty().textContent).toContain("Add the first task for your team");
  expect(reads).toHaveBeenCalledTimes(3);
  expect(sdk.mini.portal.request.mock.calls.filter(([, method]) => method !== "GET")).toEqual([]);
});

it("shows confirmed shared milestone dates in Timeline before the first task is added", async () => {
  tasks = [];
  const first: Milestone = { id: "first-release", title: "Release gate", description: "Review first partner handoff", dueDate: offset(3), status: "open" };
  const second: Milestone = { ...first, id: "second-release", description: "Review second partner handoff", dueDate: offset(6) };
  let milestones = [first, second];
  const original = must(sdk.mini.portal.request.getMockImplementation());
  sdk.mini.portal.request.mockImplementation(async (account, method, path, body) => {
    if (method === "GET" && path.endsWith("/milestones")) return { milestones };
    const response = await original(account, method, path, body);
    return path.endsWith("/board") ? { ...response, can: { write: false, delete: false, columns: false } } : response;
  });
  await mount();
  expect(host.querySelector(".tb-empty")?.textContent).toContain("No tasks yet");

  await key("v"); // Table still shows no tasks.
  expect(host.querySelector(".tb-empty")?.textContent).toContain("No tasks yet");
  await key("v"); // Timeline has confirmed milestone dates even though there are no cards.
  expect(host.querySelector(".tb-empty")).toBeNull();
  expect(host.querySelectorAll("button.tl-marker")).toHaveLength(2);
  expect(titles()).toEqual([]);
  const secondMarker = [...host.querySelectorAll<HTMLButtonElement>("button.tl-marker")]
    .find(marker => marker.getAttribute("aria-label") === `Milestone ${second.title}, target ${shortDay(must(second.dueDate))}`);
  await act(() => must(secondMarker).click());
  const description = must(host.querySelector<HTMLTextAreaElement>("#ms-desc"));
  expect(description.value).toBe(second.description);
  expect(description.readOnly).toBe(true);
  expect(host.querySelector<HTMLInputElement>('input[aria-label="Target date"]')?.value).toBe(second.dueDate);

  await act(() => must(description.closest('[role="dialog"]')?.querySelector<HTMLButtonElement>('button[aria-label="Close"]')).click());
  milestones = [{ ...first, dueDate: null }, { ...second, dueDate: null }];
  await act(() => must(host.querySelector<HTMLButtonElement>('button[aria-label="Refresh board"]')).click());
  await vi.waitFor(() => expect(host.querySelector(".tb-empty")?.textContent).toContain("No tasks yet"));
  expect(host.querySelectorAll("button.tl-marker")).toHaveLength(0);
  expect(sdk.mini.portal.request.mock.calls.filter(([, method]) => method !== "GET")).toEqual([]);
});

it("distinguishes a linked milestone with no available name from an unlinked Table task", async () => {
  sdk.kv.set("teamboard.view.prj_1", { view: "table", sort: null });
  const previous: Milestone = { id: "previous-link", title: "First release", status: "open", dueDate: null };
  const exact: Milestone = { id: "new-exact-link", title: "Teammate release", status: "open", dueDate: null };
  tasks = [
    mk("t1", "New release notes", "todo", 0, { milestoneId: previous.id }),
    mk("t2", "No milestone", "todo", 1),
    mk("t3", "First release notes", "todo", 2, { milestoneId: previous.id }),
  ];
  let unavailable = false;
  let milestones = [previous];
  const reads = vi.fn();
  const original = must(sdk.mini.portal.request.getMockImplementation());
  sdk.mini.portal.request.mockImplementation(async (account, method, path, body) => {
    if (method === "GET" && path === "projects/prj_1/milestones") {
      reads();
      if (unavailable) throw new Error("Milestone list temporarily unavailable");
      return { milestones };
    }
    return original(account, method, path, body);
  });
  await mount();
  const cell = (id: string) => must(host.querySelector(`table [data-task="${id}"]`)
    ?.closest("tr")?.querySelector(".tv-c-ms"), `milestone cell ${id}`);
  await vi.waitFor(() => expect(cell("t1").textContent).toBe(previous.title));
  expect(cell("t2").textContent).toBe("—");
  expect(cell("t3").textContent).toBe(previous.title);
  const initialBoards = boardCalls, initialMilestones = reads.mock.calls.length;
  const refresh = () => act(() => must(host.querySelector<HTMLButtonElement>('button[aria-label="Refresh board"]')).click());

  tasks = tasks.map(t => t.id === "t1" ? { ...t, milestoneId: exact.id, updatedAt: 2 } : t);
  unavailable = true;
  await refresh();
  await vi.waitFor(() => expect(cell("t1").textContent).not.toBe(previous.title));
  expect(cell("t1").textContent).toBe("Linked milestone name unavailable");
  expect(cell("t1").outerHTML).not.toContain(exact.id);
  expect(cell("t2").textContent).toBe("—");
  expect(cell("t3").textContent).toBe(previous.title);
  expect(boardCalls).toBe(initialBoards + 1);
  expect(reads).toHaveBeenCalledTimes(initialMilestones + 1);

  milestones = [previous, exact];
  unavailable = false;
  await refresh();
  await vi.waitFor(() => expect(cell("t1").textContent).toBe(exact.title));
  expect(cell("t2").textContent).toBe("—");
  expect(cell("t3").textContent).toBe(previous.title);
  expect(boardCalls).toBe(initialBoards + 2);
  expect(reads).toHaveBeenCalledTimes(initialMilestones + 2);
  expect(sdk.mini.portal.request.mock.calls.filter(([, method]) => method !== "GET")).toEqual([]);
});

it("distinguishes an unavailable milestone list from an empty list and retries only milestones", async () => {
  const original = must(sdk.mini.portal.request.getMockImplementation());
  let unavailable = true;
  let items: object[] = [];
  const reads = vi.fn();
  sdk.mini.portal.request.mockImplementation(async (account, method, path, body) => {
    if (method === "GET" && path.endsWith("/milestones")) {
      reads();
      if (unavailable) throw Error("Milestone list temporarily unavailable");
      return { milestones: items };
    }
    return original(account, method, path, body);
  });
  await mount();
  const boardReads = () => sdk.mini.portal.request.mock.calls.filter(([, method, path]) => method === "GET" && path.endsWith("/board")).length;
  await act(() => must(host.querySelector<HTMLButtonElement>('button[aria-label="Manage milestones"]')).click());
  expect(host.textContent).toContain("Milestone list temporarily unavailable");
  expect(host.textContent).not.toContain("No milestones yet.");
  const previous = boardReads();
  unavailable = false;
  const retry = must([...host.querySelectorAll("button")].find(button => button.textContent === "Retry milestones"));
  await act(() => { retry.click(); retry.click(); });
  await vi.waitFor(() => expect(host.textContent).toContain("No milestones yet."));
  expect(host.textContent).not.toContain("Milestone list temporarily unavailable");
  expect(boardReads()).toBe(previous);
  expect(reads).toHaveBeenCalledTimes(2);
  const refresh = () => act(() => {
    for (const cb of must(sdk.handlers.get("portal.resync"), "Portal resync handlers")) cb({ type: "portal.resync", account: "acct", orgId: "org_1" });
  });
  items = [{ id: "release-shared", title: "Shared release", dueDate: null, status: "open" }];
  await refresh();
  await vi.waitFor(() => expect(host.querySelector(".ms-list")?.textContent).toContain("Shared release"));
  unavailable = true;
  await refresh();
  await vi.waitFor(() => expect(host.textContent).toContain("Showing the last confirmed milestones."));
  expect(host.querySelector(".ms-list")?.textContent).toContain("Shared release");
  expect(sdk.mini.portal.request.mock.calls.filter(([, method]) => method !== "GET")).toEqual([]);
});

it.each(["initial milestone read", "cached milestone refresh"] as const)(
  "explains unavailable teammate milestone dates directly in Timeline after a failed %s", async scenario => {
    tasks = [mk("undated", "Draft the release checklist", "todo", 0)];
    const earlier: Milestone = { id: "earlier", title: "Earlier handoff", dueDate: offset(2), status: "open" };
    const latest: Milestone = { id: "latest", title: "New teammate handoff", dueDate: offset(4), status: "open" };
    const cold = scenario === "initial milestone read";
    let unavailable = cold;
    let milestones = [earlier];
    const reads = vi.fn();
    const layout = vi.spyOn(window, "matchMedia").mockReturnValue({ matches: true } as MediaQueryList);
    const original = must(sdk.mini.portal.request.getMockImplementation());
    sdk.mini.portal.request.mockImplementation(async (account, method, path, body) => {
      if (method === "GET" && path.endsWith("/milestones")) {
        reads(account, path);
        if (unavailable) throw new Error("Shared milestone dates could not be loaded");
        return { milestones };
      }
      return original(account, method, path, body);
    });
    try {
      await mount();
      await key("v");
      await key("v");
      await vi.waitFor(() => expect(host.querySelector(".tl-agenda")).not.toBeNull());
      const agenda = () => host.querySelector(".tl-agenda")?.textContent;
      const resync = () => act(() => {
        for (const cb of must(sdk.handlers.get("portal.resync"))) cb({ type: "portal.resync", account: "acct", orgId: "org_1" });
      });
      if (!cold) {
        expect(agenda()).toContain(earlier.title);
        unavailable = true;
        await resync();
        await vi.waitFor(() => expect(reads).toHaveBeenCalledTimes(2));
      }
      await vi.waitFor(() => expect(host.textContent).toContain("Shared milestone dates could not be loaded"), { timeout: 1200 });
      expect(host.textContent).toContain("Draft the release checklist");
      expect(agenda()).not.toContain("Nothing is scheduled yet.");
      if (!cold) {
        expect(agenda()).toContain(earlier.title);
        expect(host.textContent).toContain("Showing the last confirmed milestones.");
      }
      const retry = must(button("Retry milestones"));
      const previousBoards = boardCalls;
      const expectedReads = reads.mock.calls.length + 1;
      milestones = [latest];
      unavailable = false;
      await act(() => { retry.click(); retry.click(); });
      await vi.waitFor(() => expect(agenda()).toContain(latest.title));
      expect(agenda()).not.toContain(earlier.title);
      expect(host.textContent).not.toContain("Shared milestone dates could not be loaded");
      expect(host.textContent).toContain("Draft the release checklist");
      expect(reads).toHaveBeenCalledTimes(expectedReads);
      expect(boardCalls).toBe(previousBoards);
      expect(reads.mock.calls.every(([account, path]) => account === "acct" && path === "projects/prj_1/milestones")).toBe(true);
      expect(sdk.mini.portal.request.mock.calls.filter(([, method]) => method !== "GET")).toEqual([]);
    } finally { layout.mockRestore(); }
  },
);

it.each(["different same-title milestone", "missing milestone", "exact milestone"] as const)(
  "keeps a shared Quick Add draft unless its selected milestone is confirmed: %s", async receipt => {
    const target: Milestone = { id: "team-target", title: "Review release", status: "open", dueDate: null };
    const other: Milestone = { ...target, id: "same-title-other" };
    const title = "Review the launch handoff";
    const original = must(sdk.mini.portal.request.getMockImplementation());
    sdk.mini.portal.request.mockImplementation(async (account, method, path, body) => {
      if (method === "GET" && path === "projects/prj_1/milestones") return { milestones: [target, other] };
      if (method === "POST" && path === "projects/prj_1/tasks") {
        const made = mk("new-launch", title, "todo", 9, receipt === "exact milestone"
          ? { milestoneId: target.id } : receipt === "different same-title milestone" ? { milestoneId: other.id } : {});
        if (receipt === "exact milestone") tasks.push(made);
        return { task: { ...made } };
      }
      return original(account, method, path, body);
    });
    await mount();
    const filter = must(host.querySelector<HTMLSelectElement>('[aria-label="Filter by milestone"]'));
    const choose = (value: string) => act(() => { filter.value = value; filter.dispatchEvent(new Event("change", { bubbles: true })); });
    await choose(target.id);
    await act(() => must(button("New task", host)).click());
    const input = must(host.querySelector<HTMLInputElement>('input[aria-label="New task in To do"]'));
    const draft = `  ${title}  `;
    await type(input, draft);
    const add = must(button("Add task", must(input.closest(".quick"))));
    await act(async () => { add.click(); add.click(); });
    await flush();

    const writes = () => sdk.mini.portal.request.mock.calls.filter(([, method]) => method !== "GET");
    expect(writes()).toEqual([["acct", "POST", "projects/prj_1/tasks", expect.objectContaining({
      title, column: "todo", milestoneId: target.id,
    })]]);
    expect(filter.value).toBe(target.id);
    if (receipt === "exact milestone") {
      expect(input.value).toBe("");
      expect(host.querySelectorAll('[data-task="new-launch"]')).toHaveLength(1);
      expect(sdk.mini.ui.toastError).not.toHaveBeenCalled();
    } else {
      expect(input.value).toBe(draft);
      expect(input.readOnly).toBe(false);
      expect(sdk.mini.ui.toastError).toHaveBeenCalledWith(expect.stringContaining("could not confirm this new task"));
      await choose("");
      expect(host.querySelector('[data-task="new-launch"]')).toBeNull();
      expect(writes()).toHaveLength(1);
    }
  },
);

it.each([
  { next: "release", shown: ["Write release notes", "Release acceptance"], count: 2 },
  { next: "No matching task in this workspace", shown: [], count: 0 },
])("labels the previous results while Team Board settles a replacement search for $next", async ({ next, shown, count }) => {
  tasks.push(mk("teammate-release", "Release acceptance", "todo", 9));
  tasks.push(...Array.from({ length: 95 }, (_, i) => mk(`fill-${i}`, `Fixture task ${i}`, "todo", i + 10)));
  await mount();
  const search = must(host.querySelector<HTMLInputElement>('input[aria-label="Search tasks"]'));
  search.focus();
  await type(search, "login");
  const tally = () => host.querySelector(".tb-count")?.textContent;
  await vi.waitFor(() => expect(tally()).toBe("1 of 100 tasks"));
  expect(titles()).toEqual(["Fix login redirect"]);
  const previousReads = sdk.mini.portal.request.mock.calls.length;

  await type(search, next);
  expect(host.textContent).toContain("Searching tasks… Showing previous results.");
  expect(tally()).toBeUndefined();
  expect(titles()).toEqual(["Fix login redirect"]);
  expect(document.activeElement).toBe(search);

  await vi.waitFor(() => expect(tally()).toBe(`${count} of 100 tasks`));
  expect(host.textContent).not.toContain("Searching tasks… Showing previous results.");
  expect(titles()).toEqual(shown);
  const live = must(host.querySelector('.tb-sr[aria-live="polite"]'));
  await vi.waitFor(() => expect(live.textContent).toBe(`${count} of 100 tasks shown`));
  expect(document.activeElement).toBe(search);
  expect(sdk.mini.portal.request.mock.calls).toHaveLength(previousReads);
  expect(sdk.mini.portal.request.mock.calls.every(([, method]) => method === "GET")).toBe(true);
});

it.each(["arrives", "confirmed absent", "read unavailable", "newer link", "unsent draft"] as const)(
  "settles a new linked Team Board task against the existing shared refresh only: %s", async scenario => {
    const old = mk("same-title-decoy", "Publish checklist", "todo", 12, { notes: "Unrelated teammate’s copy" });
    const created = mk("exact-new-task", old.title, "todo", 13, { notes: "Exact new task from the first teammate" });
    tasks.push(old);
    const normal = must(sdk.mini.portal.request.getMockImplementation());
    const readPath = "projects/prj_1/board";
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    let waiting = 0;
    let holdNext = false;
    const fromSdk = sdk.mini.request.getMockImplementation();
    const fakeBoard = async (account: string, method: string, path: string, body?: unknown) => {
      if (holdNext && method === "GET" && path.endsWith("/board")) {
        holdNext = false;
        waiting++;
        await held;
        if (scenario === "read unavailable") throw new Error("Fixture board temporarily unavailable");
      }
      return normal(account, method, path, body);
    };
    sdk.mini.portal.request.mockImplementation(fakeBoard);
    sdk.mini.request.mockImplementation((method, path, body, opts) =>
      path === `/api/v1/portal/acct/${readPath}`
        ? fakeBoard("acct", method, readPath, body)
        : must(fromSdk)(method, path, body, opts));
    const showLink = (id: string) => act(() => {
      for (const cb of sdk.handlers.get("command") ?? []) cb({ name: "view.params", args: { task: id } });
    });
    const currentTitle = () => host.querySelector<HTMLInputElement>('[aria-label="Task title"]');
    const notes = () => host.querySelector<HTMLTextAreaElement>("#ts-notes")?.value;
    const notices = () => sdk.mini.ui.toastError.mock.calls.map(([message]) => message);
    try {
      await mount();
      if (scenario === "unsent draft") {
        await act(() => must(host.querySelector<HTMLButtonElement>('[data-task="t1"]')).click());
        await vi.waitFor(() => expect(currentTitle()?.value).toBe("Fix login redirect"));
      }
      const boardReads = boardCalls;
      holdNext = true;
      await act(() => must(host.querySelector<HTMLButtonElement>('[aria-label="Refresh board"]')).click());
      await vi.waitFor(() => expect(waiting).toBe(1));
      if (scenario !== "confirmed absent") tasks.push(created);
      await showLink(created.id);
      await flush();

      expect.soft(notices().length, "do not report a missing linked card while its scoped board read is in flight").toBe(0);
      expect(currentTitle()?.value).toBe(scenario === "unsent draft" ? "Fix login redirect" : undefined);
      expect(boardCalls).toBe(boardReads);
      if (scenario === "newer link") {
        await showLink("t2");
        await vi.waitFor(() => expect(currentTitle()?.value).toBe("Write release notes"));
      }
      if (scenario === "unsent draft") await type(must(currentTitle()), "Private unsent task title");
      await act(async () => { release(); await held; });
      await flush();

      if (scenario === "arrives") {
        await vi.waitFor(() => expect(notes()).toBe(created.notes));
        expect(currentTitle()?.value).toBe(created.title);
        expect(notices()).toEqual([]);
      } else if (scenario === "confirmed absent") {
        expect(currentTitle()).toBeNull();
        expect(notices()).toEqual([expect.stringContaining("not found")]);
      } else if (scenario === "read unavailable") {
        expect(currentTitle()).toBeNull();
        expect(notices()).toEqual([expect.stringContaining("Could not check the current board for that task")]);
      } else if (scenario === "newer link") {
        expect(currentTitle()?.value).toBe("Write release notes");
        expect(notices()).toEqual([]);
      } else {
        expect(currentTitle()?.value).toBe("Private unsent task title");
        expect(notices()).toEqual([expect.stringContaining("Finish or close the current task")]);
      }
      expect(waiting).toBe(1);
      expect(boardCalls).toBe(boardReads + (scenario === "read unavailable" ? 0 : 1));
      expect(sdk.mini.ui.openView).not.toHaveBeenCalled();
      expect(sdk.mini.portal.request.mock.calls.filter(([, method]) => method !== "GET")).toEqual([]);
      expect(sdk.mini.request.mock.calls.filter(([method]) => method !== "GET")).toEqual([]);
    } finally {
      release();
      sdk.mini.request.mockImplementation(must(fromSdk));
    }
  },
);
