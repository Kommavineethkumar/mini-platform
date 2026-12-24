// @vitest-environment happy-dom
// The person's own project in Mini's sidebar (Labs: Projects), on the real board: "In Lisbon" among the filters, "Add to project…" in an
// open task's More, nothing of either with the lab off, and nothing of the project in what the board sends.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { parseProjectHere, setCanAddToProject, setProjectHere } from "@mini/kit";
import type { Task } from "../src/core";
import { inProject, projectRowId } from "../src/inProject";

const h = vi.hoisted(() => ({ request: vi.fn(), set: vi.fn(), toast: vi.fn(), post: vi.fn() }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  view: { id: "main" }, context: { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" }, settings: {},
  kv: { get: async () => undefined, set: h.set }, ui: { toast: h.toast, toastError() {}, openView() {} },
  on: () => () => {}, onActive: () => () => {}, activeInterval: () => () => {}, portal: { request: h.request }, request: async () => ({ comments: [] }), cap: async () => ({}),
} }));
vi.mock("../src/live", async (original) => ({ ...(await original<object>()), useLiveSync: () => false }));
vi.mock("../src/sidebar", () => ({ syncSidebar: vi.fn(async () => {}), onSidebarActivate: () => () => {} }));

import { Board } from "../src/Board";

const task = (id: string, o: Partial<Task> = {}): Task => ({
  id, title: `Task ${id}`, order: 0, boardId: "b1", workspaceId: "ws_1", projectId: "prj_1", column: "todo", notes: "", assignee: null, assigneeLabel: null, due: null, labels: [], fields: {},
  createdBy: { id: "u1", name: "Teammate" }, via: null, createdAt: 1, updatedAt: 10, commentCount: 0, ...o,
});
let tasks: Task[] = [];
let sent: { method: string; path: string; body: unknown }[] = [];
const root = document.createElement("div");
document.body.append(root);

beforeEach(() => {
  sent = []; h.set.mockResolvedValue(undefined);
  tasks = [task("a", { assignee: "user:ana" as Task["assignee"], assigneeLabel: "Ana" }), task("b"), task("c", { column: "doing", labels: ["blocked"] }), task("d")];
  h.request.mockImplementation(async (_a: string, method: string, path: string, body?: Record<string, unknown>) => {
    if (method !== "GET") sent.push({ method, path, body });
    if (method === "GET" && path.endsWith("/board")) return {
      board: { id: "b1", orgId: "org_1", workspaceId: "ws_1", projectId: "prj_1", workspace: { id: "ws_1", name: "Team" }, project: { id: "prj_1", name: "Launch" }, onboarded: true,
        columns: [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }], fields: [] },
      tasks: structuredClone(tasks), people: [], can: { write: true, columns: true },
    };
    if (method === "GET" && path.includes("/milestones")) return { milestones: [] };
    if (method === "GET" && path.replace(/^\//, "") === "me") return { user: { id: "ana", name: "Ana" } };
    if (method === "POST" && path.endsWith("/tasks") && body) return { task: task("made", { title: String(body.title), order: 9 }) };
    return {};
  });
});
afterEach(async () => {
  await act(() => { setProjectHere(null); setCanAddToProject(false); render(null, root); });
  h.request.mockReset(); h.set.mockReset(); h.toast.mockReset();
});

const settle = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const mount = async () => {
  await act(async () => render(<Board ctx={{ account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" }} />, root));
  await vi.waitFor(() => expect(root.querySelector("[data-task]")).toBeTruthy()); await settle();
};
const enter = async (name: string, ...ids: string[]) => { await act(async () => setProjectHere(parseProjectHere({ name, color: "#0a84ff", ids }))); await settle(); };
const leave = async () => { await act(async () => setProjectHere(parseProjectHere({}))); await settle(); };
const press = async (el: Element | null | undefined) => { if (!(el instanceof HTMLElement)) throw new Error("nothing to press"); await act(async () => { el.focus(); el.click(); }); await settle(); };
const byText = (text: string) => [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);
const cards = () => [...root.querySelectorAll<HTMLElement>("[data-task]")].map((c) => c.dataset.task).sort().join(" ");
const chip = () => root.querySelector<HTMLButtonElement>(".tb-in-project");
const type = async (label: string, value: string) => {
  const input = root.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
  if (!input) throw new Error(`no ${label}`);
  await act(async () => { input.value = value; input.dispatchEvent(new Event("input", { bubbles: true })); }); await settle();
};
const openMore = async (id: string) => { await press(root.querySelector(`[data-task="${id}"]`)); await vi.waitFor(() => expect(document.querySelector('button[aria-label="More task actions"]')).toBeTruthy()); await press(document.querySelector('button[aria-label="More task actions"]')); };

it("leaves no trace with the lab off", async () => {
  await mount(); await press(byText("Filters"));
  expect([chip(), root.textContent?.includes("In "), cards()]).toEqual([null, false, "a b c d"]);
  await openMore("b");
  expect(byText("Copy title")).toBeTruthy();
  expect(byText("Add to project…")).toBeUndefined();
});

it("shows only the project's tasks once pressed, whichever of its two rows the project has, and all again on a second press", async () => {
  await mount(); await enter("Lisbon", "a", "open:c", "gone");
  expect(cards()).toBe("a b c d"); // nothing happens by itself
  await press(byText("Filters"));
  expect([chip()?.textContent, chip()?.getAttribute("aria-pressed")]).toEqual(["In Lisbon2", "false"]);
  await press(chip());
  expect([cards(), chip()?.getAttribute("aria-pressed"), root.querySelector(".tb-count")?.textContent]).toEqual(["a c", "true", "2 of 4 tasks"]);
  await press([...root.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Blocked"))); // the others narrow it, they do not add to it
  expect(cards()).toBe("c");
  await press(byText("Clear filters"));
  expect([cards(), chip()?.getAttribute("aria-pressed")]).toEqual(["a b c d", "false"]);
  await press(chip()); await press(chip());
  expect(cards()).toBe("a b c d");
});

it("goes with the project, and does not come back on, nor start on in another one", async () => {
  await mount(); await enter("Lisbon", "a"); await press(chip());
  expect(cards()).toBe("a");
  await leave();
  expect([chip(), cards()]).toEqual([null, "a b c d"]);
  await enter("Lisbon", "a");
  expect([chip()?.getAttribute("aria-pressed"), cards()]).toEqual(["false", "a b c d"]);
  await press(chip()); await enter("Porto", "b");
  expect([chip()?.getAttribute("aria-pressed"), cards()]).toEqual(["false", "a b c d"]);
  await enter("Lisbon", "elsewhere"); // none of this board's tasks
  expect(chip()).toBeNull();
});

it("says that a task added meanwhile does not show, and asks for nothing in the project by itself", async () => {
  await mount(); await enter("Lisbon", "a"); await press(chip());
  await press(root.querySelector('[aria-label="Add a task to To do"]'));
  await type("New task in To do", "Fresh"); await press(byText("Add task"));
  expect(sent.filter((s) => s.path.endsWith("/tasks"))).toHaveLength(1);
  expect(cards()).toBe("a");
  expect(h.toast).toHaveBeenCalledWith("Task added. It is not in Lisbon, so it does not show here.");
});

it("keeps the project out of a shared snapshot, and of everything else the board sends or stores", async () => {
  await mount(); await enter("Lisbon secret", "a", "c"); await press(chip());
  expect(cards()).toBe("a c");
  await press(root.querySelector('button[aria-label="More"]')); await press(byText("Share snapshot"));
  expect(document.querySelector(".tb-share")?.textContent).toContain("4 of 4 tasks, no filters");
  expect(document.querySelector(".tb-share")?.textContent).toContain("The filter “In Lisbon secret” is left out. Only you see your projects.");
  await press(byText("Share snapshot"));
  const shared = sent.find((s) => s.path.endsWith("/snapshots"))?.body as { content?: unknown } | undefined;
  expect(JSON.parse(String(shared?.content))).toMatchObject({ counts: { shown: 4, total: 4 }, tasks: [{ id: "a" }, { id: "b" }, { id: "c" }, { id: "d" }] });
  expect(JSON.stringify([sent, h.request.mock.calls, h.set.mock.calls])).not.toContain("Lisbon");
});

it("asks Mini to add an open task by the id of its row, while Mini offers it", async () => {
  const said = vi.fn(), real = Object.getOwnPropertyDescriptor(window, "parent");
  const asks = () => said.mock.calls.map((c) => c[0]).filter((m) => m.type === "project.pick");
  await mount(); await act(async () => setCanAddToProject(true));
  Object.defineProperty(window, "parent", { configurable: true, value: { postMessage: said } });
  try {
    await openMore("b"); await press(byText("Add to project…"));
    expect(byText("Add to project…")).toBeUndefined(); // the menu makes way for Mini's picker
    await press(document.querySelector('button[aria-label="Close"]'));
    await openMore("a"); await press(byText("Add to project…"));
  } finally { if (real) Object.defineProperty(window, "parent", real); }
  expect(asks().map((m) => m.items)).toEqual([[{ id: "open:b", title: "Task b" }], [{ id: "a", title: "Task a" }]]);
  expect(sent).toEqual([]);
});

it("goes by the row a project already has, so a task that changed hands is not in it twice", () => {
  const ids = (...x: string[]) => ({ ids: new Set(x) });
  expect(projectRowId({ id: "t", mine: true }, null)).toBe("t");
  expect(projectRowId({ id: "t", mine: false }, null)).toBe("open:t");
  expect(projectRowId({ id: "t", mine: true }, ids("open:t"))).toBe("open:t");
  expect(projectRowId({ id: "t", mine: false }, ids("t"))).toBe("t");
  expect(projectRowId({ id: "t", mine: false }, ids("t", "open:t"))).toBe("open:t");
  expect([inProject(ids("open:t"), "t"), inProject(ids("tt"), "t"), inProject(null, "t")]).toEqual([true, false, false]);
});
