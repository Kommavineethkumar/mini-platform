// @vitest-environment happy-dom
// The sheet's More menu, Duplicate task: the copy is made and open, or the first one stays open and the board says why.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { moment } from "./freshAsks";
import { setOverlayHold, setOverlayReady } from "@mini/kit";
import type { Ctx } from "../src/core";
import { type PersonalState, personalApi, personalKey } from "../src/personal";

const h = vi.hoisted(() => ({ toast: vi.fn(), toastError: vi.fn(), kv: new Map<string, unknown>(), broken: false, actions: [] as string[], openView: vi.fn(), besideItem: vi.fn(() => () => {}) }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  view: { id: "main" }, context: { workspace: "local:ws_1" }, settings: {},
  kv: { get: async (k: string) => structuredClone(h.kv.get(k)), set: async (k: string, v: unknown) => { if (h.broken) throw new Error("The disk is full."); h.kv.set(k, structuredClone(v)); }, delete: async () => {} },
  call: async () => ({}), ui: { toast: h.toast, toastError: h.toastError, openView: h.openView, besideItem: h.besideItem },
  cap: async () => ({ actions: h.actions.map((id) => ({ id })) }),
  on: () => () => {}, onActive: () => () => {}, activeInterval: () => () => {}, portal: { request: async () => ({}) }, request: async () => ({ comments: [] }),
} }));
vi.mock("../src/live", async (original) => ({ ...(await original<object>()), useLiveSync: () => false }));
document.hasFocus = () => true;

import { Board } from "../src/Board";

const WS = "local:ws_1";
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("not on the page"); return v; };
const root = document.createElement("div");
document.body.append(root);
const settle = async () => { for (let i = 0; i < 14; i++) await act(async () => { await new Promise((r) => setTimeout(r, 2)); }); };
const press = async (el: HTMLElement | null | undefined) => { const b = must(el); await act(async () => { b.focus(); b.click(); }); await settle(); };
const stored = () => (h.kv.get(personalKey(WS)) as PersonalState).tasks;
const title = () => must(document.querySelector<HTMLTextAreaElement>(".mini-sheet .sheet-title")).value;
const row = (words: string) => [...document.querySelectorAll<HTMLButtonElement>("[role=menuitem]")].find((b) => b.textContent?.trim() === words);
beforeEach(() => { h.kv.clear(); h.broken = false; });
afterEach(async () => { await act(() => render(null, root)); document.getElementById("mini-overlay-root")?.remove(); setOverlayHold(null); setOverlayReady(null); h.toast.mockReset(); h.toastError.mockReset(); });

const openReport = async () => {
  const kv = { get: async (k: string) => structuredClone(h.kv.get(k)) as never, set: async (k: string, v: unknown) => { h.kv.set(k, structuredClone(v)); } };
  const t = await personalApi(kv, { workspace: WS }).createTask({ title: "Send the report", notes: "- [x] Numbers", labels: ["Money"], column: "done", due: "2020-01-01" });
  await act(async () => render(<Board ctx={{ workspace: WS } as Ctx} />, root));
  await vi.waitFor(() => expect(root.querySelector(`[data-task="${t.id}"]`)).toBeTruthy());
  await settle();
  await press(root.querySelector<HTMLElement>(`[data-task="${t.id}"]`));
  await vi.waitFor(() => expect(document.querySelector(".mini-sheet")).toBeTruthy(), { timeout: 5000 });
  return t;
};
const more = () => press(document.querySelector<HTMLElement>('[aria-label="More task actions"]'));

it("makes the copy, opens it, and says what it still needs", async () => {
  const t = await openReport(), before = stored().length;
  await more();
  await press(row("Duplicate task"));
  expect(stored()).toHaveLength(before + 1);
  const made = must(stored().find((x) => x.title === t.title && x.id !== t.id));
  expect(made).toMatchObject({ column: "todo", notes: "- [ ] Numbers", labels: ["Money"], due: null });
  expect(stored().find((x) => x.id === t.id)).toMatchObject({ column: "done", notes: "- [x] Numbers" });
  expect(title()).toBe("Send the report");
  expect(document.querySelector<HTMLSelectElement>("#ts-col")?.value).toBe("todo");
  await vi.waitFor(() => expect(document.activeElement?.closest(".mini-sheet")).toBeTruthy());
  expect(h.toast).toHaveBeenCalledWith("Task duplicated. Give the copy a date if it needs one.");
});

it("leaves the first one open and says why when it could not be made", async () => {
  await openReport();
  const before = stored().length;
  h.broken = true;
  await more();
  await press(row("Duplicate task"));
  expect(h.toastError).toHaveBeenCalled();
  expect(stored()).toHaveLength(before);
  expect(document.querySelector<HTMLSelectElement>("#ts-col")?.value).toBe("done");
});

it("waits for edits to be saved first, since it copies the task as saved", async () => {
  await openReport();
  const box = must(document.querySelector<HTMLTextAreaElement>(".sheet-title"));
  await act(async () => { box.value = "Send it"; box.dispatchEvent(new Event("input", { bubbles: true })); });
  await more();
  expect(must(row("Duplicate task")).getAttribute("aria-disabled") ?? String(must(row("Duplicate task")).disabled)).toBe("true");
});

it("Run a recipe on this… opens Recipes with the task's id and title alone, and is there only while Recipes is", async () => {
  await openReport();
  await more();
  expect(row("Run a recipe on this…")).toBeUndefined();
  await act(async () => render(null, root));
  h.actions = ["recipes.run.v1"]; moment();
  const t = await openReport();
  await more();
  await press(row("Run a recipe on this…"));
  expect(h.openView).toHaveBeenCalledWith({ app: "dev.mini.recipes", view: "main", params: { forThing: { kind: "task", id: t.id, title: "Send the report" } } });
  h.actions = [];
});

it("tells Mini which task is open, by its id and title, and none once it is closed", async () => {
  const t = await openReport();
  expect(h.besideItem).toHaveBeenLastCalledWith({ kind: "task", id: t.id, title: "Send the report" });
  await press(document.querySelector<HTMLElement>('.mini-sheet [aria-label="Close"]'));
  await vi.waitFor(() => expect(h.besideItem).toHaveBeenLastCalledWith(null));
});
