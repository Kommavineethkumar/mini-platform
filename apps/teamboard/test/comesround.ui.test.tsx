// @vitest-environment happy-dom
// Tasks that come round (Labs) on an organisation board: off it leaves no trace; on, a task's menu sets how often, the line at
// the top says when its day has come, and Look adds a copy, skips this time or stops it. Two windows never add it twice.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setOverlayHold, setOverlayReady } from "@mini/kit";
import type { Rule, Rules } from "../src/comesRound";
import type { FieldDef, Task } from "../src/core";

const KEY = "teamboard.round.prj_1";
const h = vi.hoisted(() => ({ request: vi.fn(), toast: vi.fn(), toastError: vi.fn(), get: vi.fn(), set: vi.fn(), kv: new Map<string, unknown>(), settings: {} as Record<string, unknown>, on: new Map<string, Set<(v: unknown) => void>>() }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  view: { id: "main" }, context: { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" }, get settings() { return h.settings; },
  kv: { get: h.get, set: h.set, delete: async () => {} }, ui: { toast: h.toast, toastError: h.toastError, openView() {} },
  on: (type: string, fn: (v: unknown) => void) => { const s = h.on.get(type) ?? new Set(); s.add(fn); h.on.set(type, s); return () => { s.delete(fn); }; },
  onActive: (fn: (v: boolean) => void) => { fn(true); return () => {}; }, activeInterval: () => () => {}, portal: { request: h.request }, request: async () => ({ comments: [] }),
} }));
vi.mock("../src/live", async (original) => ({ ...(await original<object>()), useLiveSync: () => false }));
vi.mock("../src/sidebar", () => ({ syncSidebar: async () => {}, onSidebarActivate: () => () => {} }));

import { Board } from "../src/Board";

const task = (id: string, o: Partial<Task> = {}): Task => ({
  id, title: `Task ${id}`, order: 0, boardId: "b1", workspaceId: "ws_1", projectId: "prj_1", column: "todo", notes: "", assignee: null, assigneeLabel: null, due: null, labels: [], fields: {},
  createdBy: { id: "ana", name: "Ana" }, via: null, createdAt: 1, updatedAt: 1, commentCount: 0, ...o,
});
const rule = (id: string, o: Partial<Rule> = {}): Rule => ({ id: `r_${id}`, task: id, every: { unit: "day", n: 7 }, from: "2026-03-04", next: "2026-03-11", seed: { title: `Task ${id}`, notes: "- [x] Numbers", column: "todo", assignee: null, assigneeLabel: null, labels: ["Money"], fields: {}, updatedAt: 1 }, ...o });
let tasks: Task[] = [], fields: FieldDef[] = [], write = true, offline = false, answers: ("lost" | "refused")[] = [];
const sent: Record<string, unknown>[] = [];
const root = document.createElement("div");
document.body.append(root);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 2, 11, 10) }); // a Wednesday
  h.settings = { labsComesRound: true }; h.kv.clear(); fields = []; write = true; offline = false; answers = []; sent.length = 0;
  h.get.mockImplementation(async (k: string) => structuredClone(h.kv.get(k)));
  h.set.mockImplementation(async (k: string, v: unknown) => { h.kv.set(k, structuredClone(v)); });
  tasks = [task("a", { notes: "- [x] Numbers", labels: ["Money"], assignee: "user:zoe" as Task["assignee"], assigneeLabel: "Zoe", column: "done" }), task("b", { due: "2026-03-13" })];
  h.request.mockImplementation(async (_a: string, method: string, path: string, body: Record<string, unknown>) => {
    if (method === "POST" && path.endsWith("/tasks")) {
      sent.push(body);
      const answer = answers.shift();
      if (answer === "refused") throw Object.assign(new Error("That title is not allowed."), { code: "invalid_input" });
      const made = task(`new${sent.length}`, { ...body, assignee: (body.assignee as Task["assignee"]) ?? null, updatedAt: 9 } as Partial<Task>);
      tasks = [...tasks, made];
      if (answer === "lost") throw Object.assign(new Error("timeout"), { code: "timeout" });
      return { task: structuredClone(made) };
    }
    if (method === "GET" && path.endsWith("/board")) {
      if (offline) throw Object.assign(new Error("offline"), { code: "network_error" });
      return { board: { id: "b1", orgId: "org_1", workspaceId: "ws_1", projectId: "prj_1", workspace: { id: "ws_1", name: "Team" }, project: { id: "prj_1", name: "Launch" }, onboarded: true,
        columns: [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }], fields },
        tasks: structuredClone(tasks), people: [{ id: "ana", name: "Ana", email: "a@x.test", role: "member" }, { id: "zoe", name: "Zoe", email: "z@x.test", role: "member" }], can: { write, columns: false } };
    }
    if (method === "GET" && path.includes("/milestones")) return { milestones: [] };
    if (method === "GET" && path.replace(/^\//, "") === "me") return { user: { id: "ana", name: "Ana" } };
    return {};
  });
});
afterEach(async () => { await act(() => render(null, root)); document.getElementById("mini-overlay-root")?.remove(); setOverlayHold(null); setOverlayReady(null); for (const f of [h.request, h.get, h.set, h.toast, h.toastError]) f.mockReset(); h.on.clear(); vi.useRealTimers(); });

const settle = async () => { for (let i = 0; i < 12; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const mount = async () => { await act(async () => render(<Board ctx={{ account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" }} />, root)); await vi.waitFor(() => expect(root.querySelector("[data-task], .tb-empty")).toBeTruthy()); await settle(); };
const press = async (el: HTMLElement | null | undefined) => { if (!el) throw new Error("nothing to press"); await act(async () => { el.focus(); el.click(); }); await settle(); };
const byText = (text: string, inside: ParentNode = document) => [...inside.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === text);
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"].mini-dialog');
const notice = () => root.querySelector<HTMLElement>(".tb-since");
const rows = () => [...document.querySelectorAll<HTMLElement>(".rnd-row")];
const inRow = (i: number, text: string) => { const r = rows()[i]; return r && byText(text, r); };
const kept = () => (h.kv.get(KEY) as Rules | undefined)?.rules ?? [];
const keep = (...rules: Rule[]) => h.kv.set(KEY, { v: 1, rules });
const tell = async (type: string, v: unknown) => { await act(async () => { for (const fn of h.on.get(type) ?? []) fn(v); }); await settle(); };
const setSettings = async (s: Record<string, unknown>) => { h.settings = s; await tell("settings", s); };
const look = async () => { await press(byText("Look", root)); await vi.waitFor(() => expect(rows().length).toBeGreaterThan(0)); };
const menu = async (id: string) => {
  await press(root.querySelector<HTMLElement>(`[data-task="${id}"]`));
  await vi.waitFor(() => expect(document.querySelector(".mini-sheet")).toBeTruthy(), { timeout: 5000 });
  await settle();
  await press(document.querySelector<HTMLElement>('[aria-label="More task actions"]'));
};
const item = () => [...document.querySelectorAll<HTMLButtonElement>("[role=menuitem]")].find((b) => b.textContent?.startsWith("Comes round…"));
const radio = (label: string) => [...document.querySelectorAll<HTMLLabelElement>(".mini-radio")].find((l) => l.textContent === label)?.querySelector("input");

it("leaves no trace when it is off, reads nothing, and keeps to people who can change the board", async () => {
  keep(rule("a"));
  h.settings = {};
  await mount();
  expect([notice(), h.get.mock.calls.some(([k]) => k === KEY)]).toEqual([null, false]);
  await menu("b");
  expect(item()).toBeUndefined();
  await act(() => render(null, root));
  h.settings = { labsComesRound: true }; write = false;
  await mount();
  expect([notice(), h.get.mock.calls.some(([k]) => k === KEY)]).toEqual([null, false]);
});

it("sets how often from a task's menu, and says that only this device knows", async () => {
  await mount(); await menu("b");
  expect(item()?.textContent).toBe("Comes round…, On this device only");
  await press(item());
  expect(dialog()?.textContent).toContain("Your team does not see it.");
  expect(dialog()?.querySelector("[role=status]")?.textContent).toBe("Next on Fri, Mar 20, then Fri, Mar 27.");
  await press(radio("Every month")); await press(radio("Today, Wed, Mar 11"));
  expect(dialog()?.querySelector("[role=status]")?.textContent).toBe("Next on Sat, Apr 11, then Mon, May 11.");
  await press(byText("Save", dialog() ?? document));
  expect(kept()).toMatchObject([{ task: "b", every: { unit: "month" }, from: "2026-03-11", next: "2026-04-11", seed: { title: "Task b" } }]);
  expect(h.toast).toHaveBeenCalledWith("Every month. Next on Sat, Apr 11.");
  expect([dialog(), notice()]).toEqual([null, null]);
  await press(document.querySelector<HTMLElement>('[aria-label="More task actions"]'));
  expect(item()?.textContent).toContain("Every month. On this device only");
  await press(item());
  await press(byText("Stop it", dialog() ?? document));
  expect(kept()).toEqual([]);
});

it("closes the box when another task is opened under it, and does not bring it back with its own task", async () => {
  await mount(); await menu("b"); await press(item());
  expect(dialog()?.textContent).toContain("Task b");
  await tell("command", { args: { task: "a" } });
  await vi.waitFor(() => expect(document.querySelector<HTMLTextAreaElement>(".mini-sheet .sheet-title")?.value).toBe("Task a"));
  expect(dialog()).toBeNull();
  await tell("command", { args: { task: "b" } });
  await vi.waitFor(() => expect(document.querySelector<HTMLTextAreaElement>(".mini-sheet .sheet-title")?.value).toBe("Task b"));
  expect(dialog()).toBeNull();
});

it("does not take a number of days that is none, and says so when it could not be kept", async () => {
  await mount(); await menu("b"); await press(item());
  await press(radio("Every few days"));
  const days = document.querySelector<HTMLInputElement>('.mini-dialog input[type="number"]');
  const type = async (v: string) => { await act(async () => { if (days) { days.value = v; days.dispatchEvent(new Event("input", { bubbles: true })); } }); };
  await type("0");
  expect(byText("Save", dialog() ?? document)?.disabled).toBe(true);
  await type("3");
  h.set.mockRejectedValue(new Error("The disk is full."));
  await press(byText("Save", dialog() ?? document));
  expect(dialog()?.querySelector("[role=alert]")?.textContent).toContain("could not be kept");
  expect(h.toast).not.toHaveBeenCalled();
});

it("says what comes round today in one line, and adds a copy as Duplicate would, due today", async () => {
  keep(rule("a"), rule("b", { next: "2026-03-18" }));
  await mount();
  expect(notice()?.textContent).toContain("1 task comes round today");
  expect(notice()?.textContent).toContain("Your team does not see it.");
  await look();
  expect(rows()[0]?.textContent).toContain("Every week. The copy goes to To do with Zoe, due today.");
  expect(sent).toHaveLength(0);
  await press(inRow(0, "Add"));
  expect(sent).toMatchObject([{ title: "Task a", column: "todo", notes: "- [ ] Numbers", assignee: "user:zoe", labels: ["Money"], due: "2026-03-11" }]);
  expect(kept()).toMatchObject([{ task: "new1", next: "2026-03-18" }, { task: "b" }]);
  expect(kept()[0]?.trying).toBeUndefined();
  expect(rows()[0]?.textContent).toContain("Added to To do, due today. It comes round again on Wed, Mar 18.");
  expect(document.activeElement?.textContent).toBe("Open");
  expect([notice(), !!root.querySelector('[data-task="new1"]')]).toEqual([null, true]);
  await press(inRow(0, "Open"));
  await vi.waitFor(() => expect(document.querySelector<HTMLTextAreaElement>(".mini-sheet .sheet-title")?.value).toBe("Task a"), { timeout: 5000 });
});

it("skips this time or stops it, each with a way back", async () => {
  keep(rule("a"), rule("b"));
  await mount(); await look();
  await press(inRow(0, "Skip this time")); await press(inRow(1, "Stop"));
  expect(kept()).toMatchObject([{ task: "a", next: "2026-03-18" }]);
  expect(rows().map((r) => r.querySelector(".lst-hint")?.textContent)).toEqual(["Skipped. It comes round again on Wed, Mar 18.", "Stopped. It does not come round any more."]);
  await press(inRow(0, "Undo")); await press(inRow(1, "Undo"));
  expect(kept().map((r) => [r.task, r.next])).toEqual([["a", "2026-03-11"], ["b", "2026-03-11"]]);
  expect(!!inRow(0, "Add") && !!inRow(1, "Add")).toBe(true);
  expect(sent).toHaveLength(0);
});

it("offers one after a long absence, also when the last one is gone, and waits when told not now", async () => {
  keep(rule("gone", { from: "2026-02-02", next: "2026-02-09" }));
  await mount();
  expect(notice()?.textContent).toContain("1 task has come round");
  await look();
  expect(rows()).toHaveLength(1);
  expect(rows()[0]?.textContent).toContain("Its day was Mon, Mar 9. 4 earlier times went by, and are left out.");
  expect(rows()[0]?.textContent).toContain("no longer on this board");
  await press(byText("Close"));
  await press(notice()?.querySelector<HTMLElement>('[aria-label="Not now"]'));
  expect(notice()).toBeNull();
  vi.setSystemTime(new Date(2026, 2, 12, 9)); await tell("visibility", true);
  expect(notice()).toBeTruthy();
});

it("finds the copy after a lost answer, and never sends it twice", async () => {
  keep(rule("a")); answers = ["lost"];
  await mount(); await look();
  await press(inRow(0, "Add"));
  expect(rows()[0]?.textContent).toContain("Added to To do");
  expect([sent.length, kept()[0]?.task]).toEqual([1, "new1"]);
});

it("says why a copy was not added and lets the person try again", async () => {
  keep(rule("a")); answers = ["refused"];
  await mount(); await look();
  await press(inRow(0, "Add"));
  expect(rows()[0]?.querySelector("[role=alert]")?.textContent).toBe("It was not added. That title is not allowed.");
  offline = true;
  await press(inRow(0, "Add"));
  expect(rows()[0]?.querySelector("[role=alert]")?.textContent).toContain("could not be read");
  offline = false;
  await press(inRow(0, "Add"));
  expect([sent.length, rows()[0]?.querySelector("[role=alert]") ?? null]).toEqual([2, null]);
});

it("adds nothing when another window dealt with it, and follows what that window keeps", async () => {
  keep(rule("a"), rule("b"));
  await mount(); await look();
  keep(rule("a", { task: "theirs", next: "2026-03-18" }), rule("b"));
  await press(inRow(0, "Add"));
  expect([sent.length, rows()[0]?.querySelector(".lst-hint")?.textContent]).toEqual([0, "This one was dealt with in another window."]);
  keep(rule("a", { next: "2026-03-18" }), rule("b", { next: "2026-03-18" }));
  await tell("storage.changed", { appId: "dev.mini.teamboard", workspace: "acct/ws_1", key: KEY });
  expect(rows().map((r) => r.querySelector(".lst-hint")?.textContent)).toEqual(["This one was dealt with in another window.", "This one was dealt with in another window."]);
  expect(notice()).toBeNull();
});

it("asks for a field the board needs before a copy can be added", async () => {
  fields = [{ id: "team", name: "Team", type: "text", required: true } as FieldDef];
  keep(rule("a"));
  await mount(); await look();
  expect(inRow(0, "Add")?.disabled).toBe(true);
  const box = rows()[0]?.querySelector<HTMLInputElement>("input.inp");
  await act(async () => { if (box) { box.value = "Money"; box.dispatchEvent(new Event("input", { bubbles: true })); } });
  await press(inRow(0, "Add"));
  expect(sent).toMatchObject([{ fields: { team: "Money" } }]);
});

it("offers nothing, and writes nothing over it, when what is kept cannot be read; rubbish is no rule", async () => {
  h.get.mockImplementation(async (k: string) => { if (k === KEY) throw new Error("The disk is broken."); return undefined; });
  await mount();
  expect(notice()).toBeNull();
  await menu("b");
  expect([item(), h.set.mock.calls.filter(([k]) => k === KEY)]).toEqual([undefined, []]);
  await act(() => render(null, root));
  h.get.mockImplementation(async (k: string) => structuredClone(h.kv.get(k)));
  h.kv.set(KEY, { v: 1, rules: [{ id: 5 }, "x"] });
  await mount();
  expect(notice()).toBeNull();
});

it("shows one line at a time with Since you last looked", async () => {
  h.settings = { labsComesRound: true, labsSinceYou: true };
  h.kv.set("teamboard.seen.prj_1", { v: 1, board: "b1", at: Date.now() - 3_600_000, newest: 1, cut: false, rows: { a: ["todo", "", ""], b: ["todo", "", "2026-03-13"] } });
  keep(rule("a"));
  await mount();
  expect([root.querySelectorAll(".tb-since").length, notice()?.textContent?.includes("Since you last looked")]).toEqual([1, true]);
  await press(byText("Show 1 more", root));
  expect(root.querySelectorAll(".tb-since")).toHaveLength(2);
});

it("goes with its switch while its list is open, keeps the rules, and does not come back by itself", async () => {
  keep(rule("a"));
  await mount(); await look();
  await setSettings({});
  expect([dialog(), notice()]).toEqual([null, null]);
  expect(kept()).toHaveLength(1);
  await setSettings({ labsComesRound: true });
  expect([dialog(), !!notice()]).toEqual([null, true]);
});

it("keeps what the task looks like now, for when it is gone", async () => {
  keep(rule("b", { next: "2026-04-01" }));
  tasks = [task("b", { title: "New name", updatedAt: 7 })];
  await mount();
  expect(kept()[0]?.seed).toMatchObject({ title: "New name", updatedAt: 7 });
});

it("is not offered on a task that repeats by itself, which would be made twice, unless it comes round already", async () => {
  tasks = [task("a", { notes: "Repeats every week on Friday", due: "2026-03-13" })];
  await mount();
  await menu("a");
  expect(item()).toBeUndefined();
  await act(() => render(null, root));
  keep(rule("a", { next: "2026-03-18" }));
  await mount();
  await menu("a");
  expect(item()?.textContent).toContain("Every week");
});
