// @vitest-environment happy-dom
// Insights on a personal board that is really saved: the record is kept whichever view is shown, and every chart opens its tasks.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { BoardHistory } from "../src/boardHistory";
import type { Ctx, Task } from "../src/core";
import { personalKey } from "../src/personal";
import { SETTLE_MS } from "../src/useBoardHistory";

const h = vi.hoisted(() => ({ kv: new Map<string, unknown>(), toast: vi.fn(), save: vi.fn(() => true), copy: vi.fn(async () => true) }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  view: { id: "main" }, context: { workspace: "local:ws_1" }, settings: {},
  kv: { get: async (k: string) => structuredClone(h.kv.get(k)), set: async (k: string, v: unknown) => { h.kv.set(k, structuredClone(v)); }, delete: async () => {} },
  call: async () => ({}), cap: async () => { throw Object.assign(new Error("no"), { code: "unsupported" }); }, ui: { toast: h.toast, toastError: h.toast, openView() {}, setTitle() {} },
  on: () => () => {}, onActive: () => () => {}, activeInterval: () => () => {}, request: async () => ({ comments: [] }),
} }));
vi.mock("../src/live", async (original) => ({ ...(await original<object>()), useLiveSync: () => false }));
vi.mock("../src/sidebar", () => ({ syncSidebar: vi.fn(async () => {}), onSidebarActivate: () => () => {} }));
vi.mock("@mini/bring/save", async (original) => ({ ...(await original<object>()), saveCsv: h.save }));
vi.mock("@mini/kit/src/copyText", () => ({ copyText: h.copy }));
document.hasFocus = () => true;

import { Board } from "../src/Board";

const WS = "local:ws_1", KEY = personalKey(WS), PREFS = "teamboard.view.workspace", HISTORY = "teamboard.history.workspace", CHOSEN = "teamboard.insights.workspace", DAY = 86_400_000, NOW = Date.now();
const task = (id: string, column: string, o: Partial<Task> = {}): Task => ({
  id, title: `Task ${id}`, order: 0, boardId: "b", workspaceId: "ws_1", projectId: null, column, notes: "", assignee: null, assigneeLabel: null, due: null, labels: ["Bug"], fields: {},
  createdBy: { id: "me", name: "You" }, via: null, createdAt: NOW - 9 * DAY, updatedAt: NOW - DAY, commentCount: 0, ...o,
});
const root = document.body.appendChild(document.createElement("div"));
const settle = async () => { for (let i = 0; i < 14; i++) await act(async () => { await new Promise((r) => setTimeout(r, 2)); }); };
const mount = async (tasks: Task[], view = "insights") => {
  h.kv.set(KEY, { v: 1, seq: 9, createdAt: 1, comments: [], tasks }); h.kv.set(PREFS, { view, sort: null });
  await act(async () => render(<Board ctx={{ workspace: WS } as Ctx} />, root)); await settle();
  await vi.waitFor(() => expect(root.querySelector(view === "board" ? ".tb-cols [data-task]" : ".ins-page")).toBeTruthy(), 4000); await settle();
};
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("not on the page"); return v; };
const press = async (el: Element | null | undefined) => { await act(async () => (must(el) as HTMLElement).click()); await settle(); };
const button = (words: string) => [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === words || b.getAttribute("aria-label") === words);
const key = async (el: Element, k: string, o: KeyboardEventInit = {}) => { await act(async () => { (el as HTMLElement).focus(); el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); }); await settle(); };
const behind = () => [...document.querySelectorAll(".ins-task-title")].map((e) => e.textContent);
const card = (id: string) => must(root.querySelector(`.ins-card[data-chart="${id}"]`));
beforeEach(() => { h.kv.clear(); h.toast.mockReset(); h.save.mockClear(); h.copy.mockClear(); });
afterEach(async () => { await act(() => render(null, root)); });

it("begins the record while the board is shown, and writes a move down", async () => {
  await mount([task("a", "todo"), task("b", "done")], "board");
  await vi.waitFor(() => expect(h.kv.get(HISTORY)).toBeTruthy(), SETTLE_MS + 2000);
  expect((h.kv.get(HISTORY) as BoardHistory).tasks).toEqual({ a: { m: [["todo", 0]] }, b: { m: [["done", 0]] } });
  const before = Date.now();
  await key(must(root.querySelector('[data-task="a"]')), "ArrowRight", { altKey: true });
  await vi.waitFor(() => expect((h.kv.get(HISTORY) as BoardHistory).tasks.a?.m).toHaveLength(2), SETTLE_MS + 2000);
  const [, move] = must((h.kv.get(HISTORY) as BoardHistory).tasks.a).m;
  expect(must(move)[0]).toBe("doing");
  expect(must(move)[1]).toBeGreaterThanOrEqual(before - 1000);
}, 15_000);

it("on the first day shows what is known, says from when it counts, and opens the tasks behind a number", async () => {
  await mount([task("a", "todo"), task("b", "doing"), task("c", "done")]);
  expect(root.querySelector(".ins-first")?.textContent).toBe("About 1 task was finished and 3 added in the last 6 weeks.");
  expect(root.querySelector(".ins-basis")?.textContent).toContain("Moves are counted on this device since");
  expect(card("pile").textContent).toContain("From tomorrow");
  expect(card("took").textContent).toContain("At most 8 days");
  await press(card("pile").querySelector(".ins-row"));
  expect(behind()).toEqual(["Task a"]);
  // A task opens above the list, and the list is there again when it is closed.
  await press(document.querySelector(".ins-task"));
  await vi.waitFor(() => expect(document.querySelector(".ins-task")).toBeNull());
  expect(document.querySelector('input[value="Task a"], textarea, [aria-label="Task title"]')).toBeTruthy();
});

it("draws the days it has a record of, with one stop for Tab in each chart", async () => {
  h.kv.set(HISTORY, { v: 1, board: KEY, from: NOW - 5 * DAY, seen: NOW - DAY, tasks: { a: { m: [["todo", 0]] }, c: { m: [["todo", 0], ["doing", NOW - 4 * DAY], ["done", NOW - 2 * DAY]] } } } satisfies BoardHistory);
  await mount([task("a", "todo"), task("c", "done")]);
  const days = [...card("pile").querySelectorAll<HTMLButtonElement>(".ins-days button")];
  expect(days).toHaveLength(6);
  expect(days.filter((b) => b.tabIndex === 0)).toHaveLength(1);
  await key(must(days.at(-1)), "ArrowLeft");
  expect(document.activeElement).toBe(days.at(-2));
  await key(must(days.at(-2)), "Home");
  await press(document.activeElement);
  expect([behind(), [...document.querySelectorAll(".ins-behind h3")].map((x) => x.textContent)]).toEqual([["Task a", "Task c"], ["To do 2"]]);
  expect(card("took").textContent).toContain("Half of 1 task took this long or less");
});

it("keeps what was chosen, copies the numbers and saves them", async () => {
  await mount([task("a", "todo"), task("c", "done")]);
  await press(button("3 months")); await press(button("From start"));
  expect(h.kv.get(CHOSEN)).toEqual({ range: "3m", from: "start" });
  expect(card("took").textContent).toContain("No finished task was seen from its start yet");
  await press(button("Copy")); await press(button("Download"));
  expect(h.copy).toHaveBeenCalledWith(expect.stringContaining("My board, the last 3 months"));
  expect(h.save).toHaveBeenCalledWith(expect.stringMatching(/insights .*\.csv$/), expect.stringContaining("Added and finished"));
});

it("follows the search, and I opens and closes it", async () => {
  await mount([task("a", "todo"), task("b", "todo", { title: "Something else" })], "board");
  await key(document.body, "i");
  await vi.waitFor(() => expect(root.querySelector(".ins-page")).toBeTruthy(), 4000);
  const box = must(root.querySelector<HTMLInputElement>('input[type="search"]'));
  const type = async (words: string) => { await act(async () => { box.value = words; box.dispatchEvent(new Event("input", { bubbles: true })); await new Promise((r) => setTimeout(r, 400)); }); await settle(); };
  await type("else");
  expect(root.querySelector(".ins-basis")?.textContent).toContain("For the 1 of 2 tasks that the filters show.");
  await type("zzz");
  expect(root.textContent).toContain("No tasks match");
  await type("");
  await key(document.body, "i");
  expect([(h.kv.get(PREFS) as { view: string }).view, !!root.querySelector(".tb-cols")]).toEqual(["board", true]);
});
