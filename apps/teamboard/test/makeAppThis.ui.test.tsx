// @vitest-environment happy-dom
// "Make an app from this…" in a task's More menu and the board's: there only while the shell says so, sent once, and a task's way
// back opens it again.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { makeAppSwitch } from "@mini/kit";
import type { Ctx } from "../src/core";
import { personalApi, personalKey } from "../src/personal";

const h = vi.hoisted(() => ({ toastError: vi.fn(), send: vi.fn(), kv: new Map<string, unknown>(), params: {} as Record<string, unknown> }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  view: { id: "main", get params() { return h.params; } }, context: { workspace: "local:ws_1" }, settings: {}, intents: { send: h.send },
  kv: { get: async (k: string) => structuredClone(h.kv.get(k)), set: async (k: string, v: unknown) => { h.kv.set(k, structuredClone(v)); }, delete: async () => {} },
  call: async () => ({}), ui: { toast: vi.fn(), toastError: h.toastError, openView: vi.fn() }, cap: async () => ({ actions: [{ id: "recipes.run.v1" }] }),
  on: () => () => {}, onActive: () => () => {}, activeInterval: () => () => {}, portal: { request: async () => ({}) }, request: async () => ({ comments: [] }),
} }));
vi.mock("../src/live", async (original) => ({ ...(await original<object>()), useLiveSync: () => false }));
document.hasFocus = () => true;
import { Board } from "../src/Board";

const WS = "local:ws_1", MAKE = "Make an app from this…";
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("not on the page"); return v; };
const root = document.createElement("div");
document.body.append(root);
const settle = async () => { for (let i = 0; i < 14; i++) await act(async () => { await new Promise((r) => setTimeout(r, 2)); }); };
const press = async (el: HTMLElement | null | undefined) => { const b = must(el); await act(async () => { b.focus(); b.click(); }); await settle(); };
const rows = () => [...document.querySelectorAll<HTMLButtonElement>("[role=menuitem]")];
const row = (words: string) => rows().find((b) => b.textContent?.trim() === words);
const kv = { get: async (k: string) => structuredClone(h.kv.get(k)) as never, set: async (k: string, v: unknown) => { h.kv.set(k, structuredClone(v)); } };
const sheetTitle = () => document.querySelector<HTMLTextAreaElement>(".mini-sheet .sheet-title");
let id = "";
const show = async (params: Record<string, unknown>) => {
  h.params = params;
  await act(async () => render(<Board ctx={{ workspace: WS } as Ctx} />, root));
  await vi.waitFor(() => expect(root.querySelector(`[data-task="${id}"]`)).toBeTruthy());
  if (params.task) await vi.waitFor(() => expect(sheetTitle()).toBeTruthy(), { timeout: 5000 });
  await settle();
};
beforeEach(async () => {
  h.kv.clear(); h.send.mockReset().mockResolvedValue({ status: "ok" }); h.toastError.mockReset(); makeAppSwitch.set(true);
  const api = personalApi(kv, { workspace: WS });
  await api.board();
  const state = h.kv.get(personalKey(WS)) as { tasks: unknown[] };
  h.kv.set(personalKey(WS), { ...state, tasks: [] });
  id = (await api.createTask({ title: "Plan the fair", notes: "- [x] Hall\n- [ ] Posters", column: "todo", due: "2030-01-01" })).id;
});
afterEach(async () => { await act(() => render(null, root)); document.getElementById("mini-overlay-root")?.remove(); makeAppSwitch.set(false); });
const taskMenu = () => press(document.querySelector<HTMLElement>('[aria-label="More task actions"]'));
const boardMenu = () => press(root.querySelector<HTMLElement>('[data-mini-region="toolbar"] [aria-label="More"]'));

it("is in neither menu while the switch is off", async () => {
  makeAppSwitch.set(false);
  await show({ task: id });
  await taskMenu();
  expect(row("Copy title")).toBeTruthy();
  expect(row(MAKE)).toBeUndefined();
  await act(() => render(null, root));
  await show({});
  await boardMenu();
  expect(row("Refresh board")).toBeTruthy();
  expect(row(MAKE)).toBeUndefined();
});

it("hands Builder the task, right after the recipe row, and its way back opens it again", async () => {
  await show({ task: id });
  await taskMenu();
  expect(rows().indexOf(must(row(MAKE)))).toBe(rows().indexOf(must(row("Run a recipe on this…"))) + 1);
  expect(rows().length).toBeLessThanOrEqual(10);
  await press(row(MAKE));
  expect(h.send).toHaveBeenCalledTimes(1);
  const sent = h.send.mock.calls[0]?.[0];
  expect(sent).toMatchObject({ intent: "make.app", data: { kind: "task", title: "Plan the fair", list: [{ text: "Hall", done: true }, { text: "Posters", done: false }], back: { view: "main", params: { task: id } } } });
  expect(rows()).toEqual([]);
  await act(() => render(null, root));
  await show(sent.data.back.params);
  expect(sheetTitle()?.value).toBe("Plan the fair");
});

it("waits for edits to be saved first, since it sends the task as saved", async () => {
  await show({ task: id });
  await act(async () => { const box = must(sheetTitle()); box.value = "Plan it"; box.dispatchEvent(new Event("input", { bubbles: true })); });
  await taskMenu();
  await press(row(MAKE));
  expect(h.send).not.toHaveBeenCalled();
});

it("hands Builder the board's open tasks, and says so when that failed", async () => {
  h.send.mockRejectedValue(new Error("no"));
  await show({});
  await boardMenu();
  expect(rows().length).toBeLessThanOrEqual(10);
  await press(row(MAKE));
  expect(h.send.mock.calls[0]?.[0]).toMatchObject({ intent: "make.app", data: { kind: "tasks", title: "Personal board", table: { rows: [["Plan the fair", "To do", "2030-01-01"]], count: 1 }, back: { view: "main", params: {} } } });
  expect(h.toastError).toHaveBeenCalledExactlyOnceWith("Could not make an app from this board. Try again.");
});
