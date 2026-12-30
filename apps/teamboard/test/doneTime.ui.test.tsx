// @vitest-environment happy-dom
// Marking a task done that still has time on the person's Schedule, on the real personal board: one message with the move's own
// Undo, one press that frees the time, and an Undo that puts it back. Nothing where there is no such time, or no Schedule.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { moment } from "./freshAsks";
import type { Ctx } from "../src/core";
import { type PersonalState, personalKey } from "../src/personal";

type Slot = { task: string; eventId: string; start: string; end: string };
const LIST = "schedule.about.list.v1", FREE = "schedule.about.free.v1", RESTORE = "schedule.about.restore.v1", ALL = [LIST, FREE, RESTORE];
const h = vi.hoisted(() => ({ toast: vi.fn(), toastError: vi.fn(), kv: new Map<string, unknown>(), settings: {} as Record<string, unknown>, here: [] as string[], events: [] as unknown[], gone: null as unknown[] | null, asks: 0, calls: [] as [string, unknown][], refuse: "", hold: null as Promise<void> | null }));
vi.mock("@mini/sdk", async (original) => { const { overInvoke } = await import("./waits"), mini = {
  view: { id: "main" }, context: { workspace: "local:ws_1" }, get settings() { return h.settings; },
  kv: { get: async (k: string) => structuredClone(h.kv.get(k)), set: async (k: string, v: unknown) => { h.kv.set(k, structuredClone(v)); }, delete: async () => {} },
  cap: async (_c: string, op: string) => (op === "list" ? { actions: h.here.map((id) => ({ id })) } : {}),
  invoke: async (action: string, input: { tasks?: string[]; events?: string[] }) => {
    h.calls.push([action, structuredClone(input)]);
    // Another app never answers before the board has drawn.
    await new Promise((r) => setTimeout(r, 5)); await h.hold;
    const all = h.events as Slot[];
    if (action === "schedule.about.list.v1") return { status: "ok", output: { events: all.filter((e) => input.tasks?.includes(e.task)) } };
    if (action === "schedule.about.free.v1") {
      if (h.refuse) return { status: "ok", output: { freed: 0, message: h.refuse } };
      h.gone = all.filter((e) => input.events?.includes(e.eventId)); h.events = all.filter((e) => !input.events?.includes(e.eventId));
      return { status: "ok", output: { freed: h.gone.length, key: "k1" } };
    }
    const n = h.gone?.length ?? 0;
    h.events = [...all, ...(h.gone ?? [])]; h.gone = null;
    return { status: "ok", output: { restored: n } };
  },
  call: async () => ({}), ui: { toast: h.toast, toastError: h.toastError, openView() {} },
  on: () => () => {}, onActive: () => () => {}, activeInterval: () => () => {}, portal: { request: vi.fn() }, request: async () => ({ comments: [] }),
}; return { ...(await original<object>()), mini: Object.assign(mini, { invokeOrWait: overInvoke((action, input) => (h.asks ? (h.asks--, Promise.resolve({ status: "pending", request: "r" })) : mini.invoke(action, input as never))) }) }; });
vi.mock("../src/live", async (original) => ({ ...(await original<object>()), useLiveSync: () => false }));
vi.mock("../src/sidebar", () => ({ syncSidebar: vi.fn(async () => {}), onSidebarActivate: () => () => {} }));
document.hasFocus = () => true;
import { Board } from "../src/Board";
import { answer } from "./waits";

const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("not on the page"); return v; };
const WS = "local:ws_1", root = document.createElement("div");
document.body.append(root);
const settle = async () => { for (let i = 0; i < 14; i++) await act(async () => { await new Promise((r) => setTimeout(r, 2)); }); };
/** A press right as the button comes up counts for what stood there before. */
const look = () => act(async () => { await new Promise((r) => setTimeout(r, 380)); });
const stored = () => h.kv.get(personalKey(WS)) as PersonalState;
const bar = () => root.querySelector<HTMLElement>(".tb-undo");
const words = () => ["tb-undo-msg", "tb-undo-time"].map((c) => bar()?.querySelector(`.${c}`)?.textContent ?? "");
const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim().startsWith(text) || b.getAttribute("aria-label") === text);
const press = async (text: string) => { const b = must(button(text)); await act(async () => { b.focus(); b.click(); }); await settle(); };
const card = (id: string) => must(root.querySelector<HTMLElement>(`[data-task="${id}"]`));
const key = async (el: HTMLElement, k: string, o: KeyboardEventInit = {}) => { await act(async () => { el.focus(); el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); }); await settle(); };
const on = (id: string) => must(stored().tasks.find((t) => t.id === id)).column;
/** Tomorrow at an hour, as Schedule writes it. */
const at = (hour: number) => { const d = new Date(Date.now() + 86_400_000); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}T${String(hour).padStart(2, "0")}:00`; };
const plan = (task: string, eventId = `e-${task}`, hour = 15): Slot => ({ task, eventId, start: at(hour), end: at(hour + 1) });
const asked = (action: string) => h.calls.filter(([a]) => a === action).map(([, input]) => input);
let ids: string[] = [], title = "";
const id = (n: number) => must(ids[n]);
const start = async () => {
  await act(async () => render(<Board ctx={{ workspace: WS } as Ctx} />, root));
  await vi.waitFor(() => expect(root.querySelector("[data-task]")).toBeTruthy());
  await settle();
  ids = stored().tasks.filter((t) => t.column === "doing" || t.column === "todo").map((t) => t.id);
  title = must(stored().tasks.find((t) => t.id === ids[0])).title;
};
const finish = async (id: string) => { while (on(id) !== "done") await key(card(id), "ArrowRight", { altKey: true }); };

beforeEach(() => { h.kv.clear(); h.settings = {}; h.here = [...ALL]; h.events = []; h.gone = null; h.calls = []; h.refuse = ""; h.hold = null; });
afterEach(async () => { await act(() => render(null, root)); h.toast.mockReset(); h.toastError.mockReset(); });

it("says it with the move, frees the time on a press, and Undo puts it back", async () => {
  await start();
  h.events = [plan(id(0))];
  await finish(id(0));
  expect(words()).toEqual([`Moved to Done · ${title}`, "Still has time on your schedule tomorrow at 3:00 PM"]);
  expect(asked(FREE)).toEqual([]);
  await look();
  await act(async () => { const b = must(button("Free it")); b.focus(); b.click(); b.click(); });
  await settle();
  expect(asked(FREE)).toEqual([{ tasks: [id(0)], events: [`e-${id(0)}`] }]);
  expect(JSON.stringify(h.calls)).not.toContain(title);
  expect(words()).toEqual([`That time is free again · ${title}`, ""]);
  await vi.waitFor(() => expect(document.activeElement).toBe(card(id(0))));
  await key(document.body, "z");
  expect(asked(RESTORE)).toEqual([{ key: "k1" }]);
  expect(h.events).toHaveLength(1);
  expect(on(id(0))).toBe("done");
  expect(h.toast).toHaveBeenLastCalledWith("That time is back on your schedule.");
  expect(bar()).toBeNull();
});

it("keeps the move's own Undo, which takes the words away with it", async () => {
  await start();
  h.events = [plan(id(0))];
  await finish(id(0));
  await key(document.body, "z");
  expect(on(id(0))).not.toBe("done");
  expect(bar()).toBeNull();
  expect(h.events).toHaveLength(1);
});

it("is quiet without such time, for any other move, and without a Schedule that can do it", async () => {
  await start();
  h.events = [{ ...plan(id(0)), repeats: true }];
  await finish(id(0));
  expect(words()).toEqual([`Moved to Done · ${title}`, ""]);
  expect(button("Free it")).toBeUndefined();
  const asks = h.calls.length;
  await key(card(id(0)), "ArrowLeft", { altKey: true });
  expect(h.calls).toHaveLength(asks);
  moment(); h.here = ["schedule.about.list.v1"]; h.events = [plan(id(0))];
  await finish(id(0));
  expect(h.calls).toHaveLength(asks);
  expect(button("Free it")).toBeUndefined();
});

it("says nothing when the task went back out of Done before Schedule answered", async () => {
  await start();
  h.events = [plan(id(0))];
  let go = () => {};
  h.hold = new Promise((r) => { go = r; });
  await finish(id(0));
  await key(document.body, "z");
  go(); h.hold = null;
  await settle();
  expect(bar()).toBeNull();
});

it("says that it waits when Mini asks first, and frees the time once after Allow", async () => {
  await start();
  h.events = [plan(id(0))]; h.asks = 1;
  await finish(id(0));
  await look();
  await press("Free it");
  expect(h.toast).toHaveBeenLastCalledWith("It waits for your approval in Mini.");
  await act(async () => { answer("allowed"); }); await settle();
  expect([asked(FREE).length, h.events]).toEqual([1, []]);
  expect(words()).toEqual([`That time is free again · ${title}`, ""]);
});

it("says why when the time was not freed", async () => {
  await start();
  h.events = [plan(id(0))]; h.refuse = "That time is no longer on your schedule, or it was changed.";
  await finish(id(0));
  await look();
  await press("Free it");
  expect(h.toast).toHaveBeenLastCalledWith(h.refuse);
  expect(bar()).toBeNull();
});

it("stands alone after a finish in the task's own sheet, and Z there takes back nothing", async () => {
  await start();
  h.events = [plan(id(0)), plan(id(0), "second", 17)];
  await act(async () => { card(id(0)).click(); });
  await vi.waitFor(() => expect(document.querySelector("#ts-col")).toBeTruthy(), { timeout: 5000 });
  await settle();
  const status = must(document.querySelector<HTMLSelectElement>("#ts-col"));
  await act(async () => { status.value = "done"; status.dispatchEvent(new Event("change", { bubbles: true })); });
  await press("Save");
  await vi.waitFor(() => expect(bar()).toBeTruthy());
  expect(words()[0]).toBe(`“${title}” still has 2 times on your schedule, the first tomorrow at 3:00 PM`);
  await key(document.body, "z");
  expect(on(id(0))).toBe("done");
  await look();
  await press("Free them");
  expect(words()[0]).toBe(`Freed 2 times on your schedule · ${title}`);
});

it("counts the tasks when several were marked done at once", async () => {
  h.settings = { labsSeveralTasks: true };
  await start();
  h.events = [plan(id(0)), plan(id(1))];
  for (const one of ids.slice(0, 2)) await act(async () => { must(card(one).parentElement?.querySelector<HTMLElement>(".pick") ?? root.querySelector<HTMLElement>(`[aria-label^="Select "]`)).click(); });
  await settle();
  await press("Move to…");
  await act(async () => { must([...document.querySelectorAll<HTMLElement>("[role^=menuitem]")].find((o) => o.textContent?.trim() === "Done")).click(); });
  await settle();
  await vi.waitFor(() => expect(words()[0]).toBe("2 tasks you finished still have time on your schedule"));
  expect(asked(LIST)).toHaveLength(1);
  await look();
  await press("Free them");
  expect(h.events).toEqual([]);
  expect(words()[0]).toBe("Freed 2 times on your schedule");
});
