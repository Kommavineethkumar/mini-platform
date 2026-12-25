// @vitest-environment happy-dom
// Walk the board (Labs) on the real board: off it leaves no trace; on, More opens it and it goes person by person with the
// buttons and the arrow keys, opens a task above itself, keeps its place through a refresh, marks who is away, ends in a
// summary to copy, writes nothing but the guide on this device, and goes at once when the switch does.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Task } from "../src/core";

const h = vi.hoisted(() => {
  const on = new Map<string, Set<(v: unknown) => void>>();
  const intervals = new Set<() => void>();
  return { request: vi.fn(), toast: vi.fn(), kv: new Map<string, unknown>(), kvGet: vi.fn(), kvSet: vi.fn(), settings: {} as Record<string, unknown>, on, intervals };
});
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  view: { id: "main" }, context: { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" },
  get settings() { return h.settings; },
  kv: { get: h.kvGet, set: h.kvSet }, ui: { toast: h.toast, toastError: h.toast, openView() {} },
  on: (type: string, fn: (v: unknown) => void) => { const s = h.on.get(type) ?? new Set(); s.add(fn); h.on.set(type, s); return () => { s.delete(fn); }; },
  onActive: () => () => {}, activeInterval: (fn: () => void) => { h.intervals.add(fn); return () => { h.intervals.delete(fn); }; }, portal: { request: h.request }, request: async () => ({ comments: [] }),
} }));
vi.mock("../src/live", async (original) => ({ ...(await original<object>()), useLiveSync: () => false }));
vi.mock("../src/sidebar", () => ({ syncSidebar: async () => {}, onSidebarActivate: () => () => {} }));

import { Board } from "../src/Board";

const NOW = new Date(2026, 2, 11, 10).getTime(); // a Wednesday, 10:00 wherever this runs (vi.waitFor moves the clock on a little)
const HOUR = 3_600_000;
const task = (id: string, who: string | null, o: Partial<Task> = {}): Task => ({
  id, title: `Task ${id}`, order: 0, boardId: "b1", workspaceId: "ws_1", projectId: "prj_1", column: "todo", notes: "",
  assignee: who ? `user:${who}` as Task["assignee"] : null, assigneeLabel: who, due: null, labels: [], fields: {}, createdBy: { id: "u1", name: "Teammate" },
  via: null, createdAt: 1, updatedAt: NOW - 100 * HOUR, commentCount: 0, ...o,
});
const people = [{ id: "ana", name: "Ana", email: "a@x.test", role: "member" }, { id: "zoe", name: "Zoe", email: "z@x.test", role: "member" }];
let tasks: Task[] = [];
let failing = false;
const root = document.createElement("div");
document.body.append(root);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  failing = false; h.settings = { labsWalkBoard: true }; h.kv.clear();
  h.kvGet.mockImplementation(async (k: string) => h.kv.get(k));
  h.kvSet.mockImplementation(async (k: string, v: unknown) => { h.kv.set(k, v); });
  tasks = [
    task("a-doing", "ana", { column: "doing" }), task("a-next", "ana"), task("a-late", "ana", { column: "doing", due: "2026-03-09" }),
    task("z-done", "zoe", { column: "done", updatedAt: NOW - 5 * HOUR }), task("z-next", "zoe"), task("free", null),
  ];
  h.request.mockImplementation(async (_a: string, method: string, path: string) => {
    if (failing) throw new Error("offline");
    if (method === "GET" && path.endsWith("/board")) return {
      board: { id: "b1", orgId: "org_1", workspaceId: "ws_1", projectId: "prj_1", workspace: { id: "ws_1", name: "Team" }, project: { id: "prj_1", name: "Launch" }, onboarded: true,
        columns: [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }], fields: [] },
      tasks: structuredClone(tasks), people, can: { write: true, columns: true },
    };
    if (method === "GET" && path.includes("/milestones")) return { milestones: [] };
    if (method === "GET" && path.includes("/comments")) return { comments: [] };
    if (method === "GET" && path.replace(/^\//, "") === "me") return { user: { id: "ana", name: "Ana" } };
    return {};
  });
});
afterEach(async () => {
  await act(() => render(null, root));
  h.request.mockReset(); h.toast.mockReset(); h.kvGet.mockReset(); h.kvSet.mockReset(); h.on.clear(); h.intervals.clear();
  vi.restoreAllMocks(); vi.useRealTimers();
});

const clipboard = (to: { writeText: (t: string) => Promise<void> }) => vi.spyOn(navigator, "clipboard", "get").mockReturnValue(to as unknown as Clipboard);
const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const mount = async () => {
  await act(async () => render(<Board ctx={{ account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" }} />, root));
  await vi.waitFor(() => expect(root.querySelector("[data-task], .tb-empty")).toBeTruthy());
  await settle();
};
const press = async (el: Element | null | undefined) => { if (!(el instanceof HTMLElement)) throw new Error("nothing to press"); await act(async () => { el.focus(); el.click(); }); await settle(); };
const byText = (text: string, inside: ParentNode = document) => [...inside.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);
const more = () => press(root.querySelector('button[aria-label="More"]'));
const view = () => root.querySelector<HTMLElement>('[role="dialog"][aria-label="Walk the board"]');
const start = async () => { await more(); await press(byText("Walk the board")); await vi.waitFor(() => expect(view()).toBeTruthy()); await settle(); };
const who = () => view()?.querySelector("h3")?.textContent;
const nextButton = () => view()?.querySelector(".wb-next");
const key = async (k: string, target: EventTarget = document.activeElement ?? document.body, init: KeyboardEventInit = {}) => {
  await act(async () => { target.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...init })); }); await settle();
};
const setSettings = async (s: Record<string, unknown>) => { h.settings = s; await act(async () => { for (const fn of h.on.get("settings") ?? []) fn(s); }); await settle(); };
const refresh = async () => { await act(async () => { for (const fn of h.on.get("visibility") ?? []) { vi.setSystemTime(Date.now() + 1_000); fn(true); } }); await settle(); };

it("leaves no trace when it is off, and closes for good when it is turned off mid-walk", async () => {
  h.settings = {};
  await mount(); await more();
  expect(byText("Walk the board")).toBeUndefined();
  await key("Escape");
  expect(h.kvGet.mock.calls.some(([k]) => k === "teamboard.walk")).toBe(false);
  await setSettings({ labsWalkBoard: true });
  await start();
  const timers = h.intervals.size;
  await setSettings({ labsWalkBoard: false });
  expect(view()).toBeNull();
  expect(h.intervals.size).toBe(timers - 1);
  await key("ArrowRight");
  await setSettings({ labsWalkBoard: true });
  expect(view()).toBeNull(); // turning it on again does not bring the walk back
});

it("goes one person at a time and shows what each is on, in words", async () => {
  await mount(); await start();
  expect(who()).toBe("Ana (you)");
  expect(document.activeElement).toBe(nextButton());
  const heads = () => [...(view()?.querySelectorAll("h4") ?? [])].map((e) => e.textContent?.trim());
  expect(heads()).toEqual(["In progress 1", "Blocked or overdue 1", "Next 1"]);
  await press(nextButton());
  expect(who()).toBe("Zoe");
  expect(document.activeElement).toBe(nextButton());
  expect(heads()).toEqual(["Done, changed since yesterday 1", "Next 1"]);
  await key("ArrowRight"); expect(who()).toBe("Unassigned");
  await key("ArrowLeft"); expect(who()).toBe("Zoe");
  await key("ArrowRight", document.activeElement ?? document.body, { altKey: true }); expect(who()).toBe("Zoe");
  await key("ArrowRight", view()?.querySelector("select") ?? undefined); expect(who()).toBe("Zoe"); // the guide's own arrows
  await press(byText("Ana (you)", view() ?? document)); expect(who()).toBe("Ana (you)");
  expect(view()?.querySelector('[aria-live="polite"]')?.textContent).toContain("Ana (you), 1 of 3.");
  await key("Escape");
  expect(view()).toBeNull();
});

it("counts, goes back and shares out time only when there is someone else to walk to", async () => {
  tasks = [task("a-doing", "ana", { column: "doing" }), task("a-late", "ana", { due: "2026-03-09" }), task("a-later", "ana", { due: "2026-03-02" })];
  await mount(); await start();
  const foot = () => view()?.querySelector(".wb-foot")?.textContent ?? "";
  expect(foot()).not.toMatch(/Previous|1 of 1|min each/);
  expect(foot()).toContain("Time guide");
  const held = [...(view()?.querySelectorAll('[aria-label="Blocked or overdue"] [data-lab-task]') ?? [])].map((e) => e.getAttribute("data-lab-task"));
  expect(held).toEqual(["a-later", "a-late"]); // the longest overdue first
  await press(nextButton());
  expect(view()?.textContent).toContain("This walk took under a minute.");
  await press(byText("Previous", view() ?? document)); expect(who()).toBe("Ana (you)");
});

it("keeps the board's single keys quiet underneath, and opens a task above itself", async () => {
  await mount(); await start();
  await key("c"); expect(root.querySelector(".quick")).toBeNull();
  await key("v"); expect(root.querySelector(".tv")).toBeNull();
  await press(view()?.querySelector('[data-lab-task="a-doing"]'));
  await vi.waitFor(() => expect(root.querySelector(".mini-sheet")).toBeTruthy());
  await key("ArrowRight", document.body); expect(who()).toBe("Ana (you)"); // the sheet has the keyboard
  await key("Escape");
  expect(root.querySelector(".mini-sheet")).toBeNull();
  expect(who()).toBe("Ana (you)"); // one Escape closes one layer
});

it("keeps its place when a refresh adds someone before, empties the person shown, or fails", async () => {
  await mount(); await start(); await press(nextButton());
  expect(who()).toBe("Zoe");
  tasks = [task("b1", "bea"), ...tasks.filter((t) => t.assigneeLabel !== "zoe")];
  await refresh();
  expect(who()).toBe("Zoe");
  expect(view()?.textContent).toContain("Nothing to go over on this board right now.");
  expect(view()?.querySelector(".wb-guide")?.textContent).toContain("3 of 4");
  failing = true; await refresh();
  expect(who()).toBe("Zoe");
  expect(view()?.textContent).toContain("this is the last confirmed board");
});

it("passes over who is away, and ends in a summary that can be copied", async () => {
  const writeText = vi.fn(async (_t: string) => {});
  clipboard({ writeText });
  await mount(); await start();
  await press(byText("Mark who is away", view() ?? document));
  const zoe = byText("Zoe", view() ?? document);
  expect(zoe?.getAttribute("aria-pressed")).toBe("false");
  await press(zoe);
  expect(who()).toBe("Ana (you)"); // marking does not jump
  await press(byText("Mark who is away", view() ?? document));
  await press(nextButton()); expect(who()).toBe("Unassigned");
  vi.setSystemTime(NOW + 12.5 * 60_000);
  await press(nextButton());
  expect(who()).toBe("Summary");
  expect(document.activeElement?.textContent).toBe("Summary");
  await press(byText("Copy summary"));
  expect(writeText).toHaveBeenCalledOnce();
  const text = String(writeText.mock.calls[0]?.[0]);
  expect(text).toContain("Stand-up, Team · Launch,");
  expect(text).toContain("Time: 12 min\nWent through: Ana (you), Unassigned\nAway: Zoe\nIn progress: 1\nBlocked or overdue: 1\nDone, changed since yesterday: 1\nNext: 3");
  expect(text).toContain("- Task a-late (Ana (you)): overdue 2 days");
  expect(h.request.mock.calls.every(([, method]) => method === "GET")).toBe(true); // it changed no task and told nobody
});

it("moves on when the person shown is marked away, and shows the text when copying is refused", async () => {
  clipboard({ writeText: async () => { throw new Error("no"); } });
  await mount(); await start();
  await press(byText("Mark away", view() ?? document));
  expect(who()).toBe("Zoe");
  expect(document.activeElement).toBe(nextButton());
  await press([...(view()?.querySelectorAll(".wb-name") ?? [])][0]);
  expect(view()?.textContent).toContain("Marked away for this walk.");
  await press(byText("Bring back", view() ?? document));
  await press(nextButton()); await press(nextButton()); await press(nextButton());
  await press(byText("Copy summary"));
  expect(view()?.querySelector("textarea")?.value).toContain("Stand-up, Team · Launch");
  expect(view()?.querySelector('[role="alert"]')?.textContent).toContain("Copying is not available here.");
});

it("remembers the guide on this device, reads it forgivingly, and says when time is past it without alarm", async () => {
  h.kv.set("teamboard.walk", { guide: "lots" });
  await mount(); await start();
  const guide = () => view()?.querySelector<HTMLSelectElement>('select[aria-label="Guide per person"]');
  expect(guide()?.value).toBe("2");
  vi.setSystemTime(NOW + 3.5 * 60_000);
  await act(async () => { for (const fn of h.intervals) fn(); }); await settle();
  expect(view()?.querySelector('[role="timer"]')?.textContent).toBe("3 min");
  expect(view()?.querySelector(".wb-guide")?.textContent).toContain("Past 2 min");
  await act(async () => { const s = guide(); if (s) { s.value = "0"; s.dispatchEvent(new Event("change", { bubbles: true })); } }); await settle();
  expect(h.kvSet).toHaveBeenCalledWith("teamboard.walk", { guide: 0 }, "acct/ws_1");
  expect(view()?.querySelector(".wb-bar")).toBeNull();
});

it("is not offered on an empty board, and shows every task whatever the board's filters say", async () => {
  tasks = [];
  await mount(); await more();
  expect(byText("Walk the board")).toBeUndefined();
  await act(() => render(null, root));
  tasks = [task("a", "ana", { column: "doing" }), task("b", "ana", { due: "2026-03-09" })];
  await mount();
  await press(byText("Filters", root)); await press(root.querySelector<HTMLElement>('[aria-label="Quick filters"] button') ?? undefined);
  expect(root.querySelector('[data-task="a"]')).toBeNull();
  await start();
  expect(view()?.querySelector('[data-lab-task="a"]')).toBeTruthy();
  expect(view()?.textContent).toContain("The board's filters do not apply here.");
});

it("does not send the keyboard to a card behind it when the task it was on goes away", async () => {
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  await mount(); await start();
  const mine = view()?.querySelector<HTMLElement>('[data-lab-task="a-next"]');
  mine?.focus();
  expect(document.activeElement).toBe(mine);
  tasks = tasks.filter((t) => t.id !== "a-next");
  await refresh();
  expect(view()?.querySelector('[data-lab-task="a-next"]')).toBeNull();
  // Nothing outside the walk has it: it is on what is nearest to the task in the walk itself.
  expect(view()?.contains(document.activeElement)).toBe(true);
});
