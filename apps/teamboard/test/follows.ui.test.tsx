// @vitest-environment happy-dom
// Following a task on the real shared board, with real rooms and the SDK's real messages: Ana's window is the board, Asha and Priya
// are teammates on devices of their own.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Ctx, Task } from "../src/core";
import { followKey, followOf } from "../src/follows";
import { followNet } from "./followNet";
import { device, teamNet, teamScope } from "./team";

const h = vi.hoisted(() => ({ request: vi.fn(), collab: undefined as unknown, messages: undefined as unknown, toast: vi.fn(), toastError: vi.fn() }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  view: { id: "main" }, context: { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" }, settings: {},
  get collab() { return h.collab; }, get messages() { return h.messages; },
  kv: { get: async () => undefined, set: async () => {}, delete: async () => {} }, call: async () => ({}), ui: { toast: h.toast, toastError: h.toastError, openView() {} },
  on: () => () => {}, onActive: () => () => {}, activeInterval: () => () => {}, portal: { request: h.request }, request: async () => ({}),
} }));
vi.mock("../src/live", async (original) => ({ ...(await original<object>()), useLiveSync: () => false }));
vi.mock("../src/sidebar", () => ({ syncSidebar: vi.fn(async () => {}), onSidebarActivate: () => () => {} }));

import { Board } from "../src/Board";

const ANA = { id: "ana", name: "Ana" }, ASHA = { id: "asha", name: "Asha" }, PRIYA = { id: "priya", name: "Priya" };
const ROOM = "board.follows";
const SHARED: Ctx = { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" };
const root = document.body.appendChild(document.createElement("div"));
let net = teamNet(), portal = followNet(), tasks: Task[] = [], refuse = false;
const open: { close(): void }[] = [];

beforeEach(() => {
  net = teamNet(); portal = followNet(); refuse = false;
  tasks = [1, 2, 3].map((n) => ({
    id: `t${n}`, title: `Task ${n}`, order: n, boardId: "b1", workspaceId: "ws_1", projectId: "prj_1", column: "todo", notes: "", assignee: null, assigneeLabel: null, due: null, labels: [], fields: {},
    createdBy: { id: "u1", name: "Teammate" }, via: null, createdAt: 1, updatedAt: 10, commentCount: 0,
  }));
  h.collab = device(net, teamScope(ANA)); h.messages = portal.api("ana");
  h.request.mockImplementation(async (_a: string, method: string, path: string, body?: Record<string, unknown>) => {
    if (method === "GET" && path.endsWith("/board")) return {
      board: { id: "b1", orgId: "org_1", workspaceId: "ws_1", projectId: "prj_1", workspace: { id: "ws_1", name: "Team" }, project: { id: "prj_1", name: "Launch" }, onboarded: true, fields: [], columns: [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }] },
      tasks, people: [ANA, ASHA, PRIYA].map((p) => ({ ...p, email: `${p.id}@x.test`, role: "member" })), can: { write: true, columns: false },
    };
    if (method === "GET" && path.replace(/^\//, "") === "me") return { user: ANA };
    if (path.endsWith("/comments")) return method === "POST" ? { comment: { id: "c1", taskId: "t1", author: ANA, via: null, createdAt: 5, ...body } } : { comments: [] };
    const id = /(?:^|\/)tasks\/([^/]+)\/move$/.exec(path)?.[1];
    if (id) {
      if (refuse) throw Object.assign(new Error("Refused."), { status: 403 });
      tasks = tasks.map((t) => (t.id === id ? { ...t, column: String(body?.column), updatedAt: t.updatedAt + 1 } : t));
      return { task: tasks.find((t) => t.id === id) };
    }
    return path.includes("/milestones") ? { milestones: [] } : {};
  });
});
afterEach(async () => { for (const r of open.splice(0)) r.close(); await act(() => render(null, root)); h.request.mockReset(); h.toast.mockReset(); h.toastError.mockReset(); });

const settle = async () => { for (let i = 0; i < 12; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const mount = async () => { await act(async () => render(<Board ctx={SHARED} />, root)); await vi.waitFor(() => expect(root.querySelector("[data-task]")).toBeTruthy()); await settle(); };
const teammate = async (who: { id: string; name: string }) => { const room = await device(net, teamScope(who)).room(ROOM); open.push(room); return room; };
const follow = async (who: { id: string; name: string }, task: string) => { const room = await teammate(who); await act(async () => { await room.update(followKey(task, who.id), followOf(task, who.id, 1)); }); await settle(); return room; };
const card = (id: string) => root.querySelector<HTMLElement>(`[data-task="${id}"]`);
const press = async (el: Element | null | undefined) => { if (!el) throw new Error("not there"); await act(async () => (el as HTMLElement).click()); await settle(); };
/** The sheet is a part of its own that loads on the first press. */
const openTask = async (id: string) => { await press(card(id)); await vi.waitFor(() => expect(document.querySelector(".sheet-sub")).toBeTruthy()); await settle(); };
const button = () => document.querySelector<HTMLButtonElement>(".sheet-sub .follow .btn");
const chip = () => [...root.querySelectorAll<HTMLElement>('[aria-label="Quick filters"] button')].find((b) => b.textContent?.startsWith("Following"));
const move = async (id: string, key = "ArrowRight") => { await act(async () => { card(id)?.dispatchEvent(new KeyboardEvent("keydown", { key, altKey: true, bubbles: true })); }); await settle(); };

it("follows and unfollows a task from the open task, with a mark on its card and a filter while something is followed", async () => {
  await mount();
  expect(chip()).toBeUndefined();
  await openTask("t2");
  expect([button()?.textContent, button()?.getAttribute("aria-label"), button()?.getAttribute("aria-pressed")]).toEqual(["Follow", "Follow this task", "false"]);
  await press(button());
  expect(Object.keys(net.stored(ROOM))).toEqual(["f:t2:ana"]);
  expect([button()?.textContent, button()?.getAttribute("aria-pressed")]).toEqual(["Following", "true"]);
  expect([card("t1"), card("t2")].map((c) => c?.querySelector(".follow-mark")?.textContent)).toEqual([undefined, "You follow this"]);
  await press(chip());
  expect([...root.querySelectorAll("[data-task]")].map((c) => c.getAttribute("data-task"))).toEqual(["t2"]);
  await press(button());
  expect(net.stored(ROOM)).toEqual({});
  expect(chip()).toBeUndefined();
  expect(root.querySelectorAll("[data-task]")).toHaveLength(3);
});

it("shows a teammate who follows, and tells them once when the task moves, never the one who moved it", async () => {
  await mount();
  await follow(PRIYA, "t1");
  await openTask("t1");
  expect(document.querySelector(".follow-who")?.textContent).toBe("Priya follows this");
  await press(button());
  expect(document.querySelector(".follow-who")?.textContent).toBe("You and Priya follow this");
  await move("t1");
  await vi.waitFor(() => expect(portal.inbox).toEqual([{ to: "priya", title: "the task “Task 1”" }]));
  expect(portal.bodies[0]).toMatch(/^@\{user:priya\}: Moved from To do to Doing\.\nmini:\/\/open/);
  expect(portal.convs[0]?.scope).toEqual({ kind: "project", id: "prj_1" });
  await move("t2");
  expect(portal.bodies).toHaveLength(1);
});

it("tells followers of a comment", async () => {
  await mount();
  await follow(PRIYA, "t1");
  await openTask("t1");
  const box = document.querySelector<HTMLInputElement>('[aria-label="Write a comment"]');
  await act(async () => { if (box) { box.value = "The page is up"; box.dispatchEvent(new InputEvent("input", { bubbles: true })); } });
  await press([...document.querySelectorAll("button")].find((b) => b.textContent === "Comment" || b.getAttribute("aria-label") === "Post comment" || b.textContent === "Post"));
  await vi.waitFor(() => expect(portal.bodies[0]).toMatch(/^@\{user:priya\}: New comment: “The page is up”\n/));
});

it("tells nobody when the move is refused", async () => {
  await mount();
  await follow(PRIYA, "t1");
  refuse = true;
  await move("t1");
  expect(h.request.mock.calls.some((c) => String(c[2]).endsWith("/move"))).toBe(true);
  expect(portal.bodies).toEqual([]);
});

it("keeps the move and says so in one line when a follower could not be told", async () => {
  await mount();
  await follow(PRIYA, "t1");
  portal.refuse = true;
  await move("t1");
  await vi.waitFor(() => expect(h.toast).toHaveBeenCalledWith("Saved, but Priya, who follows this task, could not be told."));
  expect(tasks[0]?.column).toBe("doing");
});

it("names whom that change was for when one that waited for a connection is refused, not whom the first one was for", async () => {
  await mount();
  const priya = await follow(PRIYA, "t1");
  await move("t1");
  await vi.waitFor(() => expect(portal.bodies).toHaveLength(1));
  await act(async () => { await priya.remove(followKey("t1", "priya")); });
  await follow(ASHA, "t1");
  portal.away = true;
  await move("t1");
  await vi.waitFor(async () => expect(await (h.messages as { pending(): Promise<unknown[]> }).pending()).toHaveLength(1));
  expect(h.toast).not.toHaveBeenCalled();
  portal.away = false; portal.refuse = true;
  await act(async () => { await (h.messages as { flush(): Promise<void> }).flush(); }); await settle();
  expect(h.toast.mock.calls.map((c) => c[0])).toEqual(["Saved, but Asha, who follows this task, could not be told."]);
});

it("puts the button back when following was not kept, and does not believe an entry written for somebody else", async () => {
  await mount();
  const asha = await teammate(ASHA);
  await act(async () => { await asha.update(followKey("t1", "priya"), followOf("t1", "priya", 1)); await asha.update("f:t1:asha", { t: "follow", v: 9 }); }); await settle();
  await openTask("t1");
  expect(document.querySelector(".follow-who")).toBeNull();
  net.refuse("forbidden");
  await press(button());
  expect(button()?.textContent).toBe("Follow");
  expect(h.toastError).toHaveBeenCalledWith("This task could not be followed. Check your connection and try again.");
});

it("shows someone who can only view who follows, without a button", async () => {
  h.collab = device(net, teamScope(ANA, "viewer"));
  await mount();
  await follow(PRIYA, "t1");
  await openTask("t1");
  expect(button()).toBeNull();
  expect(document.querySelector(".follow-who")?.textContent).toBe("Priya follows this");
});

it("offers nothing where this Mini has no messages", async () => {
  h.messages = undefined;
  await mount();
  await openTask("t1");
  expect(document.querySelector(".follow")).toBeNull();
});
