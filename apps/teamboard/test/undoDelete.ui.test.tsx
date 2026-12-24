// @vitest-environment happy-dom
// What the undo bar takes back beside a move: a task deleted from the personal board, with everything that went with it, and
// a date changed on the timeline of a shared board.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Ctx, Task } from "../src/core";
import { type DeletedTask, type PersonalState, PERSONAL_RECLAIM_MS, personalApi, personalBoard, personalKey } from "../src/personal";

const h = vi.hoisted(() => ({ request: vi.fn(), toast: vi.fn(), toastError: vi.fn(), kv: new Map<string, unknown>(), broken: false }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  view: { id: "main" }, context: { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" }, settings: {},
  kv: { get: async (k: string) => structuredClone(h.kv.get(k)), set: async (k: string, v: unknown) => { if (h.broken) throw new Error("The disk is full."); h.kv.set(k, structuredClone(v)); }, delete: async () => {} },
  call: async () => ({}), ui: { toast: h.toast, toastError: h.toastError, openView() {} },
  on: () => () => {}, onActive: () => () => {}, activeInterval: () => () => {}, portal: { request: h.request }, request: async () => ({ comments: [] }),
} }));
vi.mock("../src/live", async (original) => ({ ...(await original<object>()), useLiveSync: () => false }));
vi.mock("../src/sidebar", () => ({ syncSidebar: vi.fn(async () => {}), onSidebarActivate: () => () => {} }));
document.hasFocus = () => true;

import { Board } from "../src/Board";

const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("not on the page"); return v; };
const WS = "local:ws_1";
const memory = () => {
  const map = new Map<string, unknown>();
  return { map, get: async (k: string) => structuredClone(map.get(k)) as never, set: async (k: string, v: unknown) => { map.set(k, structuredClone(v)); } };
};
const removed = async (api: ReturnType<typeof personalApi>, id: string) => must((await api.deleteTask(id) as { was?: DeletedTask }).was);

describe("putting a deleted task back on the personal board", () => {
  it("brings back its place, comments, milestone and what waited on it", async () => {
    const store = memory(), api = personalApi(store, { workspace: WS });
    for (const t of (await api.board()).tasks) await api.deleteTask(t.id);
    const ms = await api.createMilestone({ title: "Launch" });
    const a = await api.createTask({ title: "First" });
    const b = await api.createTask({ title: "Second", notes: "All of it", due: "2026-12-30", labels: ["Docs"], milestoneId: ms.id });
    const c = await api.createTask({ title: "Third" });
    await api.addComment(b.id, "Do not lose this");
    await api.addDependency(c.id, b.id);
    const before = await api.board();
    const was = await removed(api, b.id);
    expect((await api.board()).tasks.map((t) => t.title)).toEqual(["First", "Third"]);
    await api.restoreTask?.(was);
    const after = await api.board();
    const order = (d: typeof after) => [...d.tasks].sort((x, y) => x.order - y.order);
    expect(order(after)).toEqual(order(before));
    expect(await api.comments(b.id)).toMatchObject([{ body: "Do not lose this" }]);
    // pressed twice, or put back by another window: still one task and one comment
    await api.restoreTask?.(was);
    expect((await api.board()).tasks).toHaveLength(3);
    expect(await api.comments(b.id)).toHaveLength(1);
    expect(a.id).not.toBe(b.id);
  });

  it("leaves out a milestone that has gone and a wait that would now go round in a circle", async () => {
    const api = personalApi(memory(), { workspace: WS });
    const ms = await api.createMilestone({ title: "Launch" });
    const a = await api.createTask({ title: "A", milestoneId: ms.id }), b = await api.createTask({ title: "B" }), c = await api.createTask({ title: "C" });
    await api.addDependency(a.id, b.id); await api.addDependency(c.id, a.id);
    const was = await removed(api, a.id);
    await api.deleteMilestone(ms.id);
    await api.addDependency(b.id, c.id);
    const back = must(await api.restoreTask?.(was));
    expect(back.milestoneId).toBeUndefined();
    expect(back.blockedBy?.map((x) => x.title)).toEqual(["B"]);
    expect((await api.board()).tasks.find((t) => t.id === c.id)?.blockedBy).toEqual([]);
  });

  it("does not start a bot again: its owner presses Start", async () => {
    let now = 1_000;
    const board = personalBoard(memory(), { workspace: WS }, () => now), { api, work } = board;
    const t = await api.createTask({ title: "Look into it", assignee: "bot:me/helper" as never });
    await work.move(t.id, "queued", "claimed", { host: "here" });
    const was = await removed(api, t.id);
    await api.restoreTask?.(was);
    now += PERSONAL_RECLAIM_MS * 2;
    expect((await api.task(t.id)).task.work).toEqual({ state: "waiting_owner", wait: "start" });
    expect(await work.reclaim(t.id, "there")).toBe(false);
  });
});

const root = document.createElement("div");
document.body.append(root);
beforeEach(() => { h.kv.clear(); h.broken = false; });
afterEach(async () => { await act(() => render(null, root)); vi.useRealTimers(); for (const m of [h.request, h.toast, h.toastError]) m.mockReset(); });
const settle = async () => { for (let i = 0; i < 14; i++) await act(async () => { await new Promise((r) => setTimeout(r, 2)); }); };
const buttons = (scope: ParentNode, text: string) => [...scope.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === text);
const press = async (el: HTMLElement | null | undefined) => { const b = must(el); await act(async () => { b.focus(); b.click(); }); await settle(); };
const card = (id: string) => root.querySelector<HTMLElement>(`[data-task="${id}"]`);
const bar = () => root.querySelector<HTMLElement>(".tb-undo");
const mount = async (ctx: Ctx) => { await act(async () => render(<Board ctx={ctx} />, root)); await vi.waitFor(() => expect(root.querySelector("[data-task]")).toBeTruthy()); await settle(); };
const stored = () => h.kv.get(personalKey(WS)) as PersonalState;

describe("the undo bar after a delete", () => {
  const remove = async (id: string) => {
    await press(card(id));
    await vi.waitFor(() => expect(document.querySelector(".mini-sheet")).toBeTruthy(), { timeout: 5000 });
    await press(buttons(must(document.querySelector(".mini-sheet")), "Delete"));
    await press(buttons(must(document.querySelector(".mini-dialog")), "Delete"));
  };

  it("says which task went, and Undo puts it back where it was with the keyboard on it", async () => {
    await mount({ workspace: WS } as Ctx);
    const first = must(stored().tasks.find((t) => t.column === "todo" && t.order === 0));
    await remove(first.id);
    expect(card(first.id)).toBeNull();
    expect(stored().tasks).toHaveLength(2);
    expect(bar()?.getAttribute("aria-label")).toBe("Undo delete");
    expect(bar()?.querySelector(".tb-undo-msg")?.textContent).toBe(`Deleted · ${first.title}`);
    await press(bar()?.querySelector<HTMLButtonElement>("button"));
    expect(bar()).toBeNull();
    await vi.waitFor(() => expect(document.activeElement).toBe(card(first.id)));
    expect([...must(card(first.id)?.closest(".col")).querySelectorAll<HTMLElement>("[data-task]")][0]?.dataset.task).toBe(first.id);
    expect(stored().tasks.find((t) => t.id === first.id)).toEqual(first);
    expect(root.querySelector(".tb-sr")?.textContent).toContain(`${first.title} is back on the board`);
  });

  it("asks about a Delete pressed the moment the task opens", async () => {
    await mount({ workspace: WS } as Ctx);
    const id = must(stored().tasks[0]).id;
    // As the sheet is drawn, before the frame that follows it: outside `act`, which would run every effect first.
    const pressed = new Promise<void>((done) => {
      const seen = new MutationObserver(() => {
        const del = buttons(document.querySelector(".mini-sheet") ?? root, "Delete");
        if (del) { seen.disconnect(); del.click(); done(); }
      });
      seen.observe(document.body, { childList: true, subtree: true });
    });
    must(card(id)).click();
    await pressed;
    await settle();
    expect(document.querySelector(".mini-dialog")?.textContent).toContain("Delete this task?");
  });

  it("keeps offering it when it could not be saved", async () => {
    await mount({ workspace: WS } as Ctx);
    const id = must(stored().tasks[0]).id;
    await remove(id);
    h.broken = true;
    await press(bar()?.querySelector<HTMLButtonElement>("button"));
    expect(h.toastError).toHaveBeenCalled();
    expect(card(id)).toBeNull();
    h.broken = false;
    await press(bar()?.querySelector<HTMLButtonElement>("button"));
    expect(card(id)).toBeTruthy();
  });
});

describe("the undo bar after a date changed on the timeline", () => {
  const shared = { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" };
  const day = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
  let row: Task;
  beforeEach(() => {
    row = { id: "a", title: "Print flyers", order: 0, boardId: "b1", workspaceId: "ws_1", projectId: "prj_1", column: "todo", notes: "", assignee: null, assigneeLabel: null, due: day(1), labels: [], fields: {},
      createdBy: { id: "u1", name: "Teammate" }, via: null, createdAt: 1, updatedAt: 1, commentCount: 0 };
    h.kv.set("teamboard.view.prj_1", { view: "timeline", sort: null });
    h.request.mockImplementation(async (_a: string, method: string, path: string, body?: Record<string, unknown>) => {
      if (method === "GET" && path.endsWith("/board")) return { board: { id: "b1", orgId: "org_1", workspaceId: "ws_1", projectId: "prj_1", onboarded: true, fields: [], columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }] },
        tasks: [structuredClone(row)], people: [], can: { write: true, columns: true } };
      if (method === "GET") return path.includes("/milestones") ? { milestones: [] } : { user: { id: "ana", name: "Ana" } };
      if (body && "due" in body) Object.assign(row, { due: body.due, updatedAt: row.updatedAt + 1 });
      return { task: structuredClone(row) };
    });
  });
  const nudge = async () => { await act(async () => { must(card("a")).dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", altKey: true, bubbles: true, cancelable: true })); }); await settle(); };

  it("goes back to the day it started from after several days one by one", async () => {
    await mount(shared as Ctx);
    await vi.waitFor(() => expect(root.querySelector(".tl-grid")).toBeTruthy());
    await nudge(); await nudge();
    expect(row.due).toBe(day(3));
    expect(bar()?.getAttribute("aria-label")).toBe("Undo date change");
    await press(bar()?.querySelector<HTMLButtonElement>("button"));
    expect(row.due).toBe(day(1));
    expect(bar()).toBeNull();
  });

  it("does not take back a date a teammate has changed since", async () => {
    await mount(shared as Ctx);
    await vi.waitFor(() => expect(root.querySelector(".tl-grid")).toBeTruthy());
    await nudge();
    Object.assign(row, { due: day(9), updatedAt: 50 });
    await act(async () => { await new Promise((r) => setTimeout(r, 300)); window.dispatchEvent(new Event("focus")); });
    await settle();
    await press(bar()?.querySelector<HTMLButtonElement>("button"));
    expect(row.due).toBe(day(9));
    expect(h.toast).toHaveBeenCalledWith("This task has a newer date. The earlier change was not undone.");
  });
});
