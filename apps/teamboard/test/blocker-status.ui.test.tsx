// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { Board } from "../src/Board";
import type { BoardData, Task } from "../src/core";
const must = <T,>(value: T | null | undefined, what = "value"): T => {
  if (value == null) throw new Error(`missing ${what}`);
  return value;
};


const fx = vi.hoisted(() => ({
  portal: vi.fn(), fresh: vi.fn(), poll: (() => {}) as () => void,
  context: { account: "acct", org: "acct/org", workspace: "acct/ws", project: "acct/prj" },
}));
vi.mock("@mini/sdk", async load => ({ ...(await load<object>()), mini: {
  get context() { return fx.context; },
  view: { id: "main" }, kv: { get: async () => undefined }, ui: { toast() {} }, on: () => () => {}, onActive: () => () => {},
  activeInterval: () => () => {},
  request: fx.fresh, portal: { request: fx.portal },
} }));
vi.mock("../src/live", () => ({ useLiveSync: ({ onChange }: { onChange: () => void }) => { fx.poll = onChange; return true; } }));
vi.mock("../src/sidebar", () => ({ syncSidebar: async () => {}, onSidebarActivate: () => () => {} }));

const source: Task = { id: "source", title: "Release", boardId: "board", workspaceId: "ws", projectId: "prj", column: "todo", order: 0,
  notes: "", due: null, assignee: null, assigneeLabel: null, labels: [], fields: {}, createdBy: { id: "a", name: "A" }, via: null,
  createdAt: 1, updatedAt: 1, commentCount: 0, blocked: true, blockedBy: [{ id: "blocker", title: "QA" }] };
const blocker: Task = { ...source, id: "blocker", title: "QA", blocked: false, blockedBy: [],
  createdBy: { id: "b", name: "B" }, due: "2030-03-12", order: 1 };
const decoy: Task = { ...blocker, id: "decoy", column: "ready", due: "2030-03-31", order: 2 };
const rows = (tasks = [source, blocker, decoy]): BoardData => ({
  board: { id: "board", orgId: "org", workspaceId: "ws", projectId: "prj", onboarded: true,
    workspace: { id: "ws", name: "Workspace" }, project: { id: "prj", name: "Project" },
    columns: [{ id: "todo", name: "To do" }, { id: "ready", name: "Ready to check" }], fields: [], cardFields: [] },
  tasks, people: [], can: { write: true, delete: false, columns: false },
});
const root = document.createElement("div");
const disclosure = () => root.querySelector<HTMLDetailsElement>(".dep-status");
const notes = () => must(root.querySelector<HTMLTextAreaElement>("#ts-notes"), "notes field");
const exactRead = [ "GET", "/api/v1/portal/acct/projects/prj/board", undefined, { cache: "no-store" } ];
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  vi.resetAllMocks();
});

it("inspects only an exact confirmed Board blocker while preserving A's unsent Notes", async () => {
  const context = fx.context;
  fx.portal.mockImplementation(async (_account: string, method: string, path: string) => {
    if (method === "GET" && path === "projects/prj/board") return rows();
    if (method === "GET" && path === "me") return { user: { id:"a", name:"A" } };
    if (method !== "GET") throw new Error("Unexpected write");
    return { milestones: [], comments: [], members: [], decisions: [], references: [] };
  });
  fx.fresh.mockImplementation(async (_method: string, path: string) => path.endsWith("/comments") ? { comments: [] } : rows());
  document.body.append(root);
  await act(async () => render(<Board ctx={context} />, root));
  await vi.waitFor(() => expect(root.querySelector('[data-task="source"]')).not.toBeNull());
  await act(() => must(root.querySelector<HTMLButtonElement>('[data-task="source"]'), "source task").click());
  await vi.waitFor(() => expect(notes()).toBeTruthy());
  const draft = notes();
  await act(() => {
    draft.value = "A’s unsent release notes";
    draft.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(disclosure()).toBeNull(); // A newly opened task has not checked this Board within the mounted inspection scope.
  await act(async () => fx.poll());
  await vi.waitFor(() => expect(disclosure()).not.toBeNull());
  expect(disclosure()?.textContent).toContain("Last confirmed on this board");
  const counts = [fx.fresh.mock.calls.length, fx.portal.mock.calls.length];
  const summary = must(disclosure()?.querySelector("summary"), "disclosure summary");
  await act(() => { summary.focus(); summary.click(); });
  expect(disclosure()?.open).toBe(true);
  expect(disclosure()?.textContent).toContain("To do · Due 2030-03-12");
  expect([fx.fresh.mock.calls.length, fx.portal.mock.calls.length]).toEqual(counts);
  expect(document.activeElement).toBe(summary);

  const savedByB = { ...blocker, column: "ready", due: "2030-03-20", updatedAt: 2 };
  let finish!: (data: BoardData) => void;
  fx.fresh.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await act(() => fx.poll());
  expect(disclosure()?.textContent).toContain("To do · Due 2030-03-12");
  await act(async () => { finish(rows([source, decoy, savedByB])); });
  await vi.waitFor(() => expect(disclosure()?.textContent).toContain("Ready to check · Due 2030-03-20"));
  expect(disclosure()?.textContent).not.toContain("2030-03-31");
  expect(disclosure()?.open).toBe(true);
  expect(document.activeElement).toBe(summary);
  expect(notes()).toBe(draft);
  expect(draft.value).toBe("A’s unsent release notes");

  // A refused silent Board poll does not certify the retained general Board list for this disclosure.
  fx.fresh.mockRejectedValueOnce(new Error("Current Board read refused"));
  await act(async () => fx.poll());
  await vi.waitFor(() => expect(disclosure()).toBeNull());
  expect(notes()).toBe(draft);

  for (const invalid of [
    rows([source, savedByB, { ...savedByB, column: "todo" }]),
    rows([source, { ...savedByB, projectId: "different-project" }, decoy]),
    rows([source, decoy]),
    { ...rows(), board: { ...rows().board, orgId: "other-org" } },
    rows([{ ...source, blockedBy: [] }, savedByB, decoy]),
  ]) {
    fx.fresh.mockResolvedValueOnce(rows([source, savedByB, decoy]));
    await act(async () => fx.poll());
    await vi.waitFor(() => expect(disclosure()).not.toBeNull());
    fx.fresh.mockResolvedValueOnce(invalid);
    await act(async () => fx.poll());
    await vi.waitFor(() => expect(disclosure()).toBeNull());
    expect(notes()).toBe(draft);
  }
  expect(draft.value).toBe("A’s unsent release notes");
  expect(fx.fresh.mock.calls.filter(call => String(call[1]).endsWith("/board"))).toEqual(Array.from({ length: 13 }, () => exactRead));
  expect(fx.portal.mock.calls.filter(call => call[1] === "GET" && call[2] === "projects/prj/board")).toHaveLength(1);
  expect([...fx.portal.mock.calls.filter(call => call[1] !== "GET"), ...fx.fresh.mock.calls.filter(call => call[0] !== "GET")]).toEqual([]);
});

it("shows only the exact confirmed shared project task ID in the mounted read-only details", async () => {
  const context = fx.context;
  const a = { ...source, id: "tsk_0189a0b1c2d3e4f5a6b7c8d9e0f1a2b3", title: "Same title", blockedBy: [] };
  const b = { ...a, id: "tsk_0189a0b1c2d3e4f5a6b7c8d9e0f1a2b4", order: 1 };
  const malformed = ["tsk_0189a0B1c2d3e4f5a6b7c8d9e0f1a2b5", " tsk_0189a0b1c2d3e4f5a6b7c8d9e0f1a2b5 ", "tsk_011", "tsk_0189a0b1-c2d3-e4f5-a6b7-c8d9e0f1a2b5"]
    .map((id, i) => ({ ...a, id, order: i + 2 }));
  const shared = (tasks: Task[] = [a, b, ...malformed], write = false) => ({
    ...rows(tasks), can: { write, delete: false, columns: false },
  });
  let initial = shared();
  fx.portal.mockImplementation(async (_account: string, method: string, path: string) => {
    if (method !== "GET") throw new Error("Unexpected write");
    if (path === "projects/prj/board") return initial;
    if (path === "me") return { user: { id: "viewer", name: "Viewer" } };
    return { milestones: [], comments: [], members: [], decisions: [], references: [] };
  });
  fx.fresh.mockImplementation(async (_method: string, path: string) =>
    path.endsWith("/comments") ? { comments: [] } : initial);
  document.body.append(root);
  await act(async () => render(<Board ctx={context} />, root));
  const field = () => root.querySelector<HTMLInputElement>("label.kv input[readonly]");
  const open = async (id: string) => {
    const card = must([...root.querySelectorAll<HTMLButtonElement>("[data-task]")].find(el => el.dataset.task === id), "exact task card");
    await act(() => card.click());
    await vi.waitFor(() => expect(root.querySelector('[role="dialog"][aria-label="Task: Same title"]')).not.toBeNull());
  };
  const close = async () => {
    const sheet = must(root.querySelector('[role="dialog"][aria-label="Task: Same title"]'), "task sheet");
    await act(() => must(sheet.querySelector<HTMLButtonElement>('button[aria-label="Close"]'), "sheet close").click());
  };
  const poll = async (data: BoardData) => {
    fx.fresh.mockResolvedValueOnce(data);
    await act(async () => fx.poll());
  };
  await vi.waitFor(() => expect(root.querySelectorAll("[data-task]").length).toBe(6));
  const beforeOpen = fx.fresh.mock.calls.filter(call => String(call[1]).endsWith("/board")).length;
  await open(a.id);
  expect(field()?.value, "read-only task sheet should expose the exact confirmed ID").toBe(a.id);
  const id = must(field(), "selectable task ID");
  expect(id.closest("label")?.textContent).toBe("Task ID");
  expect(root.textContent).toContain("You can read this task but not change it.");
  const beforePick = [fx.fresh.mock.calls.length, fx.portal.mock.calls.length];
  await act(() => { id.focus(); id.select(); });
  expect(document.activeElement).toBe(id);
  expect([id.selectionStart, id.selectionEnd]).toEqual([0, a.id.length]);
  expect([fx.fresh.mock.calls.length, fx.portal.mock.calls.length]).toEqual(beforePick);
  expect(fx.fresh.mock.calls.filter(call => String(call[1]).endsWith("/board"))).toHaveLength(beforeOpen);
  await close();
  await open(b.id);
  await vi.waitFor(() => expect(field()?.value).toBe(b.id));
  await close();
  for (const row of malformed) {
    await open(row.id);
    expect(field()).toBeNull();
    await close();
  }

  await open(a.id);
  fx.fresh.mockRejectedValueOnce(new Error("Current Board read refused"));
  await act(async () => fx.poll());
  await vi.waitFor(() => expect(field()).toBeNull());
  await poll(shared());
  await vi.waitFor(() => expect(field()?.value).toBe(a.id));
  for (const unconfirmed of [
    shared([a, { ...a, order: 9 }, b]),
    shared([{ ...a, workspaceId: "elsewhere" }, b]),
    shared([{ ...a, projectId: null }, b]),
    shared([{ ...a, boardId: "other" }, b]),
    { ...shared(), board: { ...shared().board, orgId: "elsewhere" } },
    { ...shared(), board: { ...shared().board, personal: true } },
  ]) {
    await poll(unconfirmed);
    await vi.waitFor(() => expect(field()).toBeNull());
    await poll(shared());
    await vi.waitFor(() => expect(field()?.value).toBe(a.id));
  }

  await poll(shared([b]));
  await vi.waitFor(() => expect(root.querySelector('[role="dialog"][aria-label="Task: Same title"]')).toBeNull());
  expect(field()).toBeNull();
  initial = shared(undefined, true);
  await act(async () => fx.poll());
  await open(b.id);
  const draft = notes();
  await act(() => {
    draft.value = "B's private unsent note";
    draft.dispatchEvent(new Event("input", { bubbles: true }));
  });
  let old!: (data: BoardData) => void;
  fx.fresh.mockImplementationOnce(() => new Promise(resolve => { old = resolve; }));
  await act(() => fx.poll());
  fx.fresh.mockRejectedValueOnce(new Error("Current Board access could not be confirmed"));
  await act(async () => fx.poll());
  await vi.waitFor(() => expect(field()).toBeNull());
  expect(typeof old).toBe("function");
  await act(async () => { old(initial); });
  expect(field()).toBeNull();
  await poll(initial);
  await vi.waitFor(() => expect(field()?.value).toBe(b.id));
  expect(notes()).toBe(draft);
  expect(draft.value).toBe("B's private unsent note");

  try {
    fx.context = { ...context, org: "acct/another-org" };
    await act(() => render(<Board ctx={context} />, root));
    expect(field()).toBeNull();
  } finally {
    fx.context = context;
  }
  expect([...fx.portal.mock.calls.filter(call => call[1] !== "GET"), ...fx.fresh.mock.calls.filter(call => call[0] !== "GET")]).toEqual([]);
});
