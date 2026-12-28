// @vitest-environment happy-dom
// Automatic steps on the real shared board with real rooms: what somebody does here starts them once, they start nothing themselves, and
// what they did can be put back. The window is Ana's; Bo has a device of his own.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { dayString, type Ctx, type Task } from "../src/core";
import { claimId, type Entry, type RanEntry, type StepBody, type StepEntry } from "../src/autoStep";
import { addDays } from "../src/plan";
import { device, mineScope, teamNet, teamScope } from "./team";

const h = vi.hoisted(() => ({ request: vi.fn(), collab: undefined as unknown, toast: vi.fn(), toastError: vi.fn(), command: new Set<(c: unknown) => void>(), kv: new Map<string, unknown>(), context: {} as Record<string, unknown> }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  view: { id: "main" }, get context() { return h.context; }, settings: {},
  get collab() { return h.collab; },
  kv: { get: async (k: string) => structuredClone(h.kv.get(k)), set: async (k: string, v: unknown) => { h.kv.set(k, structuredClone(v)); }, delete: async (k: string) => { h.kv.delete(k); }, list: async () => [...h.kv.keys()] }, call: async () => ({}), cap: async () => { throw Object.assign(new Error("no"), { code: "unsupported" }); },
  ui: { toast: h.toast, toastError: h.toastError, openView() {}, setTitle() {} },
  on: (name: string, cb: (c: unknown) => void) => { if (name === "command") h.command.add(cb); return () => { h.command.delete(cb); }; },
  onActive: () => () => {}, activeInterval: () => () => {}, portal: { request: h.request }, request: async () => ({}),
} }));
vi.mock("../src/live", async (original) => ({ ...(await original<object>()), useLiveSync: () => false }));
vi.mock("../src/sidebar", () => ({ syncSidebar: vi.fn(async () => {}), onSidebarActivate: () => () => {} }));
import { Board } from "../src/Board";

const ANA = { id: "ana", name: "Ana" }, BO = { id: "bo", name: "Bo" }, ROOM = "board.steps", today = dayString(new Date());
const SHARED: Ctx = { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" };
const root = document.body.appendChild(document.createElement("div"));
const must = <T,>(v: T | null | undefined, what = "it"): T => { if (v == null) throw new Error(`${what} is not there`); return v; };
let net = teamNet(), canWrite = true, tasks: Task[] = [], clock = 100, patches: { id: string; body: Record<string, unknown> }[] = [], comments: { id: string; body: string }[] = [];
const task = (id: string, o: Partial<Task> = {}): Task => ({ id, title: `Task ${id}`, order: 1, boardId: "b1", workspaceId: "ws_1", projectId: "prj_1", column: "todo", notes: "", assignee: null, assigneeLabel: null, due: null, labels: [], fields: {},
  createdBy: ANA, via: null, createdAt: 1, updatedAt: 10, commentCount: 0, ...o });

beforeEach(() => {
  net = teamNet(); canWrite = true; clock = 100; patches = []; comments = []; h.kv.clear(); h.command.clear();
  h.context = { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" };
  h.collab = device(net, teamScope(ANA));
  tasks = [task("a"), task("b", { order: 2 }), task("c", { column: "doing" })];
  h.request.mockImplementation(async (_a: string, method: string, path: string, body?: Record<string, unknown>) => {
    const id = /tasks\/([^/?]+)/.exec(path)?.[1], sent = body ?? {};
    if (method === "GET" && path.endsWith("/board")) return { board: { id: "b1", orgId: "org_1", workspaceId: "ws_1", projectId: "prj_1", workspace: { id: "ws_1", name: "Team" }, project: { id: "prj_1", name: "Launch" }, onboarded: true, fields: [],
      columns: [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }] }, tasks: structuredClone(tasks), people: [ANA, BO].map((p) => ({ ...p, email: `${p.id}@x.test`, role: "member" })), can: { write: canWrite, columns: false } };
    if (method === "GET" && path.replace(/^\//, "") === "me") return { user: ANA };
    if ((method === "PATCH" || (method === "POST" && path.endsWith("/move"))) && id) {
      const { base: _b, index: _i, workflowRevision: _w, assignee, ...rest } = sent as { base?: unknown; index?: number; workflowRevision?: string; assignee?: string | null };
      patches.push({ id, body: { ...rest, ...(assignee === undefined ? {} : { assignee }) } });
      const next = { ...must(tasks.find((t) => t.id === id)), ...rest, ...(assignee === undefined ? {} : { assignee, assigneeLabel: [ANA, BO].find((p) => `user:${p.id}` === assignee)?.name ?? null }), updatedAt: ++clock } as Task;
      tasks = tasks.map((t) => (t.id === id ? next : t));
      return { task: structuredClone(next) };
    }
    if (method === "POST" && path.endsWith("/comments") && id) { comments.push({ id, body: String(sent.body) }); return { comment: { id: `c${++clock}`, taskId: id, body: sent.body, author: ANA, createdAt: clock } }; }
    if (method === "POST" && path.endsWith("/tasks")) { const made = task(`n${++clock}`, { ...(sent as Partial<Task>), order: 9, updatedAt: clock }); tasks.push(made); return { task: structuredClone(made) }; }
    return path.includes("/milestones") ? { milestones: [] } : {};
  });
});
const open: { close(): void }[] = [];
afterEach(async () => { for (const r of open.splice(0)) r.close(); await act(() => render(null, root)); vi.clearAllMocks(); });

const settle = async (n = 12) => { for (let i = 0; i < n; i++) await act(async () => { await new Promise((r) => setTimeout(r, 2)); }); };
const mount = async (ctx = SHARED) => { await act(async () => render(<Board ctx={ctx} />, root)); await vi.waitFor(() => expect(root.querySelector(".tb-cols .col")).toBeTruthy()); await settle(); };
const press = async (el: Element | null | undefined, what?: string) => { const n = must(el, what) as HTMLElement; await act(async () => { n.focus(); n.click(); }); await settle(); };
const button = (words: string) => [...document.querySelectorAll<HTMLElement>("button, [role='menuitem']")].find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim().startsWith(words));
const choose = async (label: string, value: string) => { const el = must(document.querySelector<HTMLSelectElement>(`[role="dialog"] select[aria-label="${label}"]`), label); await act(async () => { el.value = value; el.dispatchEvent(new Event("change", { bubbles: true })); }); await settle(3); };
const type = async (label: string, value: string) => { const el = must(document.querySelector<HTMLInputElement>(`[role="dialog"] input[aria-label="${label}"]`), label); await act(async () => { el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); }); await settle(3); };
const dialog = () => document.querySelector('[role="dialog"]')?.textContent ?? "";
const panel = async () => { await press(button("More"), "More"); if (!button("Automatic steps")) await press(button("Set up this board"), "Set up this board"); await press(button("Automatic steps"), "Automatic steps"); await vi.waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeTruthy()); await settle(); };
const bos = async () => { const r = await device(net, teamScope(BO)).room<Entry>(ROOM); open.push(r); return r; };
const keep = async (id: string, body: StepBody, o: Partial<StepEntry> = {}) => { const r = await bos(); await act(async () => { await r.update(`step.${id}`, { t: "step", v: 1, on: true, since: 1, day: addDays(today, -30), by: BO, at: 5, ...body, ...o }); }); await settle(); };
const kept = (t: Entry["t"]) => Object.values(net.stored(ROOM) as Record<string, Entry>).filter((e) => e.t === t);
const ran = () => kept("ran") as RanEntry[];
const move = async (id: string, to: "ArrowRight" | "ArrowLeft" = "ArrowRight") => { const card = must(root.querySelector<HTMLElement>(`[data-task="${id}"]`), id); await act(async () => { card.focus(); card.dispatchEvent(new KeyboardEvent("keydown", { key: to, altKey: true, bubbles: true, cancelable: true })); }); await settle(); };
const now = (id: string) => must(tasks.find((t) => t.id === id));

it("does the next step once a task is moved here, in one save, and starts nothing by itself", async () => {
  await mount();
  await keep("start", { when: { k: "moved", to: "doing", name: "Doing" }, acts: [{ k: "assign", to: "doer", name: "" }, { k: "label", label: "Started" }] });
  await keep("after", { when: { k: "label", label: "Started" }, acts: [{ k: "move", to: "done", name: "Done" }] });
  await move("a");
  await vi.waitFor(() => expect(ran()).toHaveLength(1)); await settle();
  expect(patches.map((p) => p.body)).toEqual([{ column: "doing" }, { assignee: "user:ana", labels: ["Started"] }]);
  expect(now("a")).toMatchObject({ column: "doing", assignee: "user:ana", labels: ["Started"] });
  expect(ran()).toMatchObject([{ step: "step.start", task: "a", did: ["given to Ana", "label “Started” added"], end: "done", by: ANA }]);
  expect(h.toast).toHaveBeenCalledWith("Automatic step: given to Ana, label “Started” added. “Task a”", "Undo");
  // Bo's window saw all of it and did nothing.
  expect(h.toastError).not.toHaveBeenCalled();
});

it("puts it back from the message, and from History only while it is still so", async () => {
  await mount();
  await keep("start", { when: { k: "moved", to: "doing", name: "Doing" }, acts: [{ k: "due", days: 2 }] });
  await move("a");
  await vi.waitFor(() => expect(now("a").due).toBe(addDays(today, 2))); await settle();
  await act(async () => { for (const cb of [...h.command]) cb({ name: "toast.action", args: { action: "Undo" } }); });
  await vi.waitFor(() => expect(ran()[0]?.end).toBe("back")); await settle();
  expect(now("a")).toMatchObject({ column: "doing", due: null });
  await move("b");
  await vi.waitFor(() => expect(now("b").due).toBe(addDays(today, 2))); await settle();
  await panel(); await press(button("History"));
  expect(dialog()).toContain("Put back");
  await press(button("Undo for Task b"));
  await vi.waitFor(() => expect(now("b").due).toBeNull()); await settle();
  expect(button("Undo for Task b")).toBeUndefined();
});

it("does a date once, however many have the board open, and tells whoever has the task", async () => {
  tasks = [task("late", { due: addDays(today, -2), assignee: "user:bo", assigneeLabel: "Bo" }), task("mine", { due: addDays(today, -1) })];
  await keep("late", { when: { k: "over" }, acts: [{ k: "label", label: "Late" }, { k: "tell", to: "holder", name: "", text: "" }] });
  const other = await bos();
  await act(async () => { await other.update(claimId("step.late", "mine", addDays(today, -1)), { t: "claim", v: 1, day: addDays(today, -1), at: 1 }, { ifSeq: 0 }); });
  await mount();
  await vi.waitFor(() => expect(ran()).toHaveLength(1), { timeout: 4_000 }); await settle(30);
  expect([now("late").labels, now("mine").labels]).toEqual([["Late"], []]);
  expect(comments).toEqual([{ id: "late", body: "@{bo} This task is past its date." }]);
  expect(kept("claim")).toHaveLength(2);
});

it("says why a step could not finish instead of forcing it", async () => {
  tasks = [task("a", { blocked: true, blockedBy: [{ id: "z", title: "Contract", done: false }] } as Partial<Task>)];
  await mount();
  await keep("goes", { when: { k: "label", label: "Go" }, acts: [{ k: "move", to: "done", name: "Done" }] });
  tasks = tasks.map((t) => ({ ...t, labels: ["Go"], updatedAt: ++clock }));
  await press(button("More")); await press(button("Refresh board"));
  await panel(); await press(button("More for: When a task gets the label"), "more"); await press(button("Do it now"), "Do it now");
  expect(dialog()).toContain("1 task is like this right now.");
  await press(button("Do it for 1 task"));
  await vi.waitFor(() => expect(ran()).toHaveLength(1)); await settle();
  expect(now("a").column).toBe("todo");
  expect(ran()[0]).toMatchObject({ end: "not", did: [] });
  expect(ran()[0]?.why).toContain("Contract");
});

it("writes one as a sentence, shows what it would do, and leaves the tasks there are alone", async () => {
  await mount(); await panel();
  expect(dialog()).toContain("No automatic steps yet");
  await press(button("Start with an empty one"));
  expect(dialog()).toContain("Choose something for it to do.");
  await choose("What starts it", "moved"); await choose("Which column starts it", "doing");
  await choose("What it does", "label"); expect(dialog()).toContain("Name the label to add or take off.");
  await type("Label to add", "Started");
  expect(dialog()).toContain("When a task comes to Doing, add the label “Started”.");
  expect(dialog()).toContain("1 task is like this right now.");
  await press(button("Switch it on"));
  expect(kept("step")).toMatchObject([{ on: true, by: ANA, day: today, when: { k: "moved", to: "doing" }, acts: [{ k: "label", label: "Started" }] }]);
  expect([patches, now("c").labels]).toEqual([[], []]);
  await press(document.querySelector('[role="switch"]'));
  expect(kept("step")).toMatchObject([{ on: false }]);
  await press(button("Close")); await move("a"); await settle(20);
  expect(patches.map((p) => p.body)).toEqual([{ column: "doing" }]);
});

it("deletes one with an undo, and offers a ready-made one until it is there", async () => {
  await mount(); await panel();
  await press(button("Mark what is late")); await press(button("Switch it on"));
  expect(kept("step")).toHaveLength(1);
  await press(button("New step")); expect(button("Mark what is late")).toBeUndefined(); expect(button("Urgent means today")).toBeTruthy(); await press(button("Back"));
  await press(button("More for: When a task is past its date")); await press(button("Delete"));
  expect(kept("step")).toHaveLength(0);
  await act(async () => { for (const cb of [...h.command]) cb({ name: "toast.action", args: { action: "Undo" } }); }); await settle();
  expect(kept("step")).toHaveLength(1);
});

it("lets whoever can only view the board read them, and change nothing", async () => {
  canWrite = false; h.collab = device(net, teamScope(ANA, "viewer"));
  await keep("late", { when: { k: "over" }, acts: [{ k: "label", label: "Late" }] });
  await mount(); await panel();
  expect(dialog()).toContain("When a task is past its date, add the label “Late”.");
  expect([document.querySelector('[role="switch"]'), button("New step"), button("More for:")]).toEqual([null, undefined, undefined]);
});

it("works on a personal board, without anything about other people", async () => {
  h.context = { account: null, org: null, workspace: "local", project: null };
  h.collab = device(net, mineScope());
  await mount({ account: null, org: null, workspace: "local", project: null } as unknown as Ctx); await panel();
  await press(button("Every new task gets a date")); 
  expect([...document.querySelectorAll('[role="dialog"] option')].some((o) => /given to|give it to|^tell/.test(o.textContent ?? ""))).toBe(false);
  await press(button("Switch it on")); await press(button("Close"));
  await press(button("New task")); const box = must(root.querySelector<HTMLInputElement>('.col input[type="text"], .col textarea, .col input'), "the new task's box");
  await act(async () => { box.value = "Buy paint"; box.dispatchEvent(new Event("input", { bubbles: true })); }); await press(button("Add task"));
  await vi.waitFor(() => expect(h.toast.mock.calls.some(([t]) => String(t).startsWith("Automatic step: due"))).toBe(true)); 
});
