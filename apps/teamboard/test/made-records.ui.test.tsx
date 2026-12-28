// @vitest-environment happy-dom
// A shared record of a made app on the real board with real rooms: added from its app, found from a task, shown as it stands now, and
// what someone who may only look, a full room of links and an app that is gone see of it.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { viewParamsCommand } from "@mini/types/viewParams";
import { moment } from "./freshAsks";
import type { Ctx, Task } from "../src/core";
import { linkOf, stored, type Work } from "../src/linkedWork";
import { privateKey, readPrivate } from "../src/privateWork";
import { device, teamNet, teamScope } from "./team";

const h = vi.hoisted(() => ({
  request: vi.fn(), apps: vi.fn(), collab: undefined as unknown, kv: new Map<string, unknown>(), commands: new Set<(c: unknown) => void>(), toast: vi.fn(), toastError: vi.fn(), openView: vi.fn(), invoke: vi.fn(), cap: vi.fn(),
}));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  view: { id: "main", params: undefined }, context: { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" }, settings: {},
  get collab() { return h.collab; },
  kv: { get: async (k: string) => h.kv.get(k), set: async (k: string, v: unknown) => { h.kv.set(k, structuredClone(v)); }, delete: async (k: string) => { h.kv.delete(k); } },
  call: async () => ({}), cap: h.cap, invoke: h.invoke, ui: { toast: h.toast, toastError: h.toastError, openView: h.openView, setTitle() {} },
  on: (name: string, cb: (c: unknown) => void) => { if (name !== "command") return () => {}; h.commands.add(cb); return () => { h.commands.delete(cb); }; },
  onActive: () => () => {}, activeInterval: () => () => {}, portal: { request: h.request }, request: h.apps,
} }));
vi.mock("../src/live", async (original) => ({ ...(await original<object>()), useLiveSync: () => false }));
vi.mock("../src/sidebar", () => ({ syncSidebar: vi.fn(async () => {}), onSidebarActivate: () => () => {} }));

import { Board } from "../src/Board";
import { useRecords } from "../src/useRecords";

const ANA = { id: "ana", name: "Ana" }, ASHA = { id: "asha", name: "Asha" };
const CTX: Ctx = { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" };
const task = (id: string, o: Partial<Task> = {}): Task => ({
  id, title: `Task ${id}`, order: 0, boardId: "b1", workspaceId: "ws_1", projectId: "prj_1", column: "todo", notes: "", assignee: null, assigneeLabel: null, due: null, labels: [], fields: {},
  createdBy: { id: "u1", name: "Teammate" }, via: null, createdAt: 1, updatedAt: 10, commentCount: 0, ...o,
});
const KEY = "record:leads:r1", OPEN = { app: "local.leads", view: "main", params: { sharedItem: KEY } };
const LEAD: Work = { from: "made", title: "Acme", back: { app: "local.leads", key: KEY } };
const NOTE: Work = { from: "notes", title: "Launch notes", back: { noteId: "n1" } };
let tasks: Task[] = [], write = true, net = teamNet(), sent = 0;
/** What Leads answers: its records by key, or nothing at all. */
let leads: Record<string, { title: string; state?: string }> | null = {}, live = true, closed = false;
const root = document.body.appendChild(document.createElement("div")), rooms: { close(): void; update(k: string, v: unknown): Promise<unknown> }[] = [];

beforeEach(() => {
  tasks = [task("t1"), task("t2", { updatedAt: 20 })]; write = true; net = teamNet(); leads = { [KEY]: { title: "Acme", state: "Talking" } }; live = true; closed = false;
  h.kv.clear(); h.collab = device(net, teamScope(ANA));
  h.apps.mockResolvedValue([{ id: "dev.mini.notes", name: "Notes", enabled: true }, { id: "local.leads", name: "Leads", enabled: true }]);
  h.cap.mockImplementation(async (cap: string, op: string) => (cap === "actions.invoke" && op === "list" ? { actions: leads ? [{ id: "local.leads.linked.items.v1", appId: "local.leads", appName: "Leads", sideEffect: "none", handler: "worker" }] : [] } : {}));
  h.invoke.mockImplementation(async (_id: string, input: { keys?: string[]; query?: string }) => ({ status: "ok", output: { live, ...(closed ? { closed } : {}), items: Object.entries(leads ?? {})
    .filter(([key, r]) => input.keys?.includes(key) ?? r.title.toLowerCase().includes(String(input.query)))
    .map(([key, r]) => ({ key, title: r.title, kind: "Lead", ...(r.state ? { state: { label: r.state, tone: "progress" } } : {}) })) } }));
  h.request.mockImplementation(async (_a: string, method: string, path: string, body?: Partial<Task>) => {
    if (method === "GET" && path.endsWith("/board")) return {
      board: { id: "b1", orgId: "org_1", workspaceId: "ws_1", projectId: "prj_1", workspace: { id: "ws_1", name: "Team" }, project: { id: "prj_1", name: "Launch" }, onboarded: true, fields: [], columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }] },
      tasks, people: [ANA, ASHA].map((p) => ({ ...p, email: `${p.id}@x.test`, role: "member" })), can: { write, delete: write, columns: false },
    };
    if (method === "GET" && path.replace(/^\//, "") === "me") return { user: ANA };
    if (method === "POST" && path.endsWith("/tasks") && body) { const made = task(`new${tasks.length}`, { ...body, createdBy: ANA }); tasks = [...tasks, made]; return { task: made }; }
    const one = /(?:^|\/)tasks\/([^/]+)$/.exec(path)?.[1], at = tasks.find((t) => t.id === one);
    if (method === "GET" && at) return { task: at, comments: [] };
    if (path.endsWith("/comments")) return { comments: [] };
    return path.includes("/milestones") ? { milestones: [] } : {};
  });
});
afterEach(async () => { for (const r of rooms.splice(0)) r.close(); await act(() => render(null, root)); for (const f of [h.request, h.apps, h.toast, h.toastError, h.openView, h.invoke, h.cap]) f.mockReset(); });

const settle = async (n = 10) => { for (let i = 0; i < n; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const until = (check: () => void) => vi.waitFor(async () => { await settle(1); check(); }, { timeout: 3500 });
const mount = async () => { await act(async () => render(<Board ctx={CTX} />, root)); await until(() => expect(root.querySelector("[data-task]")).toBeTruthy()); await settle(); };
/** As Mini's window opens the Board with a record (ui/shell/src/state/recordBoard.ts). */
const arrive = async (o: Record<string, unknown> = {}) => {
  const id = `abcdefgh1234${String(++sent).padStart(4, "0")}`;
  await act(async () => { for (const cb of [...h.commands]) cb(viewParamsCommand({ addWork: { v: 1, id, at: Date.now(), ...LEAD, ...o } })); });
  await settle();
};
const dialog = (title: RegExp) => [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].find((d) => title.test(d.textContent ?? ""));
const button = (name: string | RegExp, within: ParentNode = document) => {
  const b = [...within.querySelectorAll<HTMLButtonElement>("button")].find((x) => { const said = x.getAttribute("aria-label") ?? x.textContent?.trim() ?? ""; return typeof name === "string" ? said === name : name.test(said); });
  if (!b) throw new Error(`no button ${name}`);
  return b;
};
const has = (name: string) => { try { button(name); return true; } catch { return false; } };
const press = async (b: HTMLElement) => { await act(async () => { b.focus(); b.click(); }); await settle(); };
const openTask = async (id: string) => { await press(root.querySelector(`[data-task="${id}"]`) as HTMLElement); await until(() => expect(document.querySelector("#ts-notes")).toBeTruthy()); };
const work = () => document.querySelector<HTMLElement>('section[aria-label="Linked work"]');
const names = () => [...(work()?.querySelectorAll("li .work-t") ?? [])].map((e) => e.textContent);
const kept = () => Object.values(net.stored("board.work"));
const seed = async (id: string, w: Work, at: number) => {
  const link = linkOf(id, w, at), room = await device(net, teamScope(ASHA)).room("board.work");
  rooms.push(room);
  if (!link) throw new Error("no link");
  await room.update(link.key, stored(link));
  return link;
};

it("makes a task of a record that was sent, keeps it for everyone, and shows on it how the record stands", async () => {
  await mount(); await arrive();
  await until(() => expect(dialog(/Add to a task/)?.textContent).toContain("Acme From Leads"));
  expect(dialog(/Add to a task/)?.textContent).not.toContain("Only you");
  await press(button("Make a new task"));
  expect(document.querySelector<HTMLInputElement>("#aw-title")?.value).toBe("Acme");
  await press(button("Make task and add"));
  await until(() => expect(names()).toEqual(["Acme Talking · Leads"]));
  expect(kept()).toEqual([{ t: "work", v: 1, task: "new2", at: expect.any(Number), ...LEAD }]);
  await press(button("Open Acme in Leads"));
  expect(h.openView).toHaveBeenLastCalledWith(OPEN);
});

it("leads to the task a record is on already, and asks nothing", async () => {
  await seed("t1", LEAD, 5);
  await mount(); await arrive();
  await until(() => expect(h.toast).toHaveBeenCalledWith("“Acme” is on “Task t1” already"));
  expect(dialog(/Add to a/)).toBeUndefined();
  await until(() => expect(names()).toEqual(["Acme Talking · Leads"]));
  expect(kept()).toHaveLength(1);
});

it("offers the task a teammate just put it on, instead of a second one, and still makes another when asked", async () => {
  await mount(); await arrive();
  await until(() => expect(dialog(/Add to a task/)).toBeTruthy());
  await press(button("Make a new task"));
  await seed("t1", LEAD, 5);
  await until(() => expect(dialog(/Add to a new task/)?.textContent).toContain("It was put on a task here just now: “Task t1”."));
  expect(has("Make another task")).toBe(true);
  await press(button("Open the task"));
  expect(dialog(/Add to a/)).toBeUndefined();
  await until(() => expect(names()).toEqual(["Acme Talking · Leads"]));
  expect(kept()).toHaveLength(1);
});

it("says that a record is not for this person, never that it is gone, and offers no way to it", async () => {
  await seed("t1", { ...LEAD, title: "A lead" }, 5); leads = {}; live = false; closed = true;
  await mount(); await openTask("t1");
  await until(() => expect(names()).toEqual(["A lead You can't see it in Leads"]));
  expect(has("Open A lead in Leads")).toBe(false);
});

it("shows a record by the name it has now beside other links, says when it is gone, and keeps the task and the other links", async () => {
  await seed("t1", NOTE, 4); await seed("t1", LEAD, 5);
  // One of a kind this Mini does not know, as an older one meets a record: it is not shown and never touched.
  const newer = { t: "work", v: 1, task: "t1", at: 6, from: "later", title: "Newer", back: { x: "1" } };
  await rooms[0]?.update("w:t1:00112233aabbccdd", newer);
  leads = { [KEY]: { title: "Acme Ltd", state: "Won" } };
  await mount(); await openTask("t1");
  await until(() => expect(names()).toEqual(["Launch notes Notes", "Acme Ltd Won · Leads"]));
  await act(async () => render(null, root)); leads = {};
  await mount(); await openTask("t1");
  await until(() => expect(names()).toEqual(["Launch notes Notes", "Acme No longer in Leads"]));
  expect(has("Open Acme in Leads")).toBe(false);
  await press(button("Remove Acme from this task"));
  expect(work()?.querySelector('[role="status"]')?.textContent).toContain("Removed “Acme”.");
  expect(work()?.querySelector('[role="status"]')?.textContent).not.toContain("still in");
  expect(names()).toEqual(["Launch notes Notes"]);
  await act(async () => render(null, root));
  expect(net.stored("board.work")["w:t1:00112233aabbccdd"]).toEqual(newer);
});

it("shows it as it was added while its app does not say, or only from a copy, and says why it does not open once the app is gone", async () => {
  await seed("t1", LEAD, 5); live = false; leads = {};
  await mount(); await openTask("t1");
  await until(() => expect(h.invoke).toHaveBeenCalled());
  expect(names()).toEqual(["Acme Leads"]);
  await act(async () => render(null, root)); leads = null; h.invoke.mockClear(); moment();
  h.apps.mockResolvedValue([{ id: "dev.mini.notes", name: "Notes", enabled: true }]);
  await mount(); await openTask("t1");
  expect(h.invoke).not.toHaveBeenCalled();
  await press(button(/^Open Acme in Leads/));
  expect(work()?.textContent).toContain("is not installed here. Install it from the Library, then try again.");
  expect(h.openView).not.toHaveBeenCalled();
});

it("asks again a moment after the open task was moved, for the record follows it", async () => {
  const link = linkOf("t1", LEAD, 5);
  if (!link) throw new Error("no link");
  const links = [link];
  const Said = ({ column }: { column: string }) => { const r = useRecords({ id: "t1", column }, links).get(link.key); return <p>{r && typeof r !== "string" ? r.stands : ""}</p>; };
  await act(async () => render(<Said column="todo" />, root));
  await until(() => expect(root.textContent).toBe("Talking"));
  leads = { [KEY]: { title: "Acme", state: "Won" } };
  await settle();
  expect(root.textContent).toBe("Talking");
  await act(async () => render(<Said column="done" />, root));
  await until(() => expect(root.textContent).toBe("Won"));
  expect(h.invoke).toHaveBeenCalledTimes(2);
});

it("finds a record from a task and links it; someone who may only look keeps it to themselves", async () => {
  await mount(); await openTask("t1");
  await press(button("Link something…"));
  await until(() => expect(document.querySelector(".work-found")).toBeTruthy());
  const type = async () => { const f = [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].find((d) => d.querySelector(".work-found"))?.querySelector("input") as HTMLInputElement; await act(async () => { f.value = "acme"; f.dispatchEvent(new InputEvent("input", { bubbles: true })); }); };
  const row = () => document.querySelector<HTMLElement>(".work-found .dep-opt");
  await type();
  await until(() => expect(row()?.textContent).toContain("Acme Leads · Talking"));
  expect(row()?.textContent).not.toContain("Only you");
  await press(row() as HTMLElement);
  await until(() => expect(kept()).toEqual([{ t: "work", v: 1, task: "t1", at: expect.any(Number), ...LEAD }]));
  await act(async () => render(null, root)); net = teamNet(); h.collab = device(net, teamScope(ANA)); write = false;
  await mount(); await openTask("t1"); await press(button("Link something…"));
  await until(() => expect(document.querySelector(".work-found")).toBeTruthy());
  await type();
  await until(() => expect(row()?.textContent).toContain("Only you"));
  await press(row() as HTMLElement);
  await until(() => expect(readPrivate(h.kv.get(privateKey(CTX)))).toMatchObject([{ task: "t1", app: "local.leads", back: { params: { sharedItem: KEY } } }]));
  expect(kept()).toEqual([]);
  await until(() => expect(names()).toEqual(["Acme Talking · Leads"]));
});

it("tells someone who may only look that they can not add it, and shows them what is there", async () => {
  await seed("t1", LEAD, 5); write = false;
  await mount(); await arrive();
  expect(h.toast).toHaveBeenCalledWith("You can view this board but not add anything to its tasks.");
  expect(dialog(/Add to a/)).toBeUndefined();
  await openTask("t1");
  await until(() => expect(names()).toEqual(["Acme Talking · Leads"]));
  expect(has("Open Acme in Leads")).toBe(true); expect(has("Remove Acme from this task")).toBe(false);
});
