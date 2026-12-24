// @vitest-environment happy-dom
// Room in a column (Labs) on a personal board: off it leaves no trace and reads nothing; on, a column's count opens a small
// panel, the header says in words when the column holds too many, nothing is blocked, and the number stays on this device.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Task } from "../src/core";
import { personalKey, type PersonalState } from "../src/personal";

const WS = "local:ws_r", KEY = "teamboard.columnroom.workspace";
const h = vi.hoisted(() => ({ kv: new Map<string, unknown>(), get: vi.fn(), set: vi.fn(), toastError: vi.fn(), settings: {} as Record<string, unknown>, on: new Map<string, Set<(v: unknown) => void>>() }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  view: { id: "main" }, context: { workspace: "local:ws_r" }, get settings() { return h.settings; },
  kv: { get: h.get, set: h.set, delete: async (k: string) => { h.kv.delete(k); } }, ui: { toast() {}, toastError: h.toastError, openView() {} }, call: async () => ({}),
  on: (type: string, fn: (v: unknown) => void) => { const s = h.on.get(type) ?? new Set(); s.add(fn); h.on.set(type, s); return () => { s.delete(fn); }; },
  onActive: () => () => {}, activeInterval: () => () => {},
} }));

import { Board } from "../src/Board";

const task = (id: string, column: string, o: Partial<Task> = {}): Task => ({
  id, title: `Task ${id}`, order: 0, boardId: personalKey(WS), workspaceId: WS, projectId: null, column, notes: "", assignee: null, assigneeLabel: null,
  due: null, labels: [], fields: {}, createdBy: { id: "me", name: "You" }, via: null, createdAt: 1, updatedAt: 1, commentCount: 0, ...o,
});
const root = document.createElement("div");
document.body.append(root);

beforeEach(() => {
  h.settings = { labsColumnRoom: true }; h.kv.clear();
  h.get.mockImplementation(async (k: string) => (h.kv.has(k) ? structuredClone(h.kv.get(k)) : undefined));
  h.set.mockImplementation(async (k: string, v: unknown) => { h.kv.set(k, structuredClone(v)); });
  h.kv.set(personalKey(WS), { v: 1, seq: 9, createdAt: 1, tasks: [task("a", "todo"), task("b", "doing"), task("c", "doing", { order: 1 }), task("d", "done")], comments: [] } satisfies PersonalState);
});
afterEach(async () => { await act(() => render(null, root)); h.get.mockReset(); h.set.mockReset(); h.toastError.mockReset(); h.on.clear(); });

const settle = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const mount = async () => { await act(async () => render(<Board ctx={{ workspace: WS }} />, root)); await vi.waitFor(() => expect(root.querySelector("[data-task]")).toBeTruthy()); await settle(); };
const column = (name: string) => [...root.querySelectorAll<HTMLElement>(".col")].find((c) => c.querySelector(".name")?.textContent === name);
const count = (name: string) => column(name)?.querySelector<HTMLButtonElement>(".col-room");
const panel = () => document.querySelector<HTMLElement>('[role="dialog"][aria-label^="How many cards"]');
const field = () => panel()?.querySelector<HTMLInputElement>("input");
const press = async (el: HTMLElement | null | undefined) => { if (!el) throw new Error("nothing to press"); await act(async () => { el.focus(); el.click(); }); await settle(); };
const inPanel = (text: string) => [...(panel()?.querySelectorAll<HTMLElement>("button") ?? [])].find((b) => b.textContent?.trim() === text);
const set = async (name: string, value: string) => {
  await press(count(name));
  await act(async () => { const f = field(); if (!f) throw new Error("no field"); f.value = value; f.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { panel()?.querySelector("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); }); await settle();
};
const altRight = async (id: string) => { await act(async () => { root.querySelector(`[data-task="${id}"]`)?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", altKey: true, bubbles: true, cancelable: true })); }); await settle(); };
const setSettings = async (s: Record<string, unknown>) => { h.settings = s; await act(async () => { for (const fn of h.on.get("settings") ?? []) fn(s); }); await settle(); };

it("leaves no trace and reads nothing when it is off", async () => {
  h.settings = {}; h.kv.set(KEY, { columns: { doing: 1 } });
  await mount();
  expect([root.querySelectorAll(".col-room, .col-over, [data-room-over]").length, column("Doing")?.querySelector(".col-count")?.textContent]).toEqual([0, "2"]);
  expect(h.get.mock.calls.some(([k]) => k === KEY)).toBe(false);
});

it("sets a number from the header, for every column but Done, and keeps it on this device", async () => {
  await mount();
  expect([count("Done"), count("Doing")?.textContent, count("To do")?.textContent]).toEqual([undefined, "2", "1"].map((x) => x ?? null));
  await press(count("Doing"));
  expect(document.activeElement).toBe(field());
  expect(panel()?.textContent).toContain("Nobody else on the board sees it");
  expect(inPanel("Remove the number")).toBeUndefined();
  await act(async () => { field()?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); }); await settle();
  expect([panel(), document.activeElement]).toEqual([null, count("Doing")]);
  await set("Doing", "2");
  expect([panel(), count("Doing")?.textContent, column("Doing")?.dataset.roomOver]).toEqual([null, "2 of 2", undefined]);
  expect(h.kv.get(KEY)).toEqual({ columns: { doing: 2 } });
  expect(document.activeElement).toBe(count("Doing"));
});

it("says when a column holds too many, and lets a card in all the same", async () => {
  h.kv.set(KEY, { columns: { doing: 2, done: 1, gone: 4 } });
  await mount();
  expect(count("Doing")?.textContent).toBe("2 of 2");
  await altRight("a");
  expect(column("Doing")?.querySelector('[data-task="a"]')).toBeTruthy();
  expect(count("Doing")?.textContent).toBe("3 of 2 1 over");
  expect(count("Doing")?.getAttribute("aria-label")).toBe("Doing: 3 cards, and you want at most 2. 1 over. Change how many it should hold");
  expect([column("Doing")?.dataset.roomOver, column("Doing")?.getAttribute("aria-label")]).toEqual(["", "Doing, 3 tasks, 1 over"]);
  expect(root.querySelector(".tb-undo-msg")?.textContent).toBe("Moved to Doing · 1 over · Task a");
  expect(root.querySelector('.tb-sr[aria-live="polite"]')?.textContent).toContain("Doing now holds 3, 1 over the 2 you set.");
  await altRight("b"); // into Done, which has no number
  expect([count("Doing")?.textContent, root.querySelector(".tb-undo-msg")?.textContent]).toEqual(["2 of 2", "Moved to Done · Task b"]);
});

it("counts every card while the board is filtered", async () => {
  h.kv.set(KEY, { columns: { doing: 1 } });
  await mount();
  await act(async () => { const s = root.querySelector<HTMLInputElement>('input[aria-label="Search tasks"]'); if (!s) throw new Error("no search"); s.value = "Task b"; s.dispatchEvent(new Event("input", { bubbles: true })); }); await settle();
  expect(count("Doing")?.textContent).toBe("1 shown, 2 of 1 1 over");
});

it("refuses anything but a whole number, and an empty field or Remove takes the number away", async () => {
  await mount(); await set("Doing", "0");
  expect(panel()?.textContent).toContain("Use a whole number from 1 to 99");
  expect(h.kv.has(KEY)).toBe(false);
  await act(async () => { const f = field(); if (!f) throw new Error("no field"); f.value = "1"; f.dispatchEvent(new Event("input", { bubbles: true })); });
  await press(inPanel("Save"));
  expect(count("Doing")?.textContent).toContain("1 over");
  await press(count("Doing")); await press(inPanel("Remove the number"));
  expect([count("Doing")?.textContent, h.kv.get(KEY)]).toEqual(["2", { columns: {} }]);
  await set("To do", "5"); await set("To do", "");
  expect(count("To do")?.textContent).toBe("1");
});

it("changes only its own column in what is stored, and says when it could not be kept", async () => {
  await mount();
  h.kv.set(KEY, { columns: { todo: 7 } }); // another window did this meanwhile
  await set("Doing", "3");
  expect(h.kv.get(KEY)).toEqual({ columns: { todo: 7, doing: 3 } });
  h.set.mockImplementation(async () => { throw new Error("full"); });
  await set("Doing", "1");
  expect(count("Doing")?.textContent).toContain("1 over");
  expect(h.toastError).toHaveBeenCalledWith("This number could not be kept on this device. It holds until you close the board.");
});

it("goes at once when it is turned off mid-use, keeps the numbers, and keys of the board rest while the panel is open", async () => {
  h.kv.set(KEY, { columns: { doing: 1 } });
  await mount(); await press(count("Doing"));
  await act(async () => { inPanel("Save")?.dispatchEvent(new KeyboardEvent("keydown", { key: "n", bubbles: true, cancelable: true })); }); await settle();
  expect(root.querySelector(".quick")).toBeNull();
  await setSettings({});
  expect([panel(), root.querySelectorAll(".col-room, .col-over, [data-room-over]").length]).toEqual([null, 0]);
  await setSettings({ labsColumnRoom: true });
  expect([panel(), count("Doing")?.textContent]).toEqual([null, "2 of 1 1 over"]);
});
