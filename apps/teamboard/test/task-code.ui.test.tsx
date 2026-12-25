// @vitest-environment happy-dom
// "Code" on a task (TaskCode.tsx): what the Editor answers, in one quiet section of the real sheet, and nothing where it does not.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Ctx } from "../src/core";

const h = vi.hoisted(() => ({
  offers: true, answer: undefined as unknown, call: vi.fn(), openView: vi.fn(), active: new Set<(a: boolean) => void>(), request: vi.fn(),
}));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  view: { id: "main" }, context: { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" }, settings: {}, kv: { get: async () => undefined, set: async () => {}, delete: async () => {} },
  cap: async (cap: string, op: string) => (cap === "actions.invoke" && op === "list" ? { actions: h.offers ? [{ id: "editor.task.code.v1" }] : [] } : {}),
  call: h.call, ui: { toast() {}, toastError() {}, openView: h.openView, setTitle() {} }, on: () => () => {},
  onActive: (cb: (a: boolean) => void) => { h.active.add(cb); cb(true); return () => { h.active.delete(cb); }; }, activeInterval: () => () => {}, portal: { request: h.request }, request: async () => [],
} }));
vi.mock("../src/live", async (original) => ({ ...(await original<object>()), useLiveSync: () => false }));
vi.mock("../src/sidebar", () => ({ syncSidebar: vi.fn(async () => {}), onSidebarActivate: () => () => {} }));

import { Board } from "../src/Board";
import { readTaskCode, TaskCode } from "../src/TaskCode";

const CTX: Ctx = { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" };
const ANSWER = { files: 2, total: 5, places: [{ path: "src/price.ts", name: "priceOf", line: 12, to: 18 }, { path: "src/price.ts", name: "priceOf", line: 30, to: 31 }, { path: "src/deep/tax.ts", line: 1, to: 4 }, { path: "a.ts", name: "one", line: 1, to: 1 }, { path: "a.ts", name: "two", line: 3, to: 3 }] };
const root = document.body.appendChild(document.createElement("div"));
const settle = async (n = 6) => { for (let i = 0; i < n; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const section = () => document.querySelector<HTMLElement>('section[aria-label="Code"]');
const text = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/g, " ").trim() ?? "";
const asked = () => h.call.mock.calls.filter(([id]) => id === "editor.task.code.v1");
const show = async (id = "tsk_1", title = "Fix price") => { await act(async () => render(<TaskCode task={{ id, title }} />, root)); await settle(); };

beforeEach(() => {
  h.offers = true; h.answer = ANSWER; h.active.clear();
  h.call.mockImplementation(async (id: string) => { if (id !== "editor.task.code.v1") return {}; if (h.answer instanceof Error) throw h.answer; return h.answer; });
  h.request.mockImplementation(async (_a: string, method: string, path: string) => {
    const t = { id: "tsk_1", title: "Fix price", order: 0, boardId: "b1", workspaceId: "ws_1", projectId: "prj_1", column: "todo", notes: "", assignee: null, assigneeLabel: null, due: null, labels: [], fields: {}, createdBy: { id: "u1", name: "T" }, via: null, createdAt: 1, updatedAt: 10, commentCount: 0 };
    if (path.endsWith("/board")) return { board: { id: "b1", orgId: "org_1", workspaceId: "ws_1", projectId: "prj_1", workspace: { id: "ws_1", name: "Team" }, project: { id: "prj_1", name: "Launch" }, onboarded: true, fields: [], columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }] }, tasks: [t], people: [], can: { write: true, delete: true, columns: false } };
    if (path.replace(/^\//, "") === "me") return { user: { id: "u1", name: "T" } };
    if (method === "GET" && /tasks\/tsk_1$/.test(path)) return { task: t, comments: [] };
    return path.includes("/milestones") ? { milestones: [] } : { comments: [] };
  });
});
afterEach(async () => { await act(() => render(null, root)); for (const f of [h.call, h.openView, h.request]) f.mockReset(); });

it("says how many places there are and a few of their names, and opens them in the Editor", async () => {
  await show();
  expect(asked()).toEqual([["editor.task.code.v1", { task: "tsk_1" }]]);
  expect(text(section())).toBe("Code5 places in 2 files, on this device priceOf, tax.ts, oneOpen in Editor");
  await act(async () => { section()?.querySelector("button")?.click(); });
  expect(h.openView).toHaveBeenCalledWith({ app: "dev.mini.editor", view: "main", params: { taskCode: { id: "tsk_1", title: "Fix price" } } });
});

it("counts the commits that name the task, also when no place is kept, and says when there may be more", () => {
  const commits = (n: number) => Array.from({ length: n }, (_, i) => ({ short: `${i}`, sha: `${i}`, subject: "x", at: 1 }));
  expect(readTaskCode({ ...ANSWER, commits: commits(2) })).toEqual({ words: "5 places in 2 files and 2 commits, on this device", names: [] });
  expect(readTaskCode({ files: 0, total: 0, places: [], commits: commits(1) })?.words).toBe("1 commit, on this device");
  expect(readTaskCode({ files: 0, total: 0, places: [], commits: commits(5) })?.words).toBe("the last 5 commits, on this device");
  expect(readTaskCode({ ...ANSWER, commits: "no" })?.words).toBe("5 places in 2 files, on this device");
  expect(readTaskCode({ files: 0, total: 0, places: [], commits: [] })).toBeNull();
});

it("shows nothing when the Editor is not here, will not say, has nothing, or answers something else", async () => {
  h.offers = false; await show();
  expect(section()).toBeNull(); expect(asked()).toHaveLength(0);
  h.offers = true;
  for (const [i, answer] of [new Error("forbidden"), { files: 0, places: [], total: 0 }, null, "no", { files: 1, total: 2 }, { files: "1", places: [], total: 1 }].entries()) {
    h.answer = answer;
    await show(`tsk_x${i}`);
    expect(section()).toBeNull();
  }
});

it("never shows one task's code on another, and drops an answer that comes too late", async () => {
  let late: (v: unknown) => void = () => {};
  h.call.mockImplementationOnce(() => new Promise((done) => { late = done; }));
  await show("tsk_1");
  h.answer = { files: 1, total: 1, places: [{ path: "b.ts", name: "other", line: 1, to: 1 }] };
  await show("tsk_2");
  expect(text(section())).toContain("1 place in 1 file, on this device other");
  late(ANSWER); await settle();
  expect(text(section())).toContain("other");
});

it("reads an answer with care", () => {
  expect(readTaskCode({ files: 1, total: 1, places: [null, { name: 4 }] })).toEqual({ words: "1 place in 1 file, on this device", names: [] });
  expect(readTaskCode(undefined)).toBeNull();
});

it("stands in the open task's sheet", async () => {
  await act(async () => render(<Board ctx={CTX} />, root));
  await vi.waitFor(async () => { await settle(1); expect(root.querySelector("[data-task]")).toBeTruthy(); }, { timeout: 5000 });
  await act(async () => { root.querySelector<HTMLElement>("[data-task]")?.click(); });
  await vi.waitFor(async () => { await settle(1); expect(text(section())).toContain("5 places in 2 files"); }, { timeout: 5000 });
});
