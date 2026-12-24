// @vitest-environment happy-dom
// A task typed in one line, on an organisation board: what the line named is sent with the task, people are picked by keyboard,
// a chip's x puts its words back, and Q opens the small box over any view and keeps an unfinished line.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { FieldDef, Task } from "../src/core";

const h = vi.hoisted(() => ({ request: vi.fn(), toast: vi.fn(), toastError: vi.fn(), kv: new Map<string, unknown>() }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  view: { id: "main" }, context: { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" }, settings: {},
  kv: { get: async (k: string) => h.kv.get(k), set: async (k: string, v: unknown) => { h.kv.set(k, v); } }, ui: { toast: h.toast, toastError: h.toastError, openView() {} },
  on: () => () => {}, onActive: () => () => {}, activeInterval: () => () => {}, portal: { request: h.request }, request: async () => ({ comments: [] }),
} }));
vi.mock("../src/live", async (original) => ({ ...(await original<object>()), useLiveSync: () => false }));
vi.mock("../src/sidebar", () => ({ syncSidebar: async () => {}, onSidebarActivate: () => () => {}, onOpenRow: () => () => {}, publishSidebar: async () => {} }));

import { Board } from "../src/Board";
import { MyTasks } from "../src/MyTasks";

const ctx = { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" };
const task = (id: string, o: Partial<Task> = {}): Task => ({
  id, title: `Task ${id}`, order: 0, boardId: "b1", workspaceId: "ws_1", projectId: "prj_1", column: "todo", notes: "", assignee: null, assigneeLabel: null, due: null, labels: [], fields: {},
  createdBy: { id: "ana", name: "Ana" }, via: null, createdAt: 1, updatedAt: 1, commentCount: 0, ...o,
});
const PRIORITY: FieldDef = { id: "prio", name: "Priority", type: "select", options: [{ id: "lo", label: "Low", color: "gray" }, { id: "hi", label: "High", color: "red" }] };
let tasks: Task[] = [], fields: FieldDef[] = [], workflow = false;
const sent: Record<string, unknown>[] = [];
const root = document.createElement("div");
document.body.append(root);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 2, 11, 10) }); // a Wednesday
  tasks = [task("one", { labels: ["launch"] })]; fields = [PRIORITY]; workflow = false; sent.length = 0; h.kv.clear();
  h.request.mockImplementation(async (_a: string, method: string, path: string, body: Record<string, unknown>) => {
    if (method === "POST" && path.endsWith("/tasks")) {
      sent.push(body);
      const made = task(`new${sent.length}`, { ...(body as Partial<Task>), title: String(body.title), column: String(body.column ?? "todo"), labels: (body.labels as string[] | undefined) ?? [], fields: (body.fields as Task["fields"] | undefined) ?? {} });
      tasks = [...tasks, made];
      return { task: structuredClone(made) };
    }
    if (method === "GET" && path.includes("/board")) return { board: { id: "b1", orgId: "org_1", workspaceId: "ws_1", projectId: "prj_1", workspace: { id: "ws_1", name: "Team" }, project: { id: "prj_1", name: "Launch" }, onboarded: true,
      columns: [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }], fields, ...(workflow ? { reviewWorkflow: { reviewColumn: "doing", doneColumn: "done", reviewerId: "zoe", revision: "r1" } } : {}) },
      tasks: structuredClone(tasks), people: [{ id: "ana", name: "Ana", email: "a@x.test", role: "member" }, { id: "asha", name: "Asha Rao", email: "r@x.test", role: "member" }], can: { write: true, columns: false } };
    if (method === "GET" && path.includes("/milestones")) return { milestones: [] };
    if (method === "GET" && path.replace(/^\//, "") === "me") return { user: { id: "ana", name: "Ana" } };
    if (method === "GET" && path.includes("/tasks")) return { tasks: [] };
    return {};
  });
});
afterEach(async () => { await act(() => render(null, root)); h.request.mockReset(); h.toast.mockReset(); h.toastError.mockReset(); vi.useRealTimers(); });

const settle = async (ms = 0) => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, i ? 0 : ms)); }); };
const mount = async () => { await act(async () => render(<Board ctx={ctx} />, root)); await vi.waitFor(() => expect(root.querySelector("[data-task]")).toBeTruthy()); await settle(); };
const type = async (el: HTMLInputElement, value: string) => { await act(async () => { el.focus(); el.value = value; el.setSelectionRange(value.length, value.length); el.dispatchEvent(new Event("input", { bubbles: true })); }); };
const key = async (el: Element, k: string) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await settle(); };
const field = (label: string) => { const el = document.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`); if (!el) throw new Error(`no ${label}`); return el; };
const chips = async () => { await settle(200); return [...document.querySelectorAll(".ln-chip .mini-chip-t")].map((x) => x.textContent?.trim()); };
const options = () => [...document.querySelectorAll('[role="option"]')].map((x) => `${x.getAttribute("aria-selected") === "true" ? ">" : ""}${x.textContent?.trim()}`);
const openColumn = async () => { await act(async () => root.querySelector<HTMLButtonElement>('[aria-label="Add a task to To do"]')?.click()); return field("New task in To do"); };

it("sends what the line named, and stays ready for the next one", async () => {
  await mount();
  const box = await openColumn();
  await type(box, "Send the slides @a");
  expect(options()).toEqual([">Ana (you)", "Asha Rao"]);
  await key(box, "ArrowDown"); await key(box, "Enter");
  expect(sent).toEqual([]);
  expect(box.value).toBe("Send the slides @Asha Rao ");
  await type(box, "Send the slides @Asha Rao #launch !high Fri");
  expect(await chips()).toEqual(["Asha Rao", "launch", "High", "Fri, Mar 13"]);
  expect(document.querySelector('.ln [role="status"]')?.textContent).toBe("For Asha Rao. Label launch. Priority High. Due Fri, Mar 13.");
  await key(box, "Enter");
  expect(sent).toEqual([{ title: "Send the slides", column: "todo", assignee: "user:asha", due: "2026-03-13", labels: ["launch"], fields: { prio: "hi" } }]);
  expect([field("New task in To do").value, document.activeElement === field("New task in To do"), await chips()]).toEqual(["", true, []]);
  await type(field("New task in To do"), "Read 1984"); await key(box, "Enter");
  expect(sent[1]).toEqual({ title: "Read 1984", column: "todo" });
});

it("puts words back into the title, and says why a name stays there", async () => {
  await mount();
  const box = await openColumn();
  await type(box, "Watch Freaky @me Friday");
  expect(await chips()).toEqual(["Ana (you)", "Fri, Mar 13"]);
  await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="Keep “Friday” in the title"]')?.click());
  expect(await chips()).toEqual(["Ana (you)"]);
  await key(box, "Enter");
  expect(sent[0]).toEqual({ title: "Watch Freaky Friday", column: "todo", assignee: "user:ana" });
  await type(field("New task in To do"), "Call @bob");
  await settle(750);
  expect(document.querySelector(".ln-say")?.textContent).toBe("Nobody on this board is called “bob”, so it stays in the title.");
});

it("fills a required Priority from the line, and a choice in the form wins over the word", async () => {
  fields = [{ ...PRIORITY, required: true }];
  await mount();
  const box = await openColumn();
  const add = () => [...root.querySelectorAll<HTMLButtonElement>(".quick .btn.primary")][0];
  await type(box, "Fix it");
  expect(add()?.disabled).toBe(true);
  await type(box, "Fix it !high tomorrow");
  expect([add()?.disabled, root.querySelector('.quick .opt[aria-pressed="true"]')?.textContent]).toEqual([false, "High"]);
  await act(async () => [...root.querySelectorAll<HTMLButtonElement>(".quick .opt")].find((b) => b.textContent === "Low")?.click());
  expect(box.value).toBe("Fix it tomorrow");
  await key(box, "Enter");
  expect(sent[0]).toEqual({ title: "Fix it", column: "todo", due: "2026-03-12", fields: { prio: "lo" } });
});

it("opens over any view with Q, never offers the reviewed Done column, and keeps an unfinished line for next time", async () => {
  workflow = true;
  await mount();
  await act(async () => [...root.querySelectorAll<HTMLButtonElement>('[data-mini-region="toolbar"] button')].find((b) => b.textContent?.includes("Timeline"))?.click());
  await key(document.body, "q");
  const box = () => field("New task");
  const to = () => { const s = document.querySelector<HTMLSelectElement>('[role="dialog"] select'); if (!s) throw new Error("no column choice"); return s; };
  expect([...to().options].map((o) => o.textContent)).toEqual(["To do", "Doing"]);
  await type(box(), "Order lunch tomorrow");
  await act(async () => { to().value = "doing"; to().dispatchEvent(new Event("change", { bubbles: true })); });
  await key(box(), "Enter");
  expect(sent).toEqual([{ title: "Order lunch", column: "doing", due: "2026-03-12" }]);
  expect(document.querySelector(".qc-done")?.textContent).toBe("Added to Doing: Order lunch");
  await type(box(), "Thank Theo #la");
  await key(box(), "Escape"); // the list
  expect(document.querySelector('[role="dialog"]')).toBeTruthy();
  await key(box(), "Escape");
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(h.kv.get("teamboard.quickline.prj_1")).toEqual({ text: "Thank Theo #la", column: "doing" });
  await act(() => render(null, root));
  await mount(); // the board opened anew
  await key(document.body, "q");
  expect([box().value, to().value]).toEqual(["Thank Theo #la", "doing"]);
});

it("says so when the filters hide what was added", async () => {
  tasks = [task("one", { assignee: "user:ana", assigneeLabel: "Ana" })];
  await mount();
  await act(async () => [...root.querySelectorAll<HTMLButtonElement>("#tb-filters button")].find((b) => b.textContent?.trim() === "Me")?.click());
  await settle();
  const box = await openColumn();
  await type(box, "Mine"); await key(box, "Enter");
  expect([sent[0]?.assignee, h.toast.mock.calls.length]).toEqual(["user:ana", 0]);
  await type(field("New task in To do"), "Hers @Asha"); await key(box, "Enter");
  expect([sent[1]?.assignee, h.toast.mock.calls]).toEqual(["user:asha", [["Added. The filters that are on hide it."]]]);
});

it("reads the line in My tasks too: mine unless it names somebody else", async () => {
  await act(async () => render(<MyTasks ctx={ctx} />, root));
  await vi.waitFor(() => expect(root.querySelector('input[aria-label="Add a task for yourself"]')).toBeTruthy());
  const box = () => field("Add a task for yourself");
  await type(box(), "Book the train #launch !low tomorrow"); await key(box(), "Enter");
  expect(sent[0]).toEqual({ title: "Book the train", assignee: "user:ana", due: "2026-03-12", labels: ["launch"], fields: { prio: "lo" } });
  await type(box(), "Book the hotel @Asha"); await key(box(), "Enter");
  expect([sent[1], h.toast.mock.calls]).toEqual([{ title: "Book the hotel", assignee: "user:asha" }, [["Task added."], ["Task added for Asha Rao."]]]);
  expect(box().value).toBe("");
});
