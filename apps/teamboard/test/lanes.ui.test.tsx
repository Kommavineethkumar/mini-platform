// @vitest-environment happy-dom
// The board in rows, on a personal board that is really saved: moving between rows by the keyboard and with Undo, a task written in a
// row, folding, and what is remembered.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { dayString, type Ctx, type Task } from "../src/core";
import { type PersonalState, personalKey } from "../src/personal";
import { addDays } from "../src/plan";
import { CELL_FIRST } from "../src/LaneBoard";

const h = vi.hoisted(() => ({ kv: new Map<string, unknown>(), toast: vi.fn() }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  view: { id: "main" }, context: { workspace: "local:ws_1" }, settings: {},
  kv: { get: async (k: string) => structuredClone(h.kv.get(k)), set: async (k: string, v: unknown) => { h.kv.set(k, structuredClone(v)); }, delete: async () => {} },
  call: async () => ({}), cap: async () => { throw Object.assign(new Error("no"), { code: "unsupported" }); }, ui: { toast: h.toast, toastError: h.toast, openView() {}, setTitle() {} },
  on: () => () => {}, onActive: () => () => {}, activeInterval: () => () => {}, request: async () => ({ comments: [] }),
} }));
vi.mock("../src/live", async (original) => ({ ...(await original<object>()), useLiveSync: () => false }));
vi.mock("../src/sidebar", () => ({ syncSidebar: vi.fn(async () => {}), onSidebarActivate: () => () => {} }));
document.hasFocus = () => true;

import { Board } from "../src/Board";

const WS = "local:ws_1", KEY = personalKey(WS), PREFS = "teamboard.view.workspace", TODAY = dayString(new Date());
const task = (id: string, o: Partial<Task> = {}): Task => ({
  id, title: `Task ${id}`, order: 0, boardId: "b", workspaceId: "ws_1", projectId: null, column: "todo", notes: "", assignee: null, assigneeLabel: null, due: null, labels: [], fields: {},
  createdBy: { id: "me", name: "You" }, via: null, createdAt: 1, updatedAt: 2, commentCount: 0, ...o,
});
const root = document.body.appendChild(document.createElement("div"));
const settle = async () => { for (let i = 0; i < 14; i++) await act(async () => { await new Promise((r) => setTimeout(r, 2)); }); };
const mount = async (tasks: Task[], prefs: object) => {
  h.kv.set(KEY, { v: 1, seq: 9, createdAt: 1, comments: [], tasks }); h.kv.set(PREFS, { view: "board", sort: null, ...prefs });
  await act(async () => render(<Board ctx={{ workspace: WS } as Ctx} />, root));
  await vi.waitFor(() => expect(root.querySelector(".ln")).toBeTruthy()); await settle();
};
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("not on the page"); return v; };
const rows = () => [...root.querySelectorAll(".ln")].map((l) => `${l.querySelector(".ln-name")?.textContent}: ${[...l.querySelectorAll<HTMLElement>("[data-task]")].map((n) => n.dataset.task).join(" ")}`);
const saved = (id: string) => must((h.kv.get(KEY) as PersonalState).tasks.find((t) => t.id === id));
const card = (id: string) => must(root.querySelector<HTMLElement>(`[data-task="${id}"]`));
const key = async (el: Element, k: string, o: KeyboardEventInit = {}) => { await act(async () => { (el as HTMLElement).focus(); el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); }); await settle(); };
const click = async (sel: string) => { await act(async () => must(root.querySelector<HTMLElement>(sel)).click()); await settle(); };
beforeEach(() => { h.kv.clear(); h.toast.mockReset(); });
afterEach(async () => { await act(() => render(null, root)); });

it("moves a card to the next row by the keyboard, changes its value, and takes both back with one Undo", async () => {
  await mount([task("a", { labels: ["Bug", "Web"] }), task("b", { order: 1, labels: ["Docs"] }), task("c", { order: 2, column: "doing" })], { group: "mini:label" });
  expect(rows()).toEqual(["Bug: a", "Docs: b", "No label: c"]);
  await key(card("a"), "ArrowDown", { altKey: true, shiftKey: true });
  expect(rows()).toEqual(["Docs: a b", "No label: c"]);
  expect(saved("a").labels).toEqual(["Docs", "Web"]);
  expect(root.querySelector(".tb-undo-msg")?.textContent).toContain("Labelled Docs");
  expect((document.activeElement as HTMLElement).dataset.task).toBe("a");
  await click(".tb-undo-btn");
  expect([rows()[0], saved("a").labels]).toEqual(["Bug: a", ["Bug", "Web"]]);
  // To another column the row stays as it is.
  await key(card("a"), "ArrowRight", { altKey: true });
  expect([saved("a").column, saved("a").labels]).toEqual(["doing", ["Bug", "Web"]]);
});

it("does not undo over what was changed since", async () => {
  await mount([task("a", { due: TODAY }), task("b", { order: 1, due: addDays(TODAY, 40) })], { group: "mini:due" });
  await key(card("a"), "ArrowDown", { altKey: true, shiftKey: true });
  const due = saved("a").due;
  expect(due).not.toBe(TODAY);
  const s = h.kv.get(KEY) as PersonalState;
  h.kv.set(KEY, { ...s, tasks: s.tasks.map((t) => (t.id === "a" ? { ...t, due: null, updatedAt: t.updatedAt + 1 } : t)) });
  await act(async () => { window.dispatchEvent(new Event("focus")); }); await settle(); await new Promise((r) => setTimeout(r, 300)); await act(async () => { window.dispatchEvent(new Event("focus")); }); await settle();
  await click(".tb-undo-btn");
  expect(saved("a").due).toBeNull();
  expect(h.toast).toHaveBeenCalledWith("This task was changed since, so it stays as it is.");
});

it("gives a task written in a row what the row stands for", async () => {
  await mount([task("a", { labels: ["Bug"] }), task("b", { order: 1 })], { group: "mini:label" });
  await click('button[aria-label="Add a task to Doing, Bug"]');
  const box = must(root.querySelector<HTMLInputElement>('input[aria-label="New task in Doing, Bug"]'));
  await act(async () => { box.value = "Look into it"; box.dispatchEvent(new Event("input", { bubbles: true })); });
  await key(box, "Enter");
  expect((h.kv.get(KEY) as PersonalState).tasks.find((t) => t.title === "Look into it")).toMatchObject({ column: "doing", labels: ["Bug"] });
});

it("folds a row to one line that says what is in it, and remembers that and the look of the cards", async () => {
  await mount([task("a", { labels: ["Bug"], notes: "Some words" }), task("b", { order: 1 })], { group: "mini:label", look: { size: "detailed", hide: ["labels"], color: "mini:label" } });
  expect([card("a").querySelector(".t-notes")?.textContent, card("a").querySelector(".t-tag, .t-labels"), card("a").querySelector(".t-color")?.getAttribute("title")]).toEqual(["Some words", null, "Bug"]);
  await click(".ln-fold");
  expect([rows()[0], root.querySelector(".ln-sum")?.textContent, root.querySelector(".ln-fold")?.getAttribute("aria-expanded")]).toEqual(["Bug: ", "To do 1", "false"]);
  expect(h.kv.get(PREFS)).toMatchObject({ group: "mini:label", folded: ["mini:label/bug"], look: { size: "detailed" } });
});

it("draws the start of a long cell, and more on a press", async () => {
  await mount(Array.from({ length: 30 }, (_, i) => task(`t${i}`, { order: i })), { group: "mini:due" });
  expect(root.querySelectorAll("[data-task]")).toHaveLength(CELL_FIRST);
  await act(async () => must([...root.querySelectorAll<HTMLElement>(".ln-quiet")].find((b) => b.textContent?.startsWith("Show 18"))).click()); await settle();
  expect(root.querySelectorAll("[data-task]")).toHaveLength(30);
});
