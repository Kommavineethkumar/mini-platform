// @vitest-environment happy-dom
// A team's board without a connection, as somebody sees it: the last board and since when, what waits, and both sides of a clash.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { apiFor } from "../src/api";
import { Board } from "../src/Board";
import type { Task } from "../src/core";
import { sendAway, waitingKey } from "../src/sendAway";
import { viewStore } from "../src/viewStore";

const must = <T,>(v: T | null | undefined, what = "it"): T => { if (v == null) throw new Error(`${what} is not on the page`); return v; };
const { request, kv, keeps, toast, tasksOf } = vi.hoisted(() => {
  const held = new Map<string, string>();
  return { request: vi.fn(), keeps: vi.fn(), toast: vi.fn(), tasksOf: { now: [] as unknown[], said: [] as unknown[], up: true, out: "" }, kv: { held, get: async (k: string) => { const v = held.get(k); return v === undefined ? undefined : JSON.parse(v) as unknown; }, set: async (k: string, v: unknown) => { held.set(k, JSON.stringify(v)); }, delete: async (k: string) => { held.delete(k); }, list: async (p: string) => [...held.keys()].filter((k) => k.startsWith(p)) } };
});
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  view: { id: "main" }, context: { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" }, kv, ui: { toast, toastError: toast, openView: vi.fn() }, collab: { keeps, room: () => new Promise(() => {}), onScope: () => () => {}, scope: () => ({ kind: "personal" }), setMode: () => {} },
  on: () => () => {}, onActive: () => () => {}, activeInterval: () => () => {}, portal: { request }, request: (...a: unknown[]) => request("acct", ...a),
} }));
vi.mock("../src/live", async (original) => ({ ...(await original<object>()), useLiveSync: () => false }));
vi.mock("../src/viewStore", async (original) => ({ ...(await original<object>()), viewStore: () => kv }));
vi.mock("../src/sidebar", () => ({ syncSidebar: async () => {}, onSidebarActivate: () => () => {} }));
document.hasFocus = () => true;

const mk = (id: string, title: string, column: string): Task => ({
  id, title, order: 0, boardId: "b1", workspaceId: "ws_1", projectId: "prj_1", column, notes: "", assignee: null, assigneeLabel: null, due: null, labels: [], fields: {},
  createdBy: { id: "u2", name: "Ben" }, via: null, createdAt: 1, updatedAt: 1, commentCount: 0,
});
const columns = [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }];
const ctx = { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" };
const root = document.createElement("div");
document.body.append(root);
const tasks = () => tasksOf.now as Task[];
const offline = () => Object.assign(new Error("The portal could not be reached."), { code: "upstream_error" });

beforeEach(() => {
  kv.held.clear(); toast.mockReset(); keeps.mockReset();
  tasksOf.now = [mk("a", "Task a", "todo")]; tasksOf.said = []; tasksOf.up = true; tasksOf.out = "";
  request.mockImplementation(async (_account: string, method: string, path: string, body?: Record<string, unknown>) => {
    if (!tasksOf.up) throw offline();
    if (tasksOf.out) throw Object.assign(new Error(tasksOf.out), { code: "not_found", status: 404 });
    if (method === "GET" && path.endsWith("/board")) return structuredClone({ board: { id: "b1", workspaceId: "ws_1", projectId: "prj_1", onboarded: true, columns, fields: [] }, tasks: tasks(), people: [{ id: "u1", name: "Asha" }, { id: "u2", name: "Ben" }], can: { write: true, delete: true, columns: true } });
    if (/(^|\/)me$/.test(path)) return { user: { id: "u1", name: "Asha" } };
    if (method === "GET" && path.includes("/milestones")) return { milestones: [] };
    if (method === "POST" && path.endsWith("/tasks")) { const t = { ...mk(`n${tasks().length}`, String(body?.title), String(body?.column)), createdBy: { id: "u1", name: "Asha" } }; tasks().push(t); return { task: structuredClone(t) }; }
    if (path.endsWith("tasks/a/comments")) {
      if (method === "GET") return { comments: structuredClone(tasksOf.said) };
      const c = { id: `c${tasksOf.said.length + 1}`, taskId: "a", author: { id: "u1", name: "Asha" }, via: null, body: body?.body, createdAt: Date.now() }; tasksOf.said.push(c); tasks()[0].commentCount++;
      return { comment: c };
    }
    if (method === "PATCH") {
      const t = must(tasks().find((x) => path.endsWith(`/${x.id}`))), base = body?.base as { title?: string } | undefined;
      if (body?.title && base && base.title !== t.title) throw Object.assign(new Error("A teammate changed title."), { code: "conflict", detail: { reason: "field_conflict", field: "title", current: t.title } });
      Object.assign(t, body?.title ? { title: body.title } : {}, body?.assignee ? { assignee: body.assignee } : {}, { updatedAt: t.updatedAt + 1 }); return { task: structuredClone(t) };
    }
    return { comments: [], notifications: [] };
  });
});
afterEach(async () => { await act(() => render(null, root)); request.mockReset(); });

const settle = (ms = 40) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const button = (name: string) => must([...document.querySelectorAll<HTMLButtonElement>("button,[role=menuitem]")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name), name);
const press = async (name: string) => { const b = button(name); await act(async () => { b.focus(); b.click(); }); await settle(); };
const words = () => root.textContent ?? "";
const card = (title: string) => must([...root.querySelectorAll<HTMLElement>("[data-task]")].find((c) => c.querySelector(".t-title")?.textContent === title), title);
const mount = async () => { await act(async () => render(<Board ctx={ctx} />, root)); await vi.waitFor(() => expect(root.querySelectorAll("[data-task]").length, root.textContent + "").toBeGreaterThan(0)); await settle(); };
const add = async (title: string) => {
  await press("Add a task to To do");
  const line = must(root.querySelector<HTMLInputElement>('input[aria-label="New task in To do"]'));
  await act(async () => { line.focus(); line.value = title; line.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { line.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); }); await settle();
};
const refresh = async () => { await act(async () => { window.dispatchEvent(new Event("focus")); }); await settle(); };

it("opens without a connection on the last board, takes a new task, and sends it once when the connection is back", async () => {
  await mount();
  await act(() => render(null, root));
  tasksOf.up = false;
  await mount();
  expect(words()).toContain("You are offline");
  expect(words()).toContain("This is the board as of");
  expect(root.querySelector("[role=alert]")).toBeNull();
  await add("Call the printer");
  expect(card("Call the printer").textContent).toContain("Not sent");
  expect(card("Task a").textContent).not.toContain("Not sent");
  expect(words()).toContain("1 change waits here");
  expect(keeps).toHaveBeenLastCalledWith("tasks", 1);
  // Closed and opened again, it still waits.
  await act(() => render(null, root));
  await mount();
  expect(card("Call the printer").textContent).toContain("Not sent");
  tasksOf.up = true;
  await press("Try now"); await settle();
  expect(words()).not.toContain("You are offline");
  expect(card("Call the printer").textContent).not.toContain("Not sent");
  expect(tasks().filter((t) => t.title === "Call the printer")).toHaveLength(1);
  expect(keeps).toHaveBeenLastCalledWith("tasks", 0);
  expect(toast).toHaveBeenCalledWith("Back online. The change you made offline is sent.");
});

it("keeps what is being changed in a new task's sheet when the connection comes back, and sends it once it is saved", async () => {
  await mount();
  tasksOf.up = false;
  await refresh();
  await add("Call the printer");
  await act(async () => { card("Call the printer").click(); }); await settle();
  const title = () => must(document.querySelector<HTMLInputElement>('[aria-label="Task title"]'), "the title");
  await vi.waitFor(title, { timeout: 15_000 }); // the sheet is loaded the first time one opens
  await act(async () => { title().value = "Call the printer on Monday"; title().dispatchEvent(new Event("input", { bubbles: true })); });
  tasksOf.up = true;
  await refresh();
  expect(title().value).toBe("Call the printer on Monday");
  await press("Save"); await settle(); await refresh();
  expect(tasks().map((t) => t.title)).toEqual(["Task a", "Call the printer on Monday"]);
  expect(words()).not.toContain("Not sent");
});

it.each(["Board", "Mini, with Board closed,"])("puts unsaved words back in a new task's sheet after %s sent the task", async (who) => {
  await mount();
  tasksOf.up = false;
  await refresh();
  await add("Call the printer");
  await act(async () => { card("Call the printer").click(); }); await settle();
  const notes = () => vi.waitFor(() => must(document.querySelector<HTMLTextAreaElement>("#ts-notes"), "the notes"), { timeout: 15_000 });
  const box = await notes();
  await act(async () => { box.value = "Ask for matt paper"; box.dispatchEvent(new Event("input", { bubbles: true })); });
  const typed = () => [...kv.held.keys()].filter((k) => k.startsWith("teamboard.typed."));
  await vi.waitFor(() => expect(typed()).toHaveLength(1), { timeout: 5_000 });
  const was = new Map(kv.held); // Mini went away with the sheet open
  await act(() => render(null, root)); kv.held.clear(); for (const [k, v] of was) kv.held.set(k, v);
  if (who === "Board") { await mount(); tasksOf.up = true; await press("Try now"); }
  else {
    tasksOf.up = true;
    expect(await sendAway({ api: apiFor(ctx), store: viewStore(ctx.workspace), key: waitingKey("acct", "prj_1"), me: async () => ({ id: "u1", name: "Asha" }) })).toMatchObject({ sent: 1, left: 0 });
    await mount(); await settle();
  }
  await vi.waitFor(() => expect(typed()).toEqual([expect.stringMatching(/\.n1$/)]), { timeout: 5_000 });
  await vi.waitFor(() => expect(words()).toContain("Words you typed in “Call the printer” are not saved yet"), { timeout: 5_000 });
  await press("Open the task");
  expect((await notes()).value).toBe("Ask for matt paper");
}, 30_000);

it("keeps a teammate's newer words and lets the person use their own after all", async () => {
  kv.held.set("teamboard.offline.acct.prj_1", JSON.stringify({ v: 1, refused: [], ops: [{ kind: "change", id: "a", at: 1, title: "Mine", patch: { title: "Mine" }, base: { title: "Task a" } }] }));
  tasks()[0]!.title = "Theirs";
  await mount(); await settle();
  expect(tasks()[0]!.title).toBe("Theirs");
  const note = must(root.querySelector('section[aria-label="Changes that were not sent"]'));
  expect(note.textContent).toContain("Changed by someone else while you were offline");
  expect([...note.querySelectorAll("dd")].map((d) => d.textContent)).toEqual(["Theirs", "Mine"]);
  await press("Use yours: Theirs"); await settle();
  expect(tasks()[0]!.title).toBe("Mine");
  expect(root.querySelector('section[aria-label="Changes that were not sent"]')).toBeNull();
  await refresh();
  expect(card("Mine")).toBeTruthy();
});

it("shows the comments read last without a connection, keeps what is written, and sends it when it is back", async () => {
  tasksOf.said = [{ id: "c1", taskId: "a", author: { id: "u2", name: "Ben" }, via: null, body: "Two boxes came", createdAt: 5 }];
  await mount();
  const openTask = async () => { await act(async () => must(card("Task a").querySelector<HTMLElement>(".t-title")).click()); await vi.waitFor(() => must(document.querySelector(".comments"))); await settle(120); };
  const sheet = () => must(document.querySelector<HTMLElement>(".comments"), "the comments").textContent ?? "";
  await openTask();
  expect(sheet()).toContain("Two boxes came");
  await act(() => render(null, root));
  tasksOf.up = false;
  await mount(); await openTask();
  expect(sheet()).toContain("Two boxes came");
  expect(sheet()).toContain("Newer ones show when you are online.");
  expect(document.body.textContent).not.toMatch(/Retry|could not be reached/i);
  const box = must(document.querySelector<HTMLTextAreaElement>(".cm-new textarea, .cm-new input"));
  const write = async (words: string) => { await act(async () => { box.focus(); box.value = words; box.dispatchEvent(new Event("input", { bubbles: true })); }); await settle(); };
  const heard = () => [...document.querySelectorAll('.comments > .sr-only[role="status"]')].map((e) => e.textContent).join("|");
  expect(heard()).toBe("");
  await write("Thr"); await press("Post comment");
  expect(heard()).toBe("Not sent yet. It goes out when you are online.");
  expect(must(document.querySelector(".offline-says b")).textContent).toBe("Asha");
  expect(sheet()).toContain("Not sent. It goes out when you are online");
  expect(box.value).toBe("");
  await write("ee now"); await press("Edit: Thr");
  expect(box.value).toBe("Thr ee now");
  expect(sheet()).not.toContain("Not sent.");
  expect(heard()).toBe("");
  await write("Three now"); await press("Post comment");
  await vi.waitFor(() => expect(keeps).toHaveBeenLastCalledWith("tasks", 1));
  tasksOf.up = true;
  await press("Try now"); await settle(150);
  expect(tasksOf.said).toMatchObject([{ body: "Two boxes came" }, { body: "Three now" }]);
  expect(sheet()).toContain("Three now");
  expect(sheet()).not.toMatch(/Not sent|online/);
});

it("hands a task over with a note without a connection, says that it waits, and sends both once when it is back", async () => {
  await mount();
  const openTask = async () => { await act(async () => must(card("Task a").querySelector<HTMLElement>(".t-title")).click()); await vi.waitFor(() => must(document.querySelector(".comments"))); await settle(120); };
  await openTask();
  await act(() => render(null, root));
  tasksOf.up = false;
  await mount(); await openTask();
  await press("Hand over with a note");
  await act(async () => { must(document.querySelector<HTMLButtonElement>(".ho-form .mini-listbox")).click(); });
  await act(async () => { must([...document.querySelectorAll<HTMLButtonElement>('[role="option"]')].find((o) => o.textContent === "Ben")).click(); });
  const stands = must(document.querySelector<HTMLTextAreaElement>(".ho-form textarea"));
  await act(async () => { stands.focus(); stands.value = "Copy is done"; stands.dispatchEvent(new Event("input", { bubbles: true })); });
  await press("Hand over"); await settle(80);
  expect(toast).toHaveBeenCalledWith("Not sent yet. Ben gets this when you are online.");
  const waits = must(document.querySelector(".offline-says"));
  expect(waits.textContent).toContain("Copy is done");
  expect(waits.textContent).toContain("Not sent. It goes out when you are online");
  expect(waits.textContent).toContain("Do not send"); // Board reads its form back: it is not edited like a comment
  expect(document.body.textContent).toContain("Ben has not answered yet");
  expect(document.body.textContent).not.toContain("was not sent");
  await vi.waitFor(() => expect(keeps).toHaveBeenLastCalledWith("tasks", 2));
  tasksOf.up = true;
  await press("Try now"); await settle(150);
  expect(tasks()[0]?.assignee).toBe("user:u2");
  expect(tasksOf.said.map((c) => (c as { body: string }).body)).toEqual(["Handed over to @{u2}.\nWhere it stands: Copy is done"]);
  expect(document.querySelector(".offline-says")).toBeNull();
});

it("tells somebody who was taken off the board meanwhile that they were, not that they are offline, and gives their words back", async () => {
  await mount();
  await act(() => render(null, root));
  tasksOf.up = false;
  await mount();
  await add("Call the printer about matt paper");
  expect(words()).toContain("1 change waits here");
  const copied = vi.fn(async () => {});
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: copied } });
  const out = "Ben removed you from the project “Launch”.";
  tasksOf.up = true; tasksOf.out = out;
  await press("Try now"); await settle();
  const said = () => {
    expect(words()).toContain(out);
    expect(words()).not.toContain("You are offline");
    expect(words()).not.toContain("waits here");
    expect(words()).toContain("It is sent if you are added to this board again.");
    expect(document.querySelector('button[aria-label^="Try again:"]')).toBeNull();
    expect([...document.querySelectorAll("button")].some((b) => b.textContent?.trim() === "New task")).toBe(false);
  };
  said();
  expect(words()).toContain("This is the board as you last saw it.");
  expect(keeps).toHaveBeenLastCalledWith("tasks", 0);
  await press("Copy your words: Call the printer about matt paper");
  expect(copied).toHaveBeenCalledWith("Call the printer about matt paper");
  // Opened again, there is no board to show, and the words are still there.
  await act(async () => { render(null, root); });
  await act(async () => render(<Board ctx={ctx} />, root));
  await vi.waitFor(() => expect(words()).toContain(out)); await settle();
  said();
  // Let in again, it goes out by itself.
  tasksOf.out = "";
  await press("Try again"); await settle();
  expect(tasks().map((t) => t.title)).toEqual(["Task a", "Call the printer about matt paper"]);
  expect(words()).not.toContain("not sent");
});

it("says on a card that its task needs a new person when whoever has it can no longer work on the board", async () => {
  const held = (id: string, title: string, who: string, column = "todo") => ({ ...mk(id, title, column), assignee: `user:${who}` as Task["assignee"], assigneeLabel: who === "u9" ? "Cara" : "Ben" });
  tasksOf.now = [held("a", "Poster", "u9"), held("b", "Leaflet", "u2"), held("c", "Banner", "u9", "done")];
  await mount();
  expect(card("Poster").textContent).toContain("Cara Needs a new person".replace(" ", ""));
  expect(card("Leaflet").textContent).not.toContain("Needs a new person");
  expect(card("Banner").textContent).not.toContain("Needs a new person");
});
