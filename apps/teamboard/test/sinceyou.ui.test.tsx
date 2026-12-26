// @vitest-environment happy-dom
// Since you last looked (Labs) on a personal board, where an app or an agent changes tasks while the person is away: off it
// leaves no trace; the first visit is quiet; on coming back one line says what changed and shows those cards; the person's own
// changes are not news; a glance loses nothing; and a turned-off switch takes it all away.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Task } from "../src/core";
import { personalKey, type PersonalState } from "../src/personal";
import type { Seen } from "../src/since";

const WS = "local:ws_s", KEY = "teamboard.seen.workspace";
const h = vi.hoisted(() => ({ kv: new Map<string, unknown>(), get: vi.fn(), set: vi.fn(), settings: {} as Record<string, unknown>, on: new Map<string, Set<(v: unknown) => void>>(), active: new Set<(v: boolean) => void>(), shown: true }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  view: { id: "main" }, context: { workspace: "local:ws_s" }, get settings() { return h.settings; },
  kv: { get: h.get, set: h.set, delete: async (k: string) => { h.kv.delete(k); } }, ui: { toast() {}, toastError() {}, openView() {} }, call: async () => ({}),
  on: (type: string, fn: (v: unknown) => void) => { const s = h.on.get(type) ?? new Set(); s.add(fn); h.on.set(type, s); return () => { s.delete(fn); }; },
  onActive: (fn: (v: boolean) => void) => { h.active.add(fn); fn(h.shown); return () => { h.active.delete(fn); }; }, activeInterval: () => () => {},
} }));

import { Board } from "../src/Board";

const NOW = new Date(2026, 2, 20, 9).getTime(), MIN = 60_000, HOUR = 60 * MIN;
const task = (id: string, o: Partial<Task> = {}): Task => ({
  id, title: `Task ${id}`, order: 0, boardId: personalKey(WS), workspaceId: WS, projectId: null, column: "todo", notes: "", assignee: null, assigneeLabel: null,
  due: null, labels: [], fields: {}, createdBy: { id: "me", name: "You" }, via: null, createdAt: 1, updatedAt: 1, commentCount: 0, ...o,
});
const me = { assignee: "user:me" as Task["assignee"], assigneeLabel: "You" };
const root = document.createElement("div");
document.body.append(root);
const save = (tasks: Task[]) => h.kv.set(personalKey(WS), { v: 1, seq: 50, createdAt: 1, tasks, comments: [] } satisfies PersonalState);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  h.settings = { labsSinceYou: true }; h.kv.clear(); h.shown = true;
  h.get.mockImplementation(async (k: string) => (h.kv.has(k) ? structuredClone(h.kv.get(k)) : undefined));
  h.set.mockImplementation(async (k: string, v: unknown) => { h.kv.set(k, structuredClone(v)); });
  save([task("a", { column: "doing" }), task("b"), task("c"), task("still")]);
});
afterEach(async () => { await act(() => render(null, root)); h.get.mockReset(); h.set.mockReset(); h.on.clear(); h.active.clear(); vi.useRealTimers(); });

const settle = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const mount = async () => { await act(async () => render(<Board ctx={{ workspace: WS }} />, root)); await vi.waitFor(() => expect(root.querySelector("[data-task]")).toBeTruthy()); await settle(); };
const close = async () => { await act(() => render(null, root)); await settle(); };
const later = (ms: number) => vi.setSystemTime(Date.now() + ms);
const show = async (on: boolean) => { h.shown = on; await act(async () => { for (const fn of h.active) fn(on); for (const fn of h.on.get("visibility") ?? []) fn(on); }); await settle(); };
const notice = () => root.querySelector<HTMLElement>(".tb-since");
const said = () => notice()?.querySelector(".mini-banner-body")?.textContent?.split(".")[0];
const chip = () => [...root.querySelectorAll<HTMLButtonElement>('[aria-label="Quick filters"] button')].find((b) => b.textContent?.startsWith("Since you last looked"));
const cards = () => [...root.querySelectorAll<HTMLElement>("[data-task]")].map((c) => c.dataset.task).sort();
const words = () => Object.fromEntries([...root.querySelectorAll<HTMLElement>("[data-task]")].flatMap((c) => { const q = c.querySelector(".t-since"); return q ? [[c.dataset.task, q.textContent?.trim()]] : []; }));
const button = (text: string) => [...root.querySelectorAll<HTMLElement>("button")].find((b) => b.textContent?.trim() === text);
const press = async (el: HTMLElement | null | undefined) => { if (!el) throw new Error("nothing to press"); await act(async () => { el.focus(); el.click(); }); await settle(); };
const altRight = async (id: string) => { await act(async () => { root.querySelector(`[data-task="${id}"]`)?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", altKey: true, bubbles: true, cancelable: true })); }); await settle(); };
const setSettings = async (s: Record<string, unknown>) => { h.settings = s; await act(async () => { for (const fn of h.on.get("settings") ?? []) fn(s); }); await settle(); };
const kept = () => h.kv.get(KEY) as Seen | undefined;
/** What an app or an agent did while the person was away. */
const away = () => save([task("a", { column: "done" }), task("b", me), task("c"), task("still"), task("n1", { createdAt: 5 }), task("n2", { createdAt: 6 })]);
const visitThenAway = async (ms = HOUR) => { await mount(); await close(); away(); later(ms); };

it("leaves no trace and reads nothing when it is off", async () => {
  h.settings = {};
  await visitThenAway(); await mount(); await show(false); await show(true);
  expect([notice(), chip(), kept(), h.active.size]).toEqual([null, undefined, undefined, 0]);
  expect(h.get.mock.calls.some(([k]) => k === KEY)).toBe(false);
});

it("is quiet on the first visit, and keeps where things are", async () => {
  await mount();
  expect([notice(), chip()]).toEqual([null, undefined]);
  expect(kept()?.rows).toEqual({ a: ["doing", "", ""], b: ["todo", "", ""], c: ["todo", "", ""], still: ["todo", "", ""] });
});

it("says what changed on coming back, and Show them keeps just those cards, with what changed on each", async () => {
  await visitThenAway(); await mount();
  expect(said()).toBe("2 new tasks, 1 moved to Done, 1 now yours");
  expect(notice()?.textContent).toContain("This device last had the board open today at");
  expect([words(), cards().length]).toEqual([{}, 6]); // nothing is lit before it is asked for
  await press(button("Show them"));
  expect(notice()).toBeNull();
  expect(cards()).toEqual(["a", "b", "n1", "n2"]);
  expect(words()).toEqual({ a: "Moved from Doing to Done", b: "Now yours", n1: "New", n2: "New" });
  expect((document.activeElement as HTMLElement).dataset.task).toBeTruthy();
  expect([chip()?.getAttribute("aria-pressed"), chip()?.textContent]).toEqual(["true", "Since you last looked4"]);
  await press(button("Clear filters"));
  expect([cards().length, words()]).toEqual([6, {}]);
  await press(root.querySelector<HTMLElement>('button[aria-expanded="false"].btn'));
  await press(chip());
  expect(cards()).toHaveLength(4);
});

it("shows every changed card, whatever was filtered before", async () => {
  // An agent has "still", before and after: the board then offers to show the agents' tasks alone.
  const agents = () => { const kept = h.kv.get(personalKey(WS)) as PersonalState; save(kept.tasks.map((t) => (t.id === "still" ? { ...t, assignee: "bot:u1/claude" as Task["assignee"], assigneeLabel: "Claude" } : t))); };
  agents(); await mount(); await close(); away(); agents(); later(HOUR); await mount();
  await press(button("Agents"));
  expect(cards()).toEqual(["still"]);
  await press(button("Show them"));
  expect(cards()).toHaveLength(4);
});

it("can be dismissed with the button or Escape, and does not come back", async () => {
  await visitThenAway(); await mount();
  await act(async () => { button("Show them")?.focus(); button("Show them")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); }); await settle();
  expect([notice(), chip()]).toEqual([null, undefined]);
  await close(); later(HOUR); await mount();
  expect(notice()).toBeNull();
});

it("says nothing after a short absence, but a glance does not lose what changed", async () => {
  await visitThenAway(10 * MIN); await mount();
  expect(notice()).toBeNull();
  await altRight("c"); // the person moves one card themselves, then leaves within seconds
  await close(); later(HOUR); await mount();
  expect(said()).toBe("2 new tasks, 1 moved to Done, 1 now yours");
});

it("notices when the board stayed open out of sight, and follows what the person does meanwhile", async () => {
  await mount(); await show(false); away(); later(HOUR); await show(true);
  expect(said()).toBe("2 new tasks, 1 moved to Done, 1 now yours");
  await altRight("n1"); await altRight("c"); // still new to them; their own move is no news
  expect(said()).toBe("2 new tasks, 1 moved to Done, 1 now yours");
  later(1000); await show(false); later(5 * MIN); await show(true);
  expect(said()).toBe("2 new tasks, 1 moved to Done, 1 now yours"); // not answered yet
});

it("counts the board as looked at once it has been in sight for a while", async () => {
  await visitThenAway();
  const timeouts = vi.spyOn(window, "setTimeout");
  await mount();
  const sight = timeouts.mock.calls.find(([, ms]) => ms === 20_000)?.[0];
  expect(kept()?.rows.n1).toBeUndefined();
  act(() => { if (typeof sight === "function") sight(); });
  expect(kept()?.rows).toMatchObject({ a: ["done", "", ""], n1: ["todo", "", ""] });
  timeouts.mockRestore();
});

it("goes at once when it is turned off, and starts afresh when turned on again on an open board", async () => {
  await visitThenAway(); await mount(); await press(button("Show them"));
  await setSettings({});
  expect([notice(), chip(), words(), cards().length, h.active.size]).toEqual([null, undefined, {}, 6, 0]);
  save([task("a"), task("x")]); later(HOUR); await show(true);
  await setSettings({ labsSinceYou: true });
  expect(notice()).toBeNull();
  expect(Object.keys(kept()?.rows ?? {})).toEqual(["a", "x"]);
});

it("reads damaged storage as a first visit, and leaves storage alone that it could not read", async () => {
  h.kv.set(KEY, { v: 1, rows: "?" });
  await mount();
  expect(notice()).toBeNull();
  expect(kept()?.v).toBe(1);
  await close();
  const get = h.get.getMockImplementation();
  h.get.mockImplementation(async (k: string) => { if (k === KEY) throw new Error("no storage"); return get?.(k); });
  h.set.mockClear(); later(HOUR); away(); await mount(); await close();
  expect(notice()).toBeNull();
  expect(h.set.mock.calls.some(([k]) => k === KEY)).toBe(false);
});
