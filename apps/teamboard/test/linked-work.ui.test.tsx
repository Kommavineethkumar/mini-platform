// @vitest-environment happy-dom
// Linked work on the real board with real rooms: another app's "Add to a task…" arrives, a person picks or makes the task, the
// link shows on the card and in the sheet for everyone, and opens, comes off and goes back on. What is refused is said in words.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Ctx, Task } from "../src/core";
import { ADD_WORK_SEEN_KEY, WORK_PER_TASK, linkOf, linksByTask, stored, type Work } from "../src/linkedWork";
import { viewParamsCommand } from "@mini/types/viewParams";
import { device, mineScope, teamNet, teamScope } from "./team";

const h = vi.hoisted(() => ({
  request: vi.fn(), apps: vi.fn(), collab: undefined as unknown, params: undefined as unknown, kv: new Map<string, unknown>(), commands: new Set<(c: unknown) => void>(), stored: new Set<(e: unknown) => void>(),
  toast: vi.fn(), toastError: vi.fn(), openView: vi.fn(),
}));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  view: { id: "main", get params() { return h.params; } }, context: { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" }, settings: {},
  get collab() { return h.collab; },
  kv: { get: async (k: string) => h.kv.get(k), set: async (k: string, v: unknown) => { h.kv.set(k, structuredClone(v)); }, delete: async (k: string) => { h.kv.delete(k); } },
  call: async () => ({}), ui: { toast: h.toast, toastError: h.toastError, openView: h.openView, setTitle() {} },
  on: (name: string, cb: (c: unknown) => void) => { const to = name === "command" ? h.commands : name === "storage.changed" ? h.stored : null; to?.add(cb); return () => { to?.delete(cb); }; },
  onActive: () => () => {}, activeInterval: () => () => {}, portal: { request: h.request }, request: h.apps,
} }));
vi.mock("../src/live", async (original) => ({ ...(await original<object>()), useLiveSync: () => false }));
vi.mock("../src/sidebar", () => ({ syncSidebar: vi.fn(async () => {}), onSidebarActivate: () => () => {} }));

import { Board } from "../src/Board";

const ANA = { id: "ana", name: "Ana" }, ASHA = { id: "asha", name: "Asha" };
const task = (id: string, o: Partial<Task> = {}): Task => ({
  id, title: `Task ${id}`, order: 0, boardId: "b1", workspaceId: "ws_1", projectId: "prj_1", column: "todo", notes: "", assignee: null, assigneeLabel: null, due: null, labels: [], fields: {},
  createdBy: { id: "u1", name: "Teammate" }, via: null, createdAt: 1, updatedAt: 10, commentCount: 0, ...o,
});
const SHARED: Ctx = { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" };
const NOTE: Work = { from: "notes", title: "Launch notes", back: { noteId: "n1" } };
const BOARD: Work = { from: "canvas", title: "Plan", back: {} };
let tasks: Task[] = [], write = true, required = false, lostAnswer = false;
let net = teamNet();
let serial = 0;
const root = document.body.appendChild(document.createElement("div"));
const rooms: { close(): void }[] = [];

beforeEach(() => {
  tasks = [task("t1"), task("t2", { updatedAt: 20 }), task("t3", { column: "done" })]; write = true; required = false; lostAnswer = false; net = teamNet();
  h.collab = device(net, teamScope(ANA)); h.params = undefined; h.kv.clear();
  h.apps.mockResolvedValue([{ id: "dev.mini.notes", enabled: true }, { id: "dev.mini.canvas", enabled: true }]);
  h.request.mockImplementation(async (_a: string, method: string, path: string, body?: { title: string; column: string }) => {
    if (method === "GET" && path.endsWith("/board")) return {
      board: { id: "b1", orgId: "org_1", workspaceId: "ws_1", projectId: "prj_1", workspace: { id: "ws_1", name: "Team" }, project: { id: "prj_1", name: "Launch" }, onboarded: true,
        fields: required ? [{ id: "area", name: "Area", type: "text", required: true }] : [], columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }] },
      tasks, people: [ANA, ASHA].map((p) => ({ ...p, email: `${p.id}@x.test`, role: "member" })), can: { write, delete: write, columns: false },
    };
    if (method === "GET" && path.replace(/^\//, "") === "me") return { user: ANA };
    if (method === "POST" && path.endsWith("/tasks") && body) {
      const made = task(`new${tasks.length}`, { ...body, createdBy: ANA });
      tasks = [...tasks, made];
      if (lostAnswer) throw Object.assign(new Error("gone"), { code: "timeout" });
      return { task: made };
    }
    const one = /(?:^|\/)tasks\/([^/]+)$/.exec(path)?.[1];
    if (method === "GET" && one) { const t = tasks.find((x) => x.id === one); if (!t) throw Object.assign(new Error("not found"), { code: "not_found", status: 404 }); return { task: t, comments: [] }; }
    if (path.endsWith("/comments")) return { comments: [] };
    return path.includes("/milestones") ? { milestones: [] } : {};
  });
});
afterEach(async () => {
  vi.useRealTimers();
  for (const r of rooms.splice(0)) r.close();
  await act(() => render(null, root));
  for (const f of [h.request, h.apps, h.toast, h.toastError, h.openView]) f.mockReset();
});

const settle = async (n = 10) => { for (let i = 0; i < n; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const until = (check: () => void) => vi.waitFor(async () => { await settle(1); check(); }, { timeout: 5000 });
const mount = async (ctx = SHARED) => { await act(async () => render(<Board ctx={ctx} />, root)); await until(() => expect(root.querySelector("[data-task]")).toBeTruthy()); await settle(); };
const packet = (w: Work = NOTE, o: Record<string, unknown> = {}) => ({ addWork: { v: 1, id: `arrival${String(++serial).padStart(9, "0")}`, at: Date.now(), ...w, ...o } });
const send = async (args: unknown) => { await act(async () => { for (const cb of [...h.commands]) cb(viewParamsCommand(args)); }); await settle(); };
const dialog = () => [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].find((d) => /Add to a/.test(d.textContent ?? ""));
const sheetWork = () => document.querySelector<HTMLElement>('section[aria-label="Linked work"]');
const button = (name: string | RegExp, within: ParentNode = document) => {
  const b = [...within.querySelectorAll<HTMLButtonElement>("button")].find((x) => { const said = x.getAttribute("aria-label") ?? x.textContent?.trim() ?? ""; return typeof name === "string" ? said === name : name.test(said); });
  if (!b) throw new Error(`no button ${name}`);
  return b;
};
/** Sends it and waits for the question: its code is loaded the first time. */
const arrive = async (args: unknown = packet()) => { await send(args); await until(() => expect(dialog()).toBeTruthy()); };
const press = async (b: HTMLElement) => { await act(async () => { b.focus(); b.click(); }); await settle(); };
const rows = () => [...(dialog()?.querySelectorAll<HTMLElement>(".dep-opt") ?? [])];
const count = (id: string) => root.querySelector(`[data-task="${id}"] .cc`)?.getAttribute("title") ?? null;
const kept = () => Object.values(net.stored("board.work")) as { task: string; title: string }[];
/** Links that are there already, put in by a teammate's device. */
const teammate = async (scope = teamScope(ASHA)) => { const room = await device(net, scope).room("board.work"); rooms.push(room); return room; };
const seed = async (id: string, w: Work, at = Date.now()) => {
  const link = linkOf(id, w, at);
  if (!link) throw new Error("no link");
  await (await teammate()).update(link.key, stored(link));
  return link;
};
const type = async (el: HTMLInputElement, text: string) => { await act(async () => { el.value = text; el.dispatchEvent(new InputEvent("input", { bubbles: true })); }); await settle(); };
const field = (label: string) => { const el = dialog()?.querySelector<HTMLInputElement>(`[aria-label="${label}"]`); if (!el) throw new Error(`no ${label}`); return el; };

it("asks which open task, writes nothing before that, then shows the link on the task to everyone", async () => {
  const asha = await teammate();
  await mount();
  await arrive();
  expect(dialog()?.textContent).toContain("Launch notes From Notes");
  // The task changed last comes first, and finished work is not offered.
  expect(rows().map((r) => r.textContent)).toEqual(["Task t2 To do", "Task t1 To do"]);
  await type(field("Find an open task"), "t1");
  expect(rows().map((r) => r.textContent)).toEqual(["Task t1 To do"]);
  expect(kept()).toEqual([]);
  await press(rows()[0] as HTMLElement);
  expect(dialog()).toBeUndefined();
  await until(() => expect(sheetWork()?.textContent).toContain("Launch notes Notes"));
  expect([count("t1"), count("t2")]).toEqual(["1 linked item", null]);
  expect(kept()).toEqual([{ t: "work", v: 1, task: "t1", at: expect.any(Number), ...NOTE }]);
  expect([...linksByTask(asha.entries()).keys()]).toEqual(["t1"]);
  // A teammate's link comes in by itself.
  await seed("t2", BOARD);
  await until(() => expect(count("t2")).toBe("1 linked item"));
});

it("keeps one link for the same thing, also when two people add it at once", async () => {
  await seed("t1", NOTE);
  await mount();
  await arrive();
  const there = rows().find((r) => r.textContent?.includes("Task t1"));
  expect([there?.textContent, there?.getAttribute("aria-disabled")]).toEqual(["Task t1 Already on this task", "true"]);
  await press(there as HTMLElement);
  expect(dialog()?.querySelector('[role="status"]')?.textContent).toBe("Already on this task: Task t1");
  // On t2 a teammate is a moment faster.
  const asha = await teammate(), link = linkOf("t2", NOTE, 1);
  if (!link) throw new Error("no link");
  await act(async () => { rows().find((r) => r.textContent?.includes("Task t2"))?.click(); void asha.update(link.key, stored(link)); });
  await settle();
  expect(kept().filter((l) => l.task === "t2")).toHaveLength(1);
  expect(dialog()?.querySelector('[role="status"]')?.textContent).toBe("Already on this task: Task t2");
  expect(net.stored("board.work")[link.key]).toEqual(stored(link));
});

it("makes a new task with what the board asks for, and links it", async () => {
  required = true;
  await mount();
  await arrive();
  await press(button("Make a new task"));
  const title = dialog()?.querySelector<HTMLInputElement>("#aw-title");
  expect([title?.value, document.activeElement === title]).toEqual(["Launch notes", true]);
  expect(button("Fill in Area first").disabled).toBe(true);
  await type(dialog()?.querySelector("#aw-area") as HTMLInputElement, "Web");
  await press(button("Make task and add"));
  await until(() => expect(sheetWork()?.textContent).toContain("Launch notes"));
  expect(tasks.at(-1)).toMatchObject({ title: "Launch notes", column: "todo", fields: { area: "Web" } });
  expect(kept()).toMatchObject([{ task: "new3" }]);
});

it("leaves a task with unsaved words open, and says where the link went", async () => {
  await mount();
  await press(root.querySelector('[data-task="t1"]') as HTMLElement);
  await until(() => expect(document.querySelector("#ts-notes")).toBeTruthy());
  const notes = document.querySelector<HTMLTextAreaElement>("#ts-notes");
  await act(async () => { if (notes) { notes.value = "half a thought"; notes.dispatchEvent(new InputEvent("input", { bubbles: true })); } }); await settle();
  await arrive();
  // The open task is offered first, whatever changed last.
  expect(rows().map((r) => r.textContent)).toEqual(["Task t1 To do", "Task t2 To do"]);
  await press(rows()[1] as HTMLElement);
  expect(h.toast).toHaveBeenLastCalledWith("Added to “Task t2”");
  expect([dialog(), document.querySelector<HTMLTextAreaElement>("#ts-notes")?.value, kept()[0]?.task]).toEqual([undefined, "half a thought", "t2"]);
});

it("says that a board has no open tasks, and offers a new one", async () => {
  tasks = [task("t3", { column: "done" })];
  await mount();
  await arrive();
  await until(() => expect(dialog()?.textContent).toContain("There are no open tasks on this board yet."));
  expect(dialog()?.querySelector("input")).toBeNull();
  await press(button("Make a new task"));
  await press(button("Back"));
  await press(button("Cancel"));
  expect([dialog(), kept(), tasks.length]).toEqual([undefined, [], 1]);
});

it("does not make a second task when the answer was lost, or when only the link failed", async () => {
  lostAnswer = true;
  await mount();
  await arrive();
  await press(button("Make a new task"));
  net.refuse("forbidden");
  await press(button("Make task and add"));
  await until(() => expect(dialog()?.querySelector('[role="alert"]')?.textContent).toMatch(/The task “Launch notes” was made, but this is not on it yet\. You can view this board/));
  net.refuse(null);
  await press(button("Try again"));
  await until(() => expect(kept()).toMatchObject([{ task: "new3" }]));
  expect(tasks).toHaveLength(4);
});

it("opens a link in its app, says why when it cannot, and takes it off and puts it back", async () => {
  const link = await seed("t1", NOTE);
  await seed("t1", BOARD, link.at + 1);
  await mount();
  expect(count("t1")).toBe("2 linked items");
  await press(root.querySelector('[data-task="t1"]') as HTMLElement);
  await until(() => expect(sheetWork()).toBeTruthy());
  await press(button("Open Launch notes in Notes"));
  expect(h.openView).toHaveBeenLastCalledWith({ app: "dev.mini.notes", view: "main", params: { noteId: "n1" } });
  h.apps.mockResolvedValue([]);
  await press(button("Open Plan in Canvas"));
  expect(sheetWork()?.querySelector('[role="alert"]')?.textContent).toContain("Canvas is not installed here.");
  expect(h.openView).toHaveBeenCalledTimes(1);

  await press(button("Remove Launch notes from this task"));
  expect(kept().map((l) => l.title)).toEqual(["Plan"]);
  expect(sheetWork()?.querySelector('[role="status"]')?.textContent).toContain("Removed “Launch notes”. It is still in Notes.");
  expect(document.activeElement).toBe(button("Undo"));
  await press(button("Undo"));
  expect(net.stored("board.work")[link.key]).toEqual(stored(link));
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Open Launch notes in Notes");
  // A refused removal says so and changes nothing.
  net.refuse("forbidden");
  await press(button("Remove Plan from this task"));
  expect(sheetWork()?.querySelector('[role="alert"]')?.textContent).toContain("You can view this board but not change what is linked");
  expect(kept()).toHaveLength(2);
});

it("lets a viewer see and open links, but not add or remove", async () => {
  await seed("t1", NOTE);
  write = false;
  h.collab = device(net, teamScope(ANA, "viewer"));
  await mount();
  expect(count("t1")).toBe("1 linked item");
  await send(packet());
  expect(dialog()).toBeUndefined();
  expect(h.toast).toHaveBeenLastCalledWith("You can view this board but not add anything to its tasks.");
  await press(root.querySelector('[data-task="t1"]') as HTMLElement);
  await until(() => expect(sheetWork()).toBeTruthy());
  await press(button("Open Launch notes in Notes"));
  expect(h.openView).toHaveBeenCalledTimes(1);
  expect(sheetWork()?.querySelectorAll("button")).toHaveLength(1);
});

it("refuses what is old, damaged or sent twice, in words", async () => {
  await mount();
  await send(packet(NOTE, { at: Date.now() - 11 * 60_000 }));
  expect(h.toastError).toHaveBeenLastCalledWith(expect.stringMatching(/more than 10 minutes ago.*Try again from Notes\.$/));
  await send(packet(NOTE, { back: { noteId: "n1", text: "the whole note" } }));
  expect(h.toastError).toHaveBeenLastCalledWith(expect.stringContaining("could not read what was sent"));
  expect(dialog()).toBeUndefined();
  const once = packet();
  await arrive(once);
  await press(button("Cancel"));
  expect(dialog()).toBeUndefined();
  await send(once);
  expect(dialog()).toBeUndefined();
  expect(h.toastError).toHaveBeenLastCalledWith("This was already sent to Board once, so nothing was added. Try again from Notes.");
  expect(kept()).toEqual([]);
});

it("says how it ended when the person closed the question meanwhile", async () => {
  await mount();
  await arrive();
  let finish = () => {};
  const refuse = h.request.getMockImplementation();
  h.request.mockImplementation(async (...a: unknown[]) => { if (a[1] === "POST") { await new Promise<void>((r) => { finish = r; }); throw Object.assign(new Error("no"), { code: "forbidden" }); } return refuse?.(...a); });
  await press(button("Make a new task"));
  await press(button("Make task and add"));
  expect(button("Adding…").disabled).toBe(true);
  await press(button("Close"));
  expect(dialog()).toBeUndefined();
  await act(async () => finish()); await settle();
  expect(h.toastError).toHaveBeenLastCalledWith(expect.stringMatching(/^“Launch notes” was not added\. /));
  expect([kept(), tasks.length]).toEqual([[], 3]);
});

it("offers what the view was opened with once, and stays silent when a layout brings it back", async () => {
  const sent = packet();
  h.params = sent;
  await mount();
  await until(() => expect(dialog()).toBeTruthy());
  expect(h.kv.get(ADD_WORK_SEEN_KEY)).toEqual([sent.addWork.id]);
  await act(() => render(null, root));
  await mount();
  expect([dialog(), h.toastError.mock.calls]).toEqual([undefined, []]);
  // Another window, which only has the list on this device to go by.
  const other = packet();
  h.kv.set(ADD_WORK_SEEN_KEY, [other.addWork.id]); h.params = other;
  await act(() => render(null, root));
  await mount();
  expect([dialog(), h.toastError.mock.calls]).toEqual([undefined, []]);
});

it("holds a task to twenty links and a board to its room", async () => {
  for (let i = 0; i < WORK_PER_TASK; i++) await seed("t1", { ...NOTE, back: { noteId: `m${i}` } });
  await mount();
  await arrive();
  const full = rows().find((r) => r.textContent?.includes("Task t1"));
  expect(full?.textContent).toContain("20 links already, the most a task holds");
  await press(full as HTMLElement);
  expect(dialog()?.querySelector('[role="alert"]')?.textContent).toContain("A task holds 20 links at most.");
  net.refuse("too_large");
  await press(rows().find((r) => r.textContent?.includes("Task t2")) as HTMLElement);
  expect(dialog()?.querySelector('[role="alert"]')?.textContent).toContain("This board has no room for more links.");
  expect(kept()).toHaveLength(WORK_PER_TASK);
});

it("walks the list with the keyboard, and Enter in the search adds nothing", async () => {
  await mount();
  await arrive();
  const find = field("Find an open task");
  const key = async (k: string) => { await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); };
  find.focus();
  await key("Enter"); expect(document.activeElement).toBe(rows()[0]);
  await key("ArrowDown"); expect(document.activeElement).toBe(rows()[1]);
  await key("ArrowDown"); expect(document.activeElement).toBe(rows()[1]);
  await key("Home"); await key("ArrowUp"); expect(document.activeElement).toBe(find);
  expect(kept()).toEqual([]);
  // The board's own single keys stay off meanwhile.
  await act(async () => { rows()[0]?.focus(); }); await key("n");
  expect(root.querySelector(".quick")).toBeNull();
});

it("never shows the links of a task that is gone, and tidies up only what the portal says is gone", async () => {
  const old = Date.now() - 2 * 86_400_000;
  await seed("gone", NOTE, old); await seed("gone2", NOTE); await seed("elsewhere", NOTE, old); await seed("t1", NOTE, old);
  await mount();
  // It still exists, on another board: its link is left alone.
  tasks = [...tasks, task("elsewhere", { boardId: "b2" })];
  await act(async () => { await new Promise((r) => setTimeout(r, 3200)); }); await settle();
  expect(kept().map((l) => l.task).sort()).toEqual(["elsewhere", "gone2", "t1"]);
}, 10_000);

it("works on a personal board, on this device alone", async () => {
  const ctx = { workspace: "local" } as Ctx;
  h.collab = device(net, mineScope());
  await act(async () => render(<Board ctx={ctx} />, root)); await settle(20);
  await arrive();
  await press(button("Make a new task"));
  await press(button("Make task and add"));
  await until(() => expect(sheetWork()?.textContent).toContain("Launch notes"));
  expect(kept()).toEqual([]);
  expect(h.request).not.toHaveBeenCalled();
  // A deleted task can be put back here, and comes back with what is linked to it.
  const mine = await (h.collab as ReturnType<typeof device>).room("board.work"); rooms.push(mine);
  expect(mine.entries()).toHaveLength(1);
  await press(button(/^Delete/));
  await press([...document.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button, [role="dialog"] button')].filter((b) => /^Delete/.test(b.textContent ?? "")).at(-1) as HTMLElement);
  await until(() => expect(sheetWork()).toBeNull());
  await settle();
  expect(mine.entries()).toHaveLength(1);
  await press(document.querySelector<HTMLButtonElement>(".tb-undo button") as HTMLElement); await settle();
  await until(() => expect(document.querySelector(".tb-cols")?.textContent).toContain("1 linked"));
});

it("keeps the link back on a task that was made from a note while the board was closed, once", async () => {
  const { WAITING_KEY, noteLink } = await import("../src/sharedTask");
  h.kv.set(WAITING_KEY, [noteLink("t1", { id: "n_9", title: "Roadmap" }, 5), noteLink("elsewhere", { id: "n_9", title: "Roadmap" }, 6)]);
  await mount();
  await until(() => expect(count("t1")).toBe("1 linked item"));
  expect(kept()).toMatchObject([{ task: "t1", from: "notes", title: "Roadmap", back: { noteId: "n_9" } }]);
  // One for a task of another board waits for that board.
  await until(() => expect((h.kv.get(WAITING_KEY) as { task: string }[]).map((l) => l.task)).toEqual(["elsewhere"]));
});

it("shows the link of a task made from another app while the personal board is open, and reads nothing again for its own", async () => {
  const ctx = { workspace: "local" } as Ctx, store = new Map<string, unknown>(), mine = device(net, mineScope(), store);
  const opened = vi.fn(mine.room);
  h.collab = { ...mine, room: opened };
  await act(async () => render(<Board ctx={ctx} />, root)); await settle(20);
  await arrive();
  await press(button("Make a new task"));
  await press(button("Make task and add"));
  await until(() => expect(sheetWork()?.textContent).toContain("Launch notes"));
  const PREFIX = "collab/v1/p/board.work/e/", first = [...store.keys()].find((k) => k.startsWith(PREFIX)) ?? "";
  const tell = async (key: string, workspace = "local") => { await act(async () => { for (const cb of [...h.stored]) cb({ workspace, key }); }); await settle(); };
  const before = opened.mock.calls.length;
  await tell(first);
  // What the worker keeps for a card that was made into this same task (worker.ts `linkStore`).
  const card: Work = { from: "creative", title: "Book the room", back: { session: "s1", title: "Retro", kind: "review", card: "c1" } };
  const link = linkOf((store.get(first) as { value: { task: string } }).value.task, card, Date.now());
  if (!link) throw new Error("no link");
  store.set(PREFIX + link.key, { value: stored(link), seq: 2, by: "me", at: Date.now() });
  await tell(PREFIX + link.key, "another");
  expect(opened.mock.calls.length).toBe(before);
  await tell(PREFIX + link.key);
  await until(() => expect(sheetWork()?.textContent).toContain("Book the room Creative"));
  expect(sheetWork()?.textContent).toContain("Launch notes");
  h.apps.mockResolvedValue([{ id: "dev.mini.creative", enabled: true }]);
  await press(button("Open Book the room in Creative"));
  expect(h.openView).toHaveBeenLastCalledWith({ app: "dev.mini.creative", view: "main", params: card.back });
  // One that is taken off here is gone from the room too, and that is no news.
  const now = opened.mock.calls.length;
  await press(button("Remove Book the room from this task"));
  await tell(PREFIX + link.key);
  expect(opened.mock.calls.length).toBe(now);
  expect(sheetWork()?.textContent).not.toContain("Book the room Creative");
});
