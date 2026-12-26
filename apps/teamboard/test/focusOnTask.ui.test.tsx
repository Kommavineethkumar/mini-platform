// @vitest-environment happy-dom
// "Focus on this" and the time focused so far, on a task's sheet; and a task that was added after a hidden board was read.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { moment } from "./freshAsks";
import type { Ctx } from "../src/core";
import { personalApi } from "../src/personal";

const h = vi.hoisted(() => ({
  kv: new Map<string, unknown>(), on: {} as Record<string, ((v: unknown) => void)[]>, actions: [] as string[], params: {} as Record<string, unknown>,
  invoke: vi.fn(async (_a: string, _i: unknown): Promise<unknown> => ({ status: "ok", output: { minutes: 0 } })), openView: vi.fn(), toast: vi.fn(), toastError: vi.fn(), broken: false,
}));
const context = vi.hoisted(() => ({ workspace: "local:ws_1" }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  view: { id: "main", get params() { return h.params; } }, context, settings: {},
  kv: { get: async (k: string) => { if (h.broken) throw new Error("The disk did not answer."); return structuredClone(h.kv.get(k)); }, set: async (k: string, v: unknown) => { h.kv.set(k, structuredClone(v)); }, delete: async () => {} },
  cap: async (_c: string, op: string) => (op === "list" ? { actions: h.actions.map((id) => ({ id })) } : {}), invoke: h.invoke,
  call: async () => ({}), ui: { toast: h.toast, toastError: h.toastError, openView: h.openView },
  on: (name: string, fn: (v: unknown) => void) => { h.on[name] = [...(h.on[name] ?? []), fn]; return () => { h.on[name] = (h.on[name] ?? []).filter((f) => f !== fn); }; },
  onActive: () => () => {}, activeInterval: () => () => {}, portal: { request: async () => ({}) }, request: async () => ({ comments: [] }),
} }));
vi.mock("../src/live", async (original) => ({ ...(await original<object>()), useLiveSync: () => false }));
vi.mock("../src/sidebar", () => ({ syncSidebar: vi.fn(async () => {}), onSidebarActivate: () => () => {} }));
import { Board } from "../src/Board";

const root = document.createElement("div");
document.body.append(root);
const ctx = { workspace: "local:ws_1" } as Ctx;
const store = { get: async (k: string) => structuredClone(h.kv.get(k)) as never, set: async (k: string, v: unknown) => { h.kv.set(k, structuredClone(v)); } };
/** The same board, as another window or Board's worker writes to it. */
const elsewhere = () => personalApi(store, { workspace: "local:ws_1" });
const settle = async () => { for (let i = 0; i < 14; i++) await act(async () => { await new Promise((r) => setTimeout(r, 2)); }); };
const mount = async () => { await act(async () => render(<Board ctx={ctx} />, root)); await vi.waitFor(() => expect(root.querySelector("[data-task]")).toBeTruthy()); await settle(); };
const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === text);
const sheet = () => document.querySelector<HTMLTextAreaElement>(".sheet-title")?.value;
const tell = async (name: string, v: unknown) => { await act(async () => { for (const fn of h.on[name] ?? []) fn(v); }); await settle(); };
/** What the shell does when a view that is already open is opened with a task. */
const openTask = (id: string) => tell("command", { name: "open", args: { task: id } });
const row = () => document.querySelector(".focus-row")?.textContent ?? null;

beforeEach(() => { h.kv.clear(); h.on = {}; h.actions = ["focus.task.time.v1"]; h.params = {}; h.broken = false; });
afterEach(async () => { await act(() => render(null, root)); for (const m of [h.openView, h.toast, h.toastError]) m.mockReset(); h.invoke.mockReset(); h.invoke.mockResolvedValue({ status: "ok", output: { minutes: 0 } }); });

it("opens Focus with the task ready, and says no time while there is none", async () => {
  const t = await elsewhere().createTask({ title: "Write the launch post", notes: "Two screenshots" });
  await mount(); await openTask(t.id);
  await vi.waitFor(() => expect(button("Focus on this")).toBeTruthy());
  expect(h.invoke.mock.calls.filter(([a]) => a === "focus.task.time.v1")).toEqual([["focus.task.time.v1", { task: t.id }]]);
  expect(row()).toBeNull();
  await act(async () => button("Focus on this")?.click());
  expect(h.openView).toHaveBeenCalledExactlyOnceWith({ app: "dev.mini.focus", view: "main", params: { task: { id: t.id, title: "Write the launch post", place: { workspace: "local:ws_1" } }, at: expect.any(Number) } });
});

it("says the time focused so far, and reads it again when the person comes back", async () => {
  const t = await elsewhere().createTask({ title: "Write the launch post" });
  await mount(); await openTask(t.id);
  h.invoke.mockResolvedValue({ status: "ok", output: { minutes: 25, last: Date.now() } });
  await tell("visibility", true);
  await vi.waitFor(() => expect(row()).toBe("25 min focused, last today"));
});

it("keeps the time of a done task but not the button, and is not there without Focus or when it refuses", async () => {
  const api = elsewhere(), t = await api.createTask({ title: "Write the launch post" });
  await api.updateTask(t.id, { column: "done" });
  h.invoke.mockResolvedValue({ status: "ok", output: { minutes: 25, last: Date.now() } });
  await mount(); await openTask(t.id);
  await vi.waitFor(() => expect(row()).toBe("25 min focused, last today"));
  h.invoke.mockResolvedValue({ status: "denied", error: { code: "denied_by_rule", message: "No" } });
  await tell("visibility", true);
  await vi.waitFor(() => expect(row()).toBeNull());
  h.actions = []; h.invoke.mockClear(); moment();
  await tell("visibility", true);
  expect(row()).toBeNull();
  expect(h.invoke).not.toHaveBeenCalled();
});

it("reads a loaded board again before it says that a task is not on it", async () => {
  await elsewhere().createTask({ title: "Already here" });
  await mount();
  const late = await elsewhere().createTask({ title: "Send the slides to Asha" });
  await openTask(late.id);
  await vi.waitFor(() => expect(sheet()).toBe("Send the slides to Asha"));
  expect(h.toastError).not.toHaveBeenCalled();
});

it("says so once when the task really is not there, and does not claim it when the board could not be read", async () => {
  await elsewhere().createTask({ title: "Already here" });
  await mount();
  await openTask("tsk_gone");
  await vi.waitFor(() => expect(h.toastError).toHaveBeenCalledExactlyOnceWith("That task was not found on this board. It may be on another board, or deleted."));
  h.toastError.mockClear(); h.broken = true;
  await openTask("tsk_gone");
  await vi.waitFor(() => expect(h.toastError).toHaveBeenCalledExactlyOnceWith("This board could not be read just now, so that task was not found. Try again."));
});
