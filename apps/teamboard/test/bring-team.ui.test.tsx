// @vitest-environment happy-dom
// Import on an organisation's board: tasks are made one after another through the portal's own create, what was made is noted on
// this device, an answer that is lost never makes a task twice, and taking it back leaves what somebody touched since.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { FieldDef, Task } from "../src/core";
import { trelloBoard } from "./bring-files";

const h = vi.hoisted(() => ({ request: vi.fn(), toast: vi.fn(), toastError: vi.fn(), kv: new Map<string, unknown>() }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  view: { id: "main" }, context: { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" }, settings: {},
  kv: { get: async (k: string) => structuredClone(h.kv.get(k)), set: async (k: string, v: unknown) => { h.kv.set(k, structuredClone(v)); } }, ui: { toast: h.toast, toastError: h.toastError, openView() {} },
  on: () => () => {}, onActive: () => () => {}, activeInterval: () => () => {}, portal: { request: h.request }, request: async () => ({ comments: [] }),
} }));
vi.mock("../src/live", async (original) => ({ ...(await original<object>()), useLiveSync: () => false }));
vi.mock("../src/sidebar", () => ({ syncSidebar: async () => {}, onSidebarActivate: () => () => {} }));

import { Board } from "../src/Board";

const REVIEW = "a".repeat(64);
let tasks: Task[] = [], fields: FieldDef[] = [], canDelete = true, clock = 0;
/** What the portal does with the next new tasks: made when empty. */
let answers: ("ok" | "secret" | "lost" | "forbidden")[] = [];
let conflict: string | null = null;
const sent: Record<string, unknown>[] = [], deleted: string[] = [];
const root = document.createElement("div");
document.body.append(root);

beforeEach(() => {
  tasks = []; fields = []; canDelete = true; clock = 100; answers = []; conflict = null; sent.length = 0; deleted.length = 0; h.kv.clear();
  h.request.mockImplementation(async (_a: string, method: string, path: string, body: Record<string, unknown>) => {
    if (method === "POST" && path.endsWith("/tasks")) {
      sent.push(body);
      const answer = answers.shift() ?? "ok";
      if (answer === "secret") throw Object.assign(new Error("x"), { code: "invalid_input", detail: { reason: "secret_detected" } });
      if (answer === "forbidden") throw Object.assign(new Error("You may not add tasks here."), { code: "forbidden" });
      clock += 1;
      const made = { id: `tsk_${clock}`, order: 0, boardId: "b1", workspaceId: "ws_1", projectId: "prj_1", notes: "", assignee: null, assigneeLabel: null, due: null, labels: [], fields: {}, via: null, createdBy: { id: "ana", name: "Ana" }, createdAt: clock, updatedAt: clock, commentCount: 0, ...body } as unknown as Task;
      tasks = [...tasks, made];
      if (answer === "lost") throw Object.assign(new Error("timeout"), { code: "timeout" });
      return { task: structuredClone(made) };
    }
    if (method === "GET" && path.endsWith("/board")) return { board: { id: "b1", orgId: "org_1", workspaceId: "ws_1", projectId: "prj_1", workspace: { id: "ws_1", name: "Team" }, project: { id: "prj_1", name: "Launch" }, onboarded: true,
      columns: [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }], fields }, tasks: structuredClone(tasks), people: [{ id: "ana", name: "Ana", email: "a@x.test", role: "member" }], can: { write: true, delete: canDelete, columns: false } };
    const review = /tasks\/(tsk_\d+)\/deletion-review$/.exec(path)?.[1];
    if (review && method === "GET") { const t = tasks.find((x) => x.id === review); return { taskId: review, title: t?.title, commentCount: t?.commentCount, reviewedDeletion: REVIEW }; }
    if (review) {
      if (conflict === review) throw Object.assign(new Error("changed"), { code: "conflict" });
      expect(body).toEqual({ reviewedDeletion: REVIEW });
      deleted.push(review); tasks = tasks.filter((t) => t.id !== review); return { ok: true };
    }
    if (method === "GET" && path.includes("/milestones")) return { milestones: [] };
    if (method === "GET" && path.replace(/^\//, "") === "me") return { user: { id: "ana", name: "Ana" } };
    return {};
  });
});
afterEach(async () => { await act(() => render(null, root)); document.getElementById("mini-overlay-root")?.remove(); h.request.mockReset(); h.toast.mockReset(); });

const settle = async () => { for (let i = 0; i < 20; i++) await act(async () => { await new Promise((r) => setTimeout(r, 1)); }); };
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("not on the page"); return v; };
const press = async (el: HTMLElement | null | undefined) => { const b = must(el); await act(async () => { b.focus(); b.click(); }); await settle(); };
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"][aria-label="Import tasks"]');
const button = (words: string) => [...must(dialog()).querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === words);
const mount = async () => { await act(async () => render(<Board ctx={{ account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" }} />, root)); await vi.waitFor(() => expect(root.querySelector("[data-task], .tb-empty")).toBeTruthy()); await settle(); };
const open = async () => {
  await press(root.querySelector<HTMLElement>('button[aria-label="More"]'));
  await press([...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((b) => b.textContent?.trim() === "Import tasks"));
  await vi.waitFor(() => expect(dialog()).toBeTruthy(), { timeout: 5000 });
  await settle();
};
const give = async (text = JSON.stringify(trelloBoard())) => {
  const input = must(dialog()?.querySelector<HTMLInputElement>('input[type="file"]'));
  Object.defineProperty(input, "files", { configurable: true, value: [new File([text], "trip.json")] });
  await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
  await settle();
};
const titles = () => tasks.map((t) => t.title);

it("adds one after another, names nobody, and takes them back but for what others touched", async () => {
  await mount(); await open(); await give();
  expect(dialog()?.textContent).toContain("Everyone on this board sees them. You can take them back afterwards.");
  await press(button("Add 6 tasks"));
  expect(titles()).toEqual(["Pack", "Book flights", "Learn some words", "Renew passport", "Pastel shop", "Tram 28"]);
  expect(sent[1]).toMatchObject({ title: "Book flights", column: "todo", due: "2027-03-05", labels: ["Bookings", "red dark"], via: "dev.mini.teamboard" });
  expect(sent.every((s) => s.assignee === undefined)).toBe(true);
  expect(dialog()).toBeNull();
  expect(h.toast).toHaveBeenLastCalledWith("Added 6 tasks from “Trip to Lisbon” in Trello.", "Take them back");
  const [pack, flights, words] = tasks;
  must(pack).updatedAt += 9; must(flights).commentCount = 1; conflict = must(words).id;
  await open();
  await press(button("Take them back"));
  expect(dialog()?.textContent).toContain("Take back the 6 tasks from “Trip to Lisbon” in Trello? They are deleted for everyone on this board.");
  expect(deleted).toEqual([]);
  await press(button("Take them back"));
  expect(titles()).toEqual(["Pack", "Book flights", "Learn some words"]);
  expect(h.toast).toHaveBeenLastCalledWith("Took back 3 tasks from “Trip to Lisbon” in Trello. 3 tasks were changed or linked to something since, so they stay.");
});

it("goes on past a task the board turns down, and never makes one twice when an answer is lost", async () => {
  answers = ["secret", "lost"];
  await mount(); await open(); await give();
  await press(button("Add 6 tasks"));
  expect(sent).toHaveLength(6);
  expect(titles()).toEqual(["Book flights", "Learn some words", "Renew passport", "Pastel shop", "Tram 28"]);
  expect(dialog()?.textContent).toContain("1 task not added");
  expect(dialog()?.textContent).toContain("looks like a secret");
  expect(dialog()?.textContent).toContain("5 tasks are already here");
  expect(button("Add 1 task")).toBeTruthy();
});

it("stops when it may not go on, and the same file goes on from there", async () => {
  answers = ["ok", "forbidden"];
  await mount(); await open(); await give();
  await press(button("Add 6 tasks"));
  expect(dialog()?.querySelector('[role="alert"]')?.textContent).toContain("Added 1 task from “Trip to Lisbon” in Trello. You may not add tasks here.");
  await press(button("Add 5 tasks"));
  expect(titles()).toHaveLength(6);
});

it("still adds a second task with the same name when it stopped after the first", async () => {
  answers = ["ok", "forbidden"];
  await mount(); await open(); await give("Task\nFollow up\nFollow up\n");
  await press(button("Add 2 tasks"));
  expect(titles()).toEqual(["Follow up"]);
  await press(button("Add 1 task"));
  expect(titles()).toEqual(["Follow up", "Follow up"]);
});

it("adds two hundred at a time and asks for what the board needs", async () => {
  fields = [{ id: "size", name: "Size", type: "select", required: true, options: [{ id: "s", label: "Small", color: "gray" }] }];
  await mount(); await open();
  await give(`Task\n${Array.from({ length: 230 }, (_, i) => `T${i}`).join("\n")}`);
  expect(dialog()?.textContent).toContain("200 tasks to add");
  expect(dialog()?.textContent).toContain("30 wait until you import the file again.");
  const add = must(dialog()?.querySelector<HTMLButtonElement>(".df .btn.primary"));
  expect(add.disabled).toBe(true);
  await press(document.querySelector<HTMLElement>("#brg-size button"));
  await act(async () => { must(button("Add 200 tasks")).click(); });
  await vi.waitFor(() => expect(sent).toHaveLength(200), { timeout: 20_000 });
  expect(sent[199]).toMatchObject({ title: "T199", fields: { size: "s" } });
  await vi.waitFor(() => expect(dialog()).toBeNull(), { timeout: 20_000 });
}, 40_000);

it("says so when this person could not take them back", async () => {
  canDelete = false;
  await mount(); await open(); await give();
  expect(dialog()?.textContent).toContain("You cannot delete tasks here, so only someone who manages this board could take them back.");
  await press(button("Add 6 tasks"));
  expect(h.toast).toHaveBeenLastCalledWith("Added 6 tasks from “Trip to Lisbon” in Trello.");
  await open();
  expect(dialog()?.textContent).toContain("Last import: 6 tasks");
  expect(button("Take them back")).toBeUndefined();
});
