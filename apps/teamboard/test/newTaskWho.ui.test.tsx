// @vitest-environment happy-dom
// "Borrow ten tables @Tom by Friday" in the box a new task is typed in: the line says whom it is for before Enter, and it is given to them.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Task } from "../src/core";

const h = vi.hoisted(() => ({ request: vi.fn(), toastError: vi.fn(), context: { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" } }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  view: { id: "main" }, context: h.context, settings: {}, kv: { get: async () => undefined, set: async () => {} }, ui: { toast() {}, toastError: h.toastError, openView() {} },
  on: () => () => {}, onActive: () => () => {}, activeInterval: () => () => {}, portal: { request: h.request }, request: async () => ({ comments: [] }), cap: async () => ({ actions: [] }), invoke: async () => ({ status: "ok", output: {} }),
} }));
vi.mock("../src/live", async (original) => ({ ...(await original<object>()), useLiveSync: () => false }));
vi.mock("../src/sidebar", () => ({ syncSidebar: async () => {}, onSidebarActivate: () => () => {} }));
import { Board } from "../src/Board";

const task = (id: string, title: string, o: Partial<Task> = {}): Task => ({ id, title, order: 0, boardId: "b1", workspaceId: "ws_1", projectId: "prj_1", column: "todo", notes: "", assignee: null, assigneeLabel: null, due: null, labels: [], fields: {}, createdBy: { id: "ana", name: "Ana" }, via: null, createdAt: 1, updatedAt: 1, commentCount: 0, ...o });
let tasks: Task[] = [], made: Record<string, unknown>[] = [];
const root = document.createElement("div");
document.body.append(root);
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 2, 11, 10) });
  tasks = [task("login", "Order the marquee")]; made = [];
  h.request.mockImplementation(async (_a: string, method: string, path: string, body: Record<string, unknown>) => {
    if (method === "POST" && path.endsWith("/tasks")) { made.push(body); const t = task(`new${tasks.length}`, String(body.title), { column: String(body.column), assignee: (body.assignee ?? null) as Task["assignee"], due: (body.due ?? null) as string | null }); tasks = [...tasks, t]; return { task: structuredClone(t) }; }
    if (method === "GET" && path.endsWith("/board")) return { board: { id: "b1", orgId: "org_1", workspaceId: "ws_1", projectId: "prj_1", workspace: { id: "ws_1", name: "Team" }, project: { id: "prj_1", name: "Fair" }, onboarded: true, columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }], fields: [] },
      tasks: structuredClone(tasks), people: [{ id: "ana", name: "Ana", email: "", role: "member" }, { id: "tom", name: "Tom Reed", email: "", role: "member" }], can: { write: true, columns: false } };
    if (method === "GET" && path.includes("/milestones")) return { milestones: [] };
    if (method === "GET" && path.replace(/^\//, "") === "me") return { user: { id: "ana", name: "Ana" } };
    return {};
  });
});
afterEach(async () => { await act(() => render(null, root)); h.request.mockReset(); h.toastError.mockReset(); vi.useRealTimers(); });
const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const press = async (el: HTMLElement | null | undefined) => { if (!el) throw new Error("nothing to press"); await act(async () => { el.focus(); el.click(); }); await settle(); };
const box = () => { const el = root.querySelector<HTMLInputElement>(".quick .inp"); if (!el) throw new Error("no box"); return el; };
const type = async (value: string) => { await act(async () => { box().value = value; box().dispatchEvent(new Event("input", { bubbles: true })); }); await settle(); };
const enter = async () => { await act(async () => { box().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); }); await settle(); };
const said = () => [...root.querySelectorAll(".quick .due-read .due")].map((e) => e.textContent);
const start = async () => { await act(async () => render(<Board ctx={h.context} />, root)); await vi.waitFor(() => expect(root.querySelector("[data-task]")).toBeTruthy()); await settle(); await press(root.querySelector<HTMLElement>(".col-add")); };

it.each(["Borrow ten tables @Tom by Friday", "Borrow ten tables by Friday @Tom", "@Tom borrow ten tables by Friday"])("gives it to the person named: %s", async (line) => {
  await start();
  await type(line);
  expect(said()).toEqual(["Due Fri, Mar 13", "For Tom Reed"]);
  await enter();
  expect(made).toMatchObject([{ title: "Borrow ten tables", due: "2026-03-13", assignee: "user:tom" }]);
  expect(box().value).toBe("");
  expect(said()).toEqual([]);
});

it("keeps the name in the title when told so, for that task only", async () => {
  await start();
  await type("Make a badge @Tom");
  await press(root.querySelector<HTMLElement>('.quick [aria-label^="For nobody yet"]'));
  expect(document.activeElement).toBe(box());
  expect(said()).toEqual([]);
  await enter();
  await type("Borrow ten tables @me");
  expect(said()).toEqual(["For you"]);
  await enter();
  expect(made.map((m) => [m.title, m.assignee])).toEqual([["Make a badge @Tom", undefined], ["Borrow ten tables", "user:ana"]]);
});

it("offers the people a begun name could be", async () => {
  await start();
  await type("Borrow ten tables @t");
  const offered = root.querySelector<HTMLElement>('[role="group"][aria-label="Who is it for?"]');
  expect(offered?.textContent).toBe("Tom Reed");
  await press(offered?.querySelector("button"));
  expect(box().value).toBe("Borrow ten tables @Tom Reed ");
  expect(said()).toEqual(["For Tom Reed"]);
  expect(root.querySelector(".who-could")).toBeNull();
});

it("reads the names in a list that is pasted", async () => {
  await start();
  await act(async () => { const e = new Event("paste", { bubbles: true, cancelable: true }); Object.assign(e, { clipboardData: { getData: () => "- Print the posters @Tom\n- Order cakes tomorrow" } }); box().dispatchEvent(e); });
  await settle();
  expect(made).toMatchObject([{ title: "Print the posters", assignee: "user:tom" }, { title: "Order cakes", due: "2026-03-12" }]);
});
