// @vitest-environment happy-dom
// Stand-up to check-in (Labs) on the real board: off it leaves no trace and asks nothing; on, a walk's summary opens a form
// filled in from the walk, says where it goes, waits for the person to say how it is going, and posts once through Check-ins'
// action. Typed words stay through the walk, a refresh and a failure, and a lost answer is never sent again as if it were new.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { moment } from "./freshAsks";
import type { Task } from "../src/core";

type Ctx = { account?: string; org?: string; workspace: string; project?: string };
const h = vi.hoisted(() => ({
  on: new Map<string, Set<(v: unknown) => void>>(), request: vi.fn(), toast: vi.fn(), toastError: vi.fn(), openView: vi.fn(), cap: vi.fn(),
  settings: {} as Record<string, unknown>, ctx: { workspace: "" } as { account?: string; org?: string; workspace: string; project?: string }, nr: 0,
}));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  view: { id: "main" }, get context() { return h.ctx; }, get settings() { return h.settings; },
  kv: { get: async () => undefined, set: async () => {} }, ui: { toast: h.toast, toastError: h.toastError, openView: h.openView }, cap: h.cap,
  on: (type: string, fn: (v: unknown) => void) => { const s = h.on.get(type) ?? new Set(); s.add(fn); h.on.set(type, s); return () => { s.delete(fn); }; },
  onActive: () => () => {}, activeInterval: () => () => {}, portal: { request: h.request }, request: async () => ({ comments: [] }),
} }));
vi.mock("../src/live", async (original) => ({ ...(await original<object>()), useLiveSync: () => false }));
vi.mock("../src/sidebar", () => ({ syncSidebar: async () => {}, onSidebarActivate: () => () => {} }));

import { Board } from "../src/Board";

const NOW = new Date(2026, 2, 11, 10).getTime();
const task = (id: string, who: string | null, o: Partial<Task> = {}): Task => ({
  id, title: `Task ${id}`, order: 0, boardId: "b1", workspaceId: "ws_1", projectId: "prj_1", column: "todo", notes: "",
  assignee: who ? `user:${who}` as Task["assignee"] : null, assigneeLabel: who, due: null, labels: [], fields: {}, createdBy: { id: "u1", name: "Teammate" },
  via: null, createdAt: 1, updatedAt: NOW - 360_000_000, commentCount: 0, ...o,
});
const people = [{ id: "ana", name: "Ana", email: "a@x.test", role: "member" }, { id: "zoe", name: "Zoe", email: "z@x.test", role: "member" }];
const ON = { labsWalkBoard: true, labsWalkCheckin: true };
let tasks: Task[] = [], canWrite = true, installed = true;
/** What Mini answers to each post, in turn; the last one stays. */
let answers: (() => unknown)[] = [];
let latest: unknown = { items: [] };
let decided: () => unknown = () => ({ status: "allowed" });
const root = document.createElement("div");
document.body.append(root);
const ok = () => ({ status: "ok", output: { update: { id: "u1" } } });
const lost = (code: string) => () => { throw Object.assign(new Error("gone"), { code }); };
const already = (o: object) => () => ({ status: "denied", error: { code: "conflict", message: "Ran.", detail: { reason: "already_ran", ...o } } });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  // Another board for each test: what was typed is kept per board, outside the page.
  h.ctx = { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: `acct/prj_${++h.nr}` };
  h.settings = { ...ON }; canWrite = true; installed = true; answers = [ok]; latest = { items: [] }; decided = () => ({ status: "allowed" });
  tasks = [task("a-doing", "ana", { column: "doing" }), task("z-done", "zoe", { column: "done", updatedAt: NOW - 3_600_000 }), task("z-stuck", "zoe", { labels: ["blocked"] })];
  h.request.mockImplementation(async (_a: string, method: string, path: string) => {
    if (method === "GET" && path.endsWith("/board")) return {
      board: { id: "b1", orgId: "org_1", workspaceId: "ws_1", projectId: h.ctx.project ? "prj_1" : null, workspace: { id: "ws_1", name: "Team" }, project: h.ctx.project ? { id: "prj_1", name: "Launch" } : null, onboarded: true,
        columns: [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }], fields: [] },
      tasks: structuredClone(tasks), people, can: { write: canWrite, columns: true },
    };
    if (method === "GET" && path.includes("/milestones")) return { milestones: [] };
    if (method === "GET" && path.includes("/comments")) return { comments: [] };
    if (method === "GET" && path.replace(/^\//, "") === "me") return { user: { id: "ana", name: "Ana" } };
    return {};
  });
  h.cap.mockImplementation(async (_cap: string, op: string, args: { action?: string }) => {
    if (op === "list") return { actions: installed ? [{ id: "checkin.post.v1" }, { id: "checkin.widget.latest.v1" }] : [] };
    if (op === "wait") return decided();
    if (args.action === "checkin.widget.latest.v1") return { status: "ok", output: latest };
    if (args.action === "checkin.post.v1") return ((answers.length > 1 ? answers.shift() : answers[0]) ?? ok)();
    throw new Error(`not expected: ${op} ${args.action}`);
  });
});
afterEach(async () => {
  await act(() => render(null, root));
  for (const f of [h.request, h.toast, h.toastError, h.openView, h.cap]) f.mockReset();
  h.on.clear(); vi.useRealTimers();
});

const settle = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const mount = async () => {
  const ctx: Ctx = h.ctx;
  await act(async () => render(<Board key={ctx.project ?? "none"} ctx={ctx} />, root));
  await vi.waitFor(() => expect(root.querySelector("[data-task], .tb-empty")).toBeTruthy());
  await settle();
};
const press = async (el: Element | null | undefined) => { if (!(el instanceof HTMLElement)) throw new Error("nothing to press"); await act(async () => { el.focus(); el.click(); }); await settle(); };
const byText = (text: string, inside: ParentNode = document) => [...inside.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);
const view = () => root.querySelector<HTMLElement>('[role="dialog"][aria-label="Walk the board"]');
const form = () => view()?.querySelector<HTMLElement>('[aria-label="Check-in from this walk"]');
const box = (label: string) => {
  const l = [...(form()?.querySelectorAll("label") ?? [])].find((x) => x.textContent === label), el = l && form()?.querySelector(`#${CSS.escape(l.htmlFor)}`);
  if (!(el instanceof HTMLTextAreaElement)) throw new Error(`no box ${label}`);
  return el;
};
const type = async (label: string, text: string) => { const el = box(label); await act(async () => { el.value = text; el.dispatchEvent(new Event("input", { bubbles: true })); }); await settle(); };
const key = async (k: string) => { await act(async () => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await settle(); };
const start = async () => { await press(root.querySelector('button[aria-label="More"]')); await press(byText("Walk the board")); await vi.waitFor(() => expect(view()).toBeTruthy()); await settle(); };
const toSummary = async () => { for (let i = 0; i < 6 && view()?.querySelector(".wb-next"); i++) await press(view()?.querySelector(".wb-next")); expect(view()?.querySelector("h3")?.textContent).toBe("Summary"); };
const OPEN = "Post as a check-in…";
const openForm = async () => { await mount(); await start(); await toSummary(); await press(byText(OPEN)); };
const setSettings = async (s: Record<string, unknown>) => { h.settings = s; await act(async () => { for (const fn of h.on.get("settings") ?? []) fn(s); }); await settle(); };
const refresh = async () => { await act(async () => { for (const fn of h.on.get("visibility") ?? []) { vi.setSystemTime(Date.now() + 1_000); fn(true); } }); await settle(); };
interface Post { action: string; input: { done: string; next: string; blockers: string; health: string }; waitMs: number; idempotencyKey: string }
const posts = (): Post[] => h.cap.mock.calls.filter(([, op, a]) => op === "invoke" && (a as Post).action === "checkin.post.v1").map(([, , a]) => a as Post);

it("leaves no trace and asks nothing when it is off, and does nothing without Walk the board", async () => {
  h.settings = { labsWalkBoard: true };
  await mount(); await start(); await toSummary();
  expect(byText(OPEN)).toBeUndefined();
  expect(byText("Copy summary")).toBeTruthy();
  expect(h.cap.mock.calls.filter(([cap]) => cap !== "storage.kv")).toEqual([]); // the board keeps its own things; Check-ins is not asked for
  await key("Escape");
  await setSettings({ labsWalkCheckin: true });
  await press(root.querySelector('button[aria-label="More"]'));
  expect(byText("Walk the board")).toBeUndefined();
});

it("fills in the form from the walk, says where it goes, and posts once on the press", async () => {
  await openForm();
  expect(document.activeElement).toBe(box("Completed"));
  expect(form()?.textContent).toContain("Posted in your name to the check-ins of “Launch”, where everyone on it can read it.");
  expect([box("Completed").value, box("Up next").value, box("Blockers").value]).toEqual(["- Task z-done\n  Zoe", "- Task a-doing\n  Ana, in progress", "- Task z-stuck\n  Zoe, blocked"]);
  expect(form()?.querySelector('[role="radio"][aria-checked="true"]')).toBeNull();
  await press(byText("Post check-in"));
  expect(form()?.querySelector('[role="alert"]')?.textContent).toContain("Choose how it is going first.");
  expect(posts()).toEqual([]);
  await press(byText("At risk")); await type("Up next", "Ship it");
  const button = byText("Post check-in");
  await act(async () => { button?.focus(); button?.click(); button?.click(); }); await settle();
  expect(posts()).toHaveLength(1);
  expect(posts()[0]).toMatchObject({ input: { done: "- Task z-done\n  Zoe", next: "Ship it", blockers: "- Task z-stuck\n  Zoe, blocked", health: "at_risk" }, waitMs: 0 });
  expect(posts()[0]?.idempotencyKey).toMatch(/^teamboard\.walk:.{30,}$/);
  expect(form()).toBeNull();
  expect(byText(OPEN)).toBeUndefined();
  const said = view()?.querySelector(".wb-ci-said");
  expect(said?.textContent).toContain("Posted to the check-ins of “Launch”.");
  expect(document.activeElement).toBe(said);
  await press(byText("Open Check-ins"));
  expect(h.openView).toHaveBeenCalledWith({ app: "dev.mini.checkin", view: "main" });
  expect(h.request.mock.calls.every(([, method]) => method === "GET")).toBe(true); // no task changed
  // The next walk is another check-in, filled in anew, and how it is going is asked again.
  await press(byText("Leave the walk")); vi.setSystemTime(Date.now() + 60_000); await start(); await toSummary(); await press(byText(OPEN));
  expect(box("Up next").value).toBe("- Task a-doing\n  Ana, in progress");
  expect(form()?.querySelector('[role="radio"][aria-checked="true"]')).toBeNull();
});

it("says that a whole workspace's check-in stays on this device", async () => {
  h.ctx = { account: "acct", org: "acct/org_1", workspace: "acct/ws_x" };
  await openForm();
  expect(form()?.textContent).toContain("Kept in Check-ins on this device, where only you see it");
  expect(form()?.textContent).not.toContain("everyone");
});

it("offers it only to someone who may write on the board", async () => {
  canWrite = false;
  await mount(); await start(); await toSummary();
  expect(byText(OPEN)).toBeUndefined();
});

it("closes the form on the first Escape and the walk on the second, and an arrow inside it moves nobody", async () => {
  await openForm();
  await type("Completed", "Mine");
  byText("Post check-in")?.focus();
  await key("ArrowLeft");
  expect(view()?.querySelector("h3")?.textContent).toBe("Summary");
  await key("Escape");
  expect(form()).toBeNull(); expect(view()).toBeTruthy();
  expect(document.activeElement).toBe(byText(OPEN));
  await press(byText(OPEN));
  expect(box("Completed").value).toBe("Mine");
  await key("Escape"); await key("Escape");
  expect(view()).toBeNull();
});

it("keeps typed words when the walk goes back, the board refreshes or the walk is left, and follows the board in the rest", async () => {
  await openForm();
  await type("Up next", "My own words"); await press(byText("On track"));
  await press(byText("Previous"));
  tasks = [...tasks, task("z-done2", "zoe", { column: "done", updatedAt: NOW - 60_000 })];
  await refresh();
  await toSummary();
  expect(box("Up next").value).toBe("My own words");
  expect(box("Completed").value).toContain("Task z-done2");
  tasks = tasks.filter((t) => t.id !== "z-done");
  await refresh();
  expect(box("Completed").value).toContain("Task z-done\n"); // nothing moves under the reader
  await key("Escape"); await key("Escape");
  vi.setSystemTime(Date.now() + 60_000);
  await start(); await toSummary(); await press(byText(OPEN));
  expect(box("Up next").value).toBe("My own words");
  expect(form()?.textContent).toContain("Holds what you wrote in an earlier walk.");
  expect(form()?.querySelector('[role="radio"][aria-checked="true"]')).toBeNull();
  await press(byText("Fill in from this walk"));
  expect(box("Up next").value).toBe("- Task a-doing\n  Ana, in progress");
});

it("keeps the words when it is turned down, says why, and tries again as a new post", async () => {
  answers = [() => { throw Object.assign(new Error("Guests may not post here."), { code: "forbidden" }); }, ok];
  await openForm(); await type("Completed", "Kept"); await press(byText("On track")); await press(byText("Post check-in"));
  expect(form()?.querySelector('[role="alert"]')?.textContent).toContain("The check-in was not posted. Guests may not post here.");
  expect(box("Completed").value).toBe("Kept");
  await press(byText("Post check-in"));
  const [a, b] = posts();
  expect(a?.idempotencyKey).not.toBe(b?.idempotencyKey);
  expect(view()?.querySelector(".wb-ci-said")).toBeTruthy();
});

it("sends nothing when it is empty, too long, or Check-ins is not here", async () => {
  await openForm(); await press(byText("On track"));
  for (const part of ["Completed", "Up next", "Blockers"]) await type(part, " ");
  await press(byText("Post check-in"));
  expect(form()?.textContent).toContain("There is nothing to post yet.");
  await type("Completed", "x".repeat(10_100));
  expect(form()?.textContent).toMatch(/characters too long for a check-in/);
  await press(byText("Post check-in"));
  await type("Completed", "Fine");
  installed = false; moment();
  await press(byText("Post check-in"));
  expect(form()?.textContent).toContain("Nothing was sent. Check-ins is not installed here, or it is turned off.");
  expect(box("Completed").value).toBe("Fine");
  await key("Escape"); await press(byText(OPEN));
  expect(form()?.textContent).toContain("there is nowhere to post this");
  expect(document.activeElement).toBe(byText("Close", form() ?? document));
  expect(posts()).toEqual([]);
});

it("waits for the person's own OK when a rule asks, and posts the same one after it", async () => {
  let decide: (v: unknown) => void = () => {};
  decided = () => new Promise((r) => { decide = r; });
  answers = [() => ({ status: "pending", request: "r1" }), ok];
  await openForm(); await press(byText("On track")); await press(byText("Post check-in"));
  expect(form()?.textContent).toContain("Waiting for your OK in Requests.");
  expect(box("Completed").readOnly).toBe(true);
  await press(byText("Waiting…"));
  expect(posts()).toHaveLength(1);
  await act(async () => decide({ status: "allowed" })); await settle();
  const [a, b] = posts();
  expect(b).toEqual(a);
  expect(view()?.querySelector(".wb-ci-said")).toBeTruthy();
});

it.each([["denied", "You did not allow it."], ["expired", "It was not allowed in time."]])("posts nothing when the request was %s", async (status, words) => {
  decided = () => ({ status });
  answers = [() => ({ status: "pending", request: "r1" })];
  await openForm(); await press(byText("On track")); await press(byText("Post check-in"));
  expect(form()?.textContent).toContain(`The check-in was not posted. ${words}`);
  expect(posts()).toHaveLength(1);
});

it("does not post after an OK that comes once the switch is off, and says so", async () => {
  let decide: (v: unknown) => void = () => {};
  decided = () => new Promise((r) => { decide = r; });
  answers = [() => ({ status: "pending", request: "r1" }), ok];
  await openForm(); await press(byText("On track")); await press(byText("Post check-in"));
  await setSettings({ labsWalkBoard: true });
  expect(form()).toBeNull(); expect(byText(OPEN)).toBeUndefined(); expect(view()).toBeTruthy();
  await act(async () => decide({ status: "allowed" })); await settle();
  expect(posts()).toHaveLength(1);
  expect(h.toastError).toHaveBeenCalledWith(expect.stringContaining("The check-in was not posted."));
});

it("does not post to another project the person has moved to", async () => {
  let decide: (v: unknown) => void = () => {};
  decided = () => new Promise((r) => { decide = r; });
  answers = [() => ({ status: "pending", request: "r1" }), ok];
  await openForm(); await press(byText("On track")); await press(byText("Post check-in"));
  h.ctx = { ...h.ctx, project: "acct/prj_other" }; await mount();
  expect(view()).toBeNull();
  await act(async () => decide({ status: "allowed" })); await settle();
  expect(posts()).toHaveLength(1);
});

it("asks about the very same post when no answer came, with the words held, also in the next walk", async () => {
  answers = [lost("network_error"), already({ outcome: "ok" })];
  await openForm(); await press(byText("On track")); await press(byText("Post check-in"));
  expect(form()?.textContent).toContain("may already be posted");
  expect(byText("Post check-in")).toBeUndefined(); expect(byText("Post again")).toBeUndefined();
  expect(box("Completed").readOnly).toBe(true);
  await key("Escape"); await key("Escape");
  vi.setSystemTime(Date.now() + 60_000);
  await start(); await toSummary(); await press(byText(OPEN));
  expect(form()?.textContent).toContain("may already be posted");
  await press(byText("Check again"));
  const [a, b] = posts();
  expect(b).toEqual(a);
  expect(view()?.querySelector(".wb-ci-said")).toBeTruthy();
});

it("does not take a no to checking for a no to the post, which may be there already", async () => {
  const said = ["allowed", "denied"];
  decided = () => ({ status: said.shift() });
  answers = [() => ({ status: "pending", request: "r1" }), lost("network_error"), () => ({ status: "pending", request: "r2" })];
  await openForm(); await press(byText("On track")); await press(byText("Post check-in"));
  expect(form()?.textContent).toContain("may already be posted");
  await press(byText("Check again"));
  expect(form()?.textContent).toContain("Mini could not check. You did not allow it.");
  expect(form()?.textContent).toContain("may already be posted");
  expect(byText("Post check-in")).toBeUndefined();
  expect(new Set(posts().map((p) => p.idempotencyKey)).size).toBe(1);
});

it("remembers an earlier post that may be there through a second one that was lost and then turned down", async () => {
  answers = [lost("upstream_error"), lost("network_error"), already({ outcome: "error", errorCode: "forbidden" })];
  await openForm(); await press(byText("On track")); await press(byText("Post check-in"));
  await press(byText("Post again")); await press(byText("Check again"));
  expect(posts()).toHaveLength(3);
  expect(form()?.textContent).toContain("The check-in was not posted. Check-ins turned it down.");
  expect(form()?.textContent).toContain("posting again could make a second one");
  expect(byText("Post check-in")).toBeUndefined();
});

it("looks in Check-ins when that attempt has ended without an answer, and warns before a second one", async () => {
  answers = [lost("upstream_error"), () => { throw Object.assign(new Error("No."), { code: "forbidden" }); }, lost("timeout")];
  await openForm(); await type("Completed", "Shipped the thing"); await press(byText("On track")); await press(byText("Post check-in"));
  expect(form()?.textContent).toContain("posting again could make a second one");
  await press(byText("Check again"));
  expect(form()?.textContent).toContain("The newest check-ins do not show it.");
  expect(posts()).toHaveLength(1);
  await press(byText("Post again"));
  expect(posts()).toHaveLength(2);
  // Turned down this time, but the first one may still be there: the warning stays.
  expect(form()?.textContent).toContain("The check-in was not posted. No.");
  expect(byText("Post check-in")).toBeUndefined();
  expect(form()?.textContent).toContain("posting again could make a second one");
  latest = { items: [{ title: "Ana", subtitle: "On track · Shipped the thing, and 1 more", time: Date.now() }] };
  await press(byText("Check again"));
  expect(posts()).toHaveLength(2);
  expect(view()?.querySelector(".wb-ci-said")).toBeTruthy();
});

it("finds a post whose answer was lost by itself, and tells the person when the walk is already left", async () => {
  let answer: (e: unknown) => void = () => {};
  answers = [() => new Promise((_ok, no) => { answer = no; })];
  await openForm(); await type("Completed", "Shipped"); await press(byText("On track")); await press(byText("Post check-in"));
  expect(byText("Posting…")).toBeTruthy();
  await key("Escape"); await key("Escape");
  expect(view()).toBeNull();
  latest = { items: [{ title: "Ana", subtitle: "On track · Shipped", time: Date.now() }] };
  await act(async () => answer(Object.assign(new Error("gone"), { code: "timeout" }))); await settle();
  expect(h.toast).toHaveBeenCalledWith("Posted to the check-ins of “Launch”.");
  expect(posts()).toHaveLength(1);
});
