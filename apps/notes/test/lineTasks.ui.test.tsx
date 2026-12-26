// @vitest-environment happy-dom
// The task of each to-do line: said at its end in Preview and in the bar under the note in Write, made in one press, and a tick
// here offered on Board. Board is a small one kept in `m.tasks`.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

interface T { id: string; title: string; columnId: string; due?: string }
const m = vi.hoisted(() => ({
  ctx: { workspace: "local:ws_1" } as Record<string, unknown>, cbs: {} as Record<string, Set<(v: unknown) => void>>,
  kv: new Map<string, unknown>(), tasks: [] as T[], fields: [] as unknown[], update: vi.fn(), openView: vi.fn(), toastError: vi.fn(),
  active: null as ((a: boolean) => void) | null,
  api: { list: vi.fn(), get: vi.fn(), update: vi.fn(), create: vi.fn(), search: vi.fn(async () => []), remove: vi.fn(), restore: vi.fn(), trash: vi.fn(async () => []), revisions: vi.fn(async () => []), restoreRevision: vi.fn() },
}));
const COLUMNS = [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }];
const nameOf = (id: string) => COLUMNS.find((c) => c.id === id)?.name ?? id;
vi.mock("../src/api", () => ({ api: m.api, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  get context() { return m.ctx; }, settings: {}, view: { params: { noteId: "n_1" }, slot: "pane" },
  on: (name: string, cb: (v: unknown) => void) => { m.cbs[name] ??= new Set(); const set = m.cbs[name]; set.add(cb); return () => set.delete(cb); },
  onActive: (cb: (a: boolean) => void) => { m.active = cb; cb(true); return () => {}; },
  handle: () => () => {}, sidebar: { on: () => () => {} }, ui: { setTitle: vi.fn(), toast: vi.fn(), toastError: m.toastError, openView: m.openView },
  cap: async () => ({ actions: ["teamboard.task.create.v1", "teamboard.work.tasks.v1"].map((id) => ({ id })) }),
  call: async (_a: string, input: { tasks?: string[] }) => {
    const on = m.tasks.filter((t) => input.tasks?.includes(t.id));
    return { tasks: on.map((t) => ({ id: t.id, title: t.title, column: nameOf(t.columnId), done: t.columnId === "done", ...(t.due ? { due: t.due } : {}) })), total: on.length, done: on.filter((t) => t.columnId === "done").length };
  },
  invokeOrWait: async (action: string, input: Record<string, string>) => {
    const ok = (output: unknown) => ({ status: "ok", output, invocation: "i" });
    if (action === "teamboard.tasks.list.v1") return ok({ board: { columns: COLUMNS }, tasks: m.tasks.map((t) => ({ ...t, column: nameOf(t.columnId) })) });
    if (action === "teamboard.project.people.v1") return ok({ people: [{ id: "me", name: "You" }] });
    if (action === "teamboard.fields.list.v1") return ok({ fields: m.fields });
    if (action === "teamboard.task.update.v1") { m.update(input); const t = m.tasks.find((x) => x.id === input.id); if (t && input.column) t.columnId = input.column; return ok({ task: t }); }
    const t = { id: `tsk_${m.tasks.length + 1}`, title: input.title ?? "", columnId: "todo", ...(input.due ? { due: input.due } : {}) };
    m.tasks.push(t); return ok({ task: { id: t.id } });
  },
  kv: {
    get: async (k: string) => structuredClone(m.kv.get(k)), set: async (k: string, v: unknown) => { m.kv.set(k, v); }, delete: async (k: string) => { m.kv.delete(k); },
    getMany: async () => ({}), list: async () => [], getPrefix: async () => [],
    compareExchange: async (k: string, was: unknown, next: unknown) => { if (JSON.stringify(m.kv.get(k)) !== JSON.stringify(was)) return false; m.kv.set(k, structuredClone(next)); return true; },
  },
} }));
import { App } from "../src/App";
import { FinishOnBoard, lineSays } from "../src/board/useLineTasks";
import { finishThere, reopenThere } from "../src/board/finish";
import { mini, type Context } from "@mini/sdk";

globalThis.ResizeObserver ??= class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.createElement("div"); document.body.append(host);
const NOTE = "# Launch\n\n- [ ] Book the venue\n- [ ] Send the invites\n- [x] Order lunch\n\n> - [ ] a quoted one\n";
let stored = NOTE;
const note = () => ({ id: "n_1", text: stored, title: "Launch", pinned: false, createdAt: 1, updatedAt: 5 });
const settle = async (n = 40) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); };
const press = async (el: Element | null | undefined) => { expect(el).toBeTruthy(); await act(async () => { (el as HTMLElement).click(); }); await settle(); };
const mode = (name: string) => press([...host.querySelectorAll(".mini-seg button, [role=radio], [role=tab]")].find((b) => b.textContent === name));
const line = (words: string) => [...host.querySelectorAll(".md-task")].find((l) => l.textContent?.includes(words));
const end = (words: string) => line(words)?.querySelector<HTMLElement>(".line-task");
const foot = (words: string) => [...host.querySelectorAll<HTMLElement>(".foot button")].find((b) => b.textContent?.includes(words));
const sent = (words: string, id: string) => ({ key: id, board: "local:ws_1/", words, title: words, id, at: 1 });
const start = async (text = NOTE) => { stored = text; await act(async () => { render(<App />, host); }); await settle(); };

beforeEach(() => {
  vi.clearAllMocks(); m.kv.clear(); m.tasks = []; m.fields = []; m.ctx = { workspace: "local:ws_1" };
  m.api.list.mockImplementation(async () => [note()]); m.api.get.mockImplementation(async () => note());
  m.api.update.mockImplementation(async (_id: string, patch: { text: string }) => { stored = patch.text; return note(); });
});
afterEach(() => { render(null, host); });

describe("in Preview", () => {
  it("says where each line's task stands, opens it, and says nothing on a line without one but the offer", async () => {
    m.tasks = [{ id: "tsk_1", title: "Venue", columnId: "doing", due: "2020-01-05" }];
    m.kv.set("board:n_1", { v: 1, lines: [sent("Book the venue", "tsk_1")] });
    await start(); await mode("Preview");
    expect(end("Book the venue")?.textContent).toBe("Doing · was due Jan 5, 2020");
    expect(end("Send the invites")?.textContent).toBe("Make this a task");
    expect(end("Order lunch")).toBeNull();
    expect(end("a quoted one")).toBeNull();
    await press(end("Book the venue"));
    expect(m.openView).toHaveBeenLastCalledWith({ app: "dev.mini.teamboard", view: "main", params: { task: "tsk_1" } });
  });
  it("makes a line a task in one press, once, and the same button then says where it is", async () => {
    await start(); await mode("Preview");
    const button = end("Send the invites");
    button?.focus();
    await press(button);
    expect(m.tasks.map((t) => t.title)).toEqual(["Send the invites"]);
    expect(end("Send the invites")?.textContent).toBe("To do");
    expect(document.activeElement).toBe(end("Send the invites"));
    expect(end("Book the venue")?.textContent).toBe("Make this a task");
  });
  it("adds nothing by itself when a task there has that title already, or the board asks for more: the sheet opens", async () => {
    m.tasks = [{ id: "tsk_9", title: "Send the invites", columnId: "todo" }];
    await start(); await mode("Preview"); await press(end("Send the invites"));
    expect(m.tasks).toHaveLength(1);
    expect(document.querySelector('.mini-sheet[aria-label="Add to-dos to Board"]')).toBeTruthy();
  });
});

describe("a tick here, offered there", () => {
  const LINES = { v: 1, lines: [sent("Order lunch", "tsk_1"), sent("Book the venue", "tsk_2")] };
  it("finishes the task on Board on the press, and Undo puts it back where it was", async () => {
    m.tasks = [{ id: "tsk_1", title: "Order lunch", columnId: "doing" }, { id: "tsk_2", title: "Book the venue", columnId: "todo" }];
    m.kv.set("board:n_1", LINES);
    await start();
    expect(m.update).not.toHaveBeenCalled();
    await press(foot("Finish it on Board"));
    expect(m.update).toHaveBeenLastCalledWith({ id: "tsk_1", column: "done" });
    await press(foot("Undo"));
    expect(m.update).toHaveBeenLastCalledWith({ id: "tsk_1", column: "doing" });
    expect(foot("Finish it on Board")).toBeTruthy();
  });
  it("leaves alone what somebody moved or removed meanwhile", async () => {
    m.tasks = [{ id: "tsk_1", title: "Order lunch", columnId: "done" }];
    const call = (a: string, i: unknown) => mini.invokeOrWait(a, i, { context: m.ctx as unknown as Context });
    expect(await finishThere(call, ["tsk_1", "tsk_gone"])).toEqual({ moved: [], no: null });
    m.tasks = [{ id: "tsk_1", title: "Order lunch", columnId: "doing" }];
    expect(await reopenThere(call, [{ id: "tsk_1", was: "todo" }])).toEqual({ moved: [], no: null });
    expect(m.update).not.toHaveBeenCalled();
  });
  it("on a team's board opens the task instead, since only a person there finishes one", async () => {
    const show = vi.fn(), task = { id: "tsk_1", title: "Order lunch", column: "Doing", done: false, assignee: "", due: null };
    await act(async () => { render(<FinishOnBoard open={[task]} show={show} reopen={async () => {}} />, host); });
    await press(host.querySelector("button"));
    expect(host.textContent).toBe("Still open on Board");
    expect(show).toHaveBeenCalledWith("tsk_1");
  });
  it("says a date once: not when the line names it, unless it has gone by", () => {
    expect(lineSays({ column: "Doing", done: false, due: "2026-12-24" }, "Order lunch", "2026-12-24")).toEqual({ state: "Doing", due: "due today", late: false });
    expect(lineSays({ column: "Doing", done: false, due: "2026-12-30" }, "Order lunch by 30 Dec 2026", "2026-12-24").due).toBeNull();
  });
});

describe("in Write", () => {
  it("draws nothing over the text; the bar says it of the line the caret rests on", async () => {
    m.tasks = [{ id: "tsk_1", title: "Book the venue", columnId: "doing" }];
    m.kv.set("board:n_1", { v: 1, lines: [sent("Book the venue", "tsk_1")] });
    await start();
    const ta = host.querySelector("textarea.body") as HTMLTextAreaElement, bar = () => host.querySelector(".line-task-bar")?.textContent;
    expect(host.querySelector(".panes .line-task")).toBeNull();
    const at = async (words: string) => { ta.focus(); ta.setSelectionRange(NOTE.indexOf(words), NOTE.indexOf(words)); await act(async () => { document.dispatchEvent(new Event("selectionchange")); await new Promise((r) => setTimeout(r, 300)); }); };
    await at("Book"); expect(bar()).toBe("This lineDoing");
    await at("Send"); expect(bar()).toBe("This lineMake this a task");
    await at("Launch"); expect(bar()).toBeUndefined();
  });
});
