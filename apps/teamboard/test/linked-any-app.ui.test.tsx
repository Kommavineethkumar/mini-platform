// @vitest-environment happy-dom
// "Add to a task" from any app, on the real board with real rooms: a page is shared with the team, and a file, a chat or a thing of
// an unknown app is a link only this person sees: never in the room, never in a request. Both are one list on the task.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Ctx, Task } from "../src/core";
import { linkOf, stored, type Work } from "../src/linkedWork";
import { privateKey, readPrivate } from "../src/privateWork";
import { viewParamsCommand } from "@mini/types/viewParams";
import { device, mineScope, teamNet, teamScope } from "./team";

const h = vi.hoisted(() => ({
  request: vi.fn(), apps: vi.fn(), collab: undefined as unknown, params: undefined as unknown, kv: new Map<string, unknown>(), commands: new Set<(c: unknown) => void>(),
  toast: vi.fn(), toastError: vi.fn(), openView: vi.fn(),
}));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  view: { id: "main", get params() { return h.params; } }, context: { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" }, settings: {},
  get collab() { return h.collab; },
  kv: { get: async (k: string) => h.kv.get(k), set: async (k: string, v: unknown) => { h.kv.set(k, structuredClone(v)); }, delete: async (k: string) => { h.kv.delete(k); } },
  call: async () => ({}), ui: { toast: h.toast, toastError: h.toastError, openView: h.openView, setTitle() {} },
  on: (name: string, cb: (c: unknown) => void) => { if (name !== "command") return () => {}; h.commands.add(cb); return () => { h.commands.delete(cb); }; },
  onActive: () => () => {}, activeInterval: () => () => {}, portal: { request: h.request }, request: h.apps,
} }));
vi.mock("../src/live", async (original) => ({ ...(await original<object>()), useLiveSync: () => false }));
vi.mock("../src/sidebar", () => ({ syncSidebar: vi.fn(async () => {}), onSidebarActivate: () => () => {} }));

import { Board } from "../src/Board";

const FILES_ID = "dev.mini.files";
const ANA = { id: "ana", name: "Ana" }, ASHA = { id: "asha", name: "Asha" };
const task = (id: string, o: Partial<Task> = {}): Task => ({
  id, title: `Task ${id}`, order: 0, boardId: "b1", workspaceId: "ws_1", projectId: "prj_1", column: "todo", notes: "", assignee: null, assigneeLabel: null, due: null, labels: [], fields: {},
  createdBy: { id: "u1", name: "Teammate" }, via: null, createdAt: 1, updatedAt: 10, commentCount: 0, ...o,
});
const SHARED: Ctx = { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" };
const NOTE: Work = { from: "notes", title: "Launch notes", back: { noteId: "n1" } };
let tasks: Task[] = [], write = true, required = false, lostAnswer = false;
let net = teamNet();
const root = document.body.appendChild(document.createElement("div"));
const rooms: { close(): void }[] = [];

beforeEach(() => {
  tasks = [task("t1"), task("t2", { updatedAt: 20 }), task("t3", { column: "done" })]; write = true; required = false; lostAnswer = false; net = teamNet();
  h.collab = device(net, teamScope(ANA)); h.params = undefined; h.kv.clear();
  h.apps.mockResolvedValue([{ id: "dev.mini.notes", enabled: true }, { id: FILES_ID, name: "Files", enabled: true }, { id: "com.acme.tables", name: "Acme Tables", enabled: true }]);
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
const FILES = FILES_ID;
const link = (from: string | undefined, params: Record<string, unknown>, title = "plan.md", view = "main") => ({ intent: "task.link", data: { title, back: { view, params } }, from });
const FILE = () => link(FILES, { path: "docs/plan.md" });
const PAGE = () => link("dev.mini.browser", { url: "https://www.example.com/a?utm_source=x" }, "A page");
const send = async (args: unknown) => { await act(async () => { for (const cb of [...h.commands]) cb(viewParamsCommand(args)); }); await settle(); };
const dialog = () => [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].find((d) => /Add to a/.test(d.textContent ?? ""));
const sheetWork = () => document.querySelector<HTMLElement>('section[aria-label="Linked work"]');
const button = (name: string | RegExp, within: ParentNode = document) => {
  const b = [...within.querySelectorAll<HTMLButtonElement>("button")].find((x) => { const said = x.getAttribute("aria-label") ?? x.textContent?.trim() ?? ""; return typeof name === "string" ? said === name : name.test(said); });
  if (!b) throw new Error(`no button ${name}`);
  return b;
};
/** Sends it and waits for the question: its code is loaded the first time. */
const arrive = async (args: unknown) => { await send(args); await until(() => expect(dialog()).toBeTruthy()); };
const press = async (b: HTMLElement) => { await act(async () => { b.focus(); b.click(); }); await settle(); };
const rows = () => [...(dialog()?.querySelectorAll<HTMLElement>(".dep-opt") ?? [])];
const mineKept = (ctx = SHARED) => readPrivate(h.kv.get(privateKey(ctx)));
const pick = (title: string) => press(rows().find((r) => r.textContent?.includes(title)) as HTMLElement);
const openTask = async (id: string) => { await press(root.querySelector(`[data-task="${id}"]`) as HTMLElement); await until(() => expect(document.querySelector("#ts-notes")).toBeTruthy()); };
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

it("keeps a file for this person alone: not in the room, not in a request, and says so", async () => {
  await mount();
  await arrive(FILE());
  expect(dialog()?.textContent).toContain("plan.md From Files");
  expect(dialog()?.textContent).toContain("Only you will see this link.");
  expect(mineKept()).toEqual([]);
  await pick("Task t1");
  await until(() => expect(sheetWork()?.textContent).toContain("plan.md Files"));
  expect(sheetWork()?.textContent).toContain("Only you");
  expect(count("t1")).toBe("1 linked item");
  expect(mineKept()).toMatchObject([{ task: "t1", app: FILES, title: "plan.md", back: { view: "main", params: { path: "docs/plan.md" } } }]);
  expect(kept()).toEqual([]);
  expect(JSON.stringify(h.request.mock.calls)).not.toContain("plan.md");
  await press(button("Open plan.md in Files"));
  expect(h.openView).toHaveBeenLastCalledWith({ app: FILES, view: "main", params: { path: "docs/plan.md" } });
});

it("shares a page with the team, says that first, and leaves its trackers and picked words out", async () => {
  const asha = await teammate();
  await mount();
  await arrive(link("dev.mini.browser", { url: "https://www.example.com/a?utm_source=x", quote: "some words" }, "A page"));
  expect(dialog()?.textContent).toContain("A page example.com");
  expect(dialog()?.textContent).toContain("Everyone on this board will see its title and address.");
  await pick("Task t1");
  await until(() => expect(sheetWork()?.textContent).toContain("A page Browser · example.com"));
  expect(sheetWork()?.textContent).not.toContain("Only you");
  expect(asha.entries().map((e) => e.value)).toEqual([{ t: "work", v: 1, task: "t1", at: expect.any(Number), from: "browser", title: "A page", back: { url: "https://www.example.com/a" } }]);
  expect(mineKept()).toEqual([]);
  await press(button("Remove A page from this task"));
  expect(sheetWork()?.querySelector('[role="status"]')?.textContent).toContain("Removed “A page”. The page itself has not changed.");
  // The same page sent as a link from anywhere is the same thing.
  await press(button("Undo"));
  await arrive(PAGE());
  expect(rows().find((r) => r.textContent?.includes("Task t1"))?.textContent).toContain("Already on this task");
});

it("lists both kinds together, oldest first, and takes a private one off and puts it back", async () => {
  await seed("t1", NOTE, 5);
  h.kv.set(privateKey(SHARED), { v: 1, links: [
    { task: "t1", at: 9, app: FILES, title: "plan.md", back: { view: "main", params: { path: "docs/plan.md" } } },
    { task: "t1", at: 1, app: "com.acme.tables", title: "Row 4", back: { view: "row", params: { row: 4 } } },
  ] });
  await mount();
  expect(count("t1")).toBe("3 linked items");
  await openTask("t1");
  const names = () => [...(sheetWork()?.querySelectorAll("li .work-t") ?? [])].map((e) => e.textContent);
  await until(() => expect(names()).toEqual(["Row 4 Acme Tables", "Launch notes Notes", "plan.md Files"]));
  await press(button("Open Row 4 in Acme Tables"));
  expect(h.openView).toHaveBeenLastCalledWith({ app: "com.acme.tables", view: "row", params: { row: 4 } });
  await press(button("Remove plan.md from this task"));
  expect(sheetWork()?.querySelector('[role="status"]')?.textContent).toContain("Removed “plan.md”. It is still in Files.");
  expect([mineKept().map((l) => l.title), kept().length, count("t1")]).toEqual([["Row 4"], 1, "2 linked items"]);
  expect(document.activeElement).toBe(button("Undo"));
  await press(button("Undo"));
  expect(names()).toEqual(["Row 4 Acme Tables", "Launch notes Notes", "plan.md Files"]);
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Open plan.md in Files");
});

it("does not put a private thing's name on a new team task, and says who sees what", async () => {
  await mount();
  await arrive(FILE());
  await press(button("Make a new task"));
  expect(dialog()?.querySelector<HTMLInputElement>("#aw-title")?.value).toBe("");
  expect(dialog()?.textContent).toContain("Everyone on this board will see the task, but not the link.");
  await type(dialog()?.querySelector("#aw-title") as HTMLInputElement, "Check the plan");
  await press(button("Make task and add"));
  await until(() => expect(mineKept()).toMatchObject([{ task: "new3" }]));
  expect(JSON.stringify(h.request.mock.calls)).not.toContain("plan.md");
});

it("lets a viewer keep a link of their own, but not share a page or make a task", async () => {
  write = false;
  h.collab = device(net, teamScope(ANA, "viewer"));
  await seed("t1", NOTE, 1);
  await mount();
  await send(PAGE());
  expect([dialog(), h.toast.mock.calls.at(-1)]).toEqual([undefined, ["You can view this board but not add anything to its tasks."]]);
  await arrive(FILE());
  expect(() => button("Make a new task")).toThrow();
  await pick("Task t1");
  await until(() => expect(sheetWork()?.textContent).toContain("plan.md Files"));
  // Their own comes off; the team's does not.
  expect([...(sheetWork()?.querySelectorAll("button") ?? [])].map((b) => b.getAttribute("aria-label"))).toEqual(["Open Launch notes in Notes", "Open plan.md in Files", "Remove plan.md from this task"]);
});

it("goes by the app Mini names, never by the data, and refuses in words what it cannot read", async () => {
  await mount();
  await send({ ...link("com.acme.tables", { conversationId: "c1" }, "Row 4"), data: { title: "Row 4", app: "dev.mini.notes", from: "Notes", back: { view: "main", params: { row: 4 }, app: "dev.mini.agent" } } });
  await until(() => expect(dialog()?.textContent).toContain("Row 4 From Acme Tables"));
  await press(button("Cancel"));
  for (const bad of [link(undefined, { path: "a" }), link(FILES, { path: "../a" }), link("dev.mini.agent", { conversationId: "c1", prompt: "x", send: true }), { intent: "task.link", from: FILES }]) {
    h.toastError.mockClear();
    await send(bad);
    expect(h.toastError.mock.calls).toEqual([["Board could not read what was sent, so nothing was added. Try again from the app you came from."]]);
  }
  expect(dialog()).toBeUndefined();
});

it("asks once for what the view was opened with, also when the board opens anew in the same window", async () => {
  h.params = FILE();
  await mount();
  await until(() => expect(dialog()).toBeTruthy());
  await act(() => render(null, root));
  await mount();
  expect(dialog()).toBeUndefined();
  // Sent again it is a new press.
  await arrive(FILE());
});

it("shows nothing of another account's or another project's links", async () => {
  const links = [{ task: "t1", at: 1, app: FILES, title: "plan.md", back: { view: "main", params: { path: "docs/plan.md" } } }];
  h.kv.set(privateKey({ ...SHARED, account: "other" }), { v: 1, links }); h.kv.set(privateKey({ ...SHARED, project: "acct/prj_2" }), { v: 1, links });
  await mount();
  expect(count("t1")).toBeNull();
});

it("says when a link could not be kept, and keeps the question open", async () => {
  await mount();
  await arrive(FILE());
  const set = h.kv.set;
  h.kv.set = (() => { throw new Error("disk"); }) as typeof set;
  try { await pick("Task t1"); } finally { h.kv.set = set; }
  expect(dialog()?.querySelector('[role="alert"]')?.textContent).toContain("This could not be saved on this device. Try again.");
  await pick("Task t1");
  await until(() => expect(mineKept()).toHaveLength(1));
});

it("on a personal board says nothing about who sees it, and a deleted task comes back with its links", async () => {
  const ctx = { workspace: "local" } as Ctx;
  h.collab = device(net, mineScope());
  await act(async () => render(<Board ctx={ctx} />, root)); await settle(20);
  await arrive(FILE());
  expect(dialog()?.textContent).not.toMatch(/Only you|Everyone/);
  await press(button("Make a new task"));
  expect(dialog()?.querySelector<HTMLInputElement>("#aw-title")?.value).toBe("plan.md");
  await press(button("Make task and add"));
  await until(() => expect(sheetWork()?.textContent).toContain("plan.md Files"));
  expect(sheetWork()?.textContent).not.toContain("Only you");
  expect(mineKept(ctx)).toHaveLength(1);
  await press(button(/^Delete/));
  await press([...document.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button, [role="dialog"] button')].filter((b) => /^Delete/.test(b.textContent ?? "")).at(-1) as HTMLElement);
  await until(() => expect(mineKept(ctx)).toEqual([]));
  await press(document.querySelector<HTMLButtonElement>(".tb-undo button") as HTMLElement); await settle();
  await until(() => expect(mineKept(ctx)).toHaveLength(1));
  await until(() => expect(document.querySelector(".tb-cols")?.textContent).toContain("1 linked"));
  expect(h.request).not.toHaveBeenCalled();
});

it("keeps an event sent from Schedule for this person alone, Only me or not: never in the board's room or in a request", async () => {
  const asha = await teammate(), EVENT = () => link("dev.mini.schedule", { eventId: "e1", day: "2026-12-28" }, "Dentist");
  await mount();
  await arrive(EVENT());
  expect(dialog()?.textContent).toContain("Only you will see this link.");
  await pick("Task t1");
  await until(() => expect(sheetWork()?.textContent).toContain("Dentist Schedule"));
  expect(sheetWork()?.textContent).toContain("Only you");
  expect(mineKept()).toMatchObject([{ task: "t1", app: "dev.mini.schedule", title: "Dentist" }]);
  // Nor when it goes on a task that is made for it: its name is not even offered as the title.
  await arrive(EVENT());
  await press(button("Make a new task"));
  expect(dialog()?.querySelector<HTMLInputElement>("#aw-title")?.value).toBe("");
  expect([asha.entries(), kept()]).toEqual([[], []]);
  expect(JSON.stringify(h.request.mock.calls)).not.toMatch(/Dentist|"e1"/);
});

it("shows an event that is there both ways once, as the shared one, and does not add a second", async () => {
  await seed("t1", { from: "schedule", title: "Design review", back: { eventId: "e1", day: "2026-12-28" } }, 5);
  h.kv.set(privateKey(SHARED), { v: 1, links: [{ task: "t1", at: 1, app: "dev.mini.schedule", title: "Design review", back: { view: "main", params: { eventId: "e1", day: "2026-12-29" } } }] });
  await mount();
  expect(count("t1")).toBe("1 linked item");
  await openTask("t1");
  await until(() => expect([...(sheetWork()?.querySelectorAll("li") ?? [])].map((e) => e.querySelector(".work-t")?.textContent)).toEqual(["Design review Schedule"]));
  expect(sheetWork()?.textContent).not.toContain("Only you");
  await arrive(link("dev.mini.schedule", { eventId: "e1", day: "2026-12-30" }, "Design review"));
  await pick("Task t1");
  expect(dialog()?.textContent).toContain("Already on this task: Task t1");
  expect([mineKept().length, kept().length]).toEqual([1, 1]);
});

it("shares an event that Schedule itself put forward as one everyone here sees, and says so first", async () => {
  await teammate();
  await mount();
  const back = { eventId: "e1", day: "2026-12-28" };
  await arrive({ addWork: { v: 1, id: "abcdefgh12345678", at: Date.now(), from: "schedule", title: "Design review", back } });
  expect(dialog()?.textContent).toContain("Everyone on this board will see its title and when it is.");
  await pick("Task t1");
  await until(() => expect(kept()).toMatchObject([{ task: "t1", from: "schedule", title: "Design review", back }]));
  expect(mineKept()).toEqual([]);
});
