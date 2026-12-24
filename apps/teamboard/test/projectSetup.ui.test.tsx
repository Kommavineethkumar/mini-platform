// @vitest-environment happy-dom
// "Set up a project" on the board: from the line over the samples or a hand-off, added whole, and one Undo for all of it.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Ctx } from "../src/core";

const h = vi.hoisted(() => ({ kv: new Map<string, unknown>(), params: undefined as unknown, command: undefined as ((c: unknown) => void) | undefined }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  get view() { return { id: "main", params: h.params }; }, context: { workspace: "local:ws_1" }, settings: {},
  kv: { get: async (k: string) => structuredClone(h.kv.get(k)), set: async (k: string, v: unknown) => { h.kv.set(k, structuredClone(v)); }, delete: async () => {} },
  call: async () => ({}), ui: { toast() {}, toastError() {}, openView() {} }, onActive: () => () => {}, activeInterval: () => () => {},
  on: (name: string, fn: (c: unknown) => void) => { if (name === "command") { const was = h.command; h.command = (c) => { was?.(c); fn(c); }; } return () => {}; },
} }));
vi.mock("../src/live", async (original) => ({ ...(await original<object>()), useLiveSync: () => false }));
import { Board } from "../src/Board";

const root = document.createElement("div");
document.body.append(root);
const settle = async () => { for (let i = 0; i < 20; i++) await act(async () => { await new Promise((r) => setTimeout(r, 2)); }); };
const mount = async () => { await act(async () => render(<Board ctx={{ workspace: "local:ws_1" } as Ctx} />, root)); await vi.waitFor(() => expect(root.querySelector("[data-task]")).toBeTruthy()); await settle(); };
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
/** The dialog is a chunk of its own, read when it is first asked for. */
const opened = async () => { await vi.waitFor(() => expect(dialog()?.textContent).toContain("Set up a project"), 8000); await settle(); };
const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim().startsWith(text));
const press = async (text: string) => { const b = button(text); if (!b) throw new Error(`no ${text}`); await act(async () => { b.click(); }); await settle(); };
const cards = () => root.querySelectorAll("[data-task]").length;
beforeEach(() => { h.kv.clear(); h.params = undefined; h.command = undefined; });
afterEach(async () => { await act(() => render(null, root)); });

it("adds the plan from the line over the samples, and one Undo brings the samples back", async () => {
  await mount();
  expect([cards(), root.querySelector(".tb-samples") !== null]).toEqual([3, true]);
  await press("Set up a project");
  await opened();
  expect(button("Add 6 tasks")?.disabled).toBe(true);
  const name = dialog()?.querySelector("input");
  await act(async () => { if (name) { name.value = "Spare room"; name.dispatchEvent(new Event("input", { bubbles: true })); } });
  expect(dialog()?.textContent).toContain("Ask three people to try it");
  await press("Organise an event");
  expect(dialog()?.textContent).toContain("Send the invitations");
  await press("Add 6 tasks");
  expect([dialog(), cards(), root.querySelector(".tb-samples")]).toEqual([null, 6, null]);
  expect(root.querySelector(".tb-undo")?.textContent).toContain("Added 6 tasks · Spare room");
  await press("Undo");
  expect([cards(), root.querySelector(".tb-samples") !== null]).toEqual([3, true]);
});

it("opens for startWith at the start and in an open board, and adds nothing by itself", async () => {
  h.params = { startWith: "project" };
  await mount();
  await opened();
  await press("Cancel");
  expect(dialog()).toBeNull();
  await act(async () => { h.command?.({ name: "view.params", args: { startWith: "project" } }); });
  await opened();
  expect(cards()).toBe(3);
});
