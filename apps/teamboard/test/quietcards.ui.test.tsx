// @vitest-environment happy-dom
// Cards gone quiet (Labs) on a personal board: off it leaves no trace and reads nothing; on, a quiet card says so, the chip
// shows only while there is one, the choice of days is remembered on this device, and a turned-off switch takes it all back.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Task } from "../src/core";
import { personalKey, type PersonalState } from "../src/personal";

const WS = "local:ws_q";
const h = vi.hoisted(() => ({ kv: new Map<string, unknown>(), get: vi.fn(), set: vi.fn(), settings: {} as Record<string, unknown>, on: new Map<string, Set<(v: unknown) => void>>() }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  view: { id: "main" }, context: { workspace: "local:ws_q" }, get settings() { return h.settings; },
  kv: { get: h.get, set: h.set, delete: async (k: string) => { h.kv.delete(k); } }, ui: { toast() {}, toastError() {}, openView() {} }, call: async () => ({}),
  on: (type: string, fn: (v: unknown) => void) => { const s = h.on.get(type) ?? new Set(); s.add(fn); h.on.set(type, s); return () => { s.delete(fn); }; },
  onActive: () => () => {}, activeInterval: () => () => {},
} }));

import { Board } from "../src/Board";

const NOW = new Date(2026, 2, 20, 9).getTime();
const ago = (d: number) => new Date(2026, 2, 20 - d, 9).getTime();
const task = (id: string, days: number, o: Partial<Task> = {}): Task => ({
  id, title: `Task ${id}`, order: 0, boardId: personalKey(WS), workspaceId: WS, projectId: null, column: "doing", notes: "", assignee: null, assigneeLabel: null,
  due: null, labels: [], fields: {}, createdBy: { id: "me", name: "You" }, via: null, createdAt: 1, updatedAt: ago(days), commentCount: 0, ...o,
});
const root = document.createElement("div");
document.body.append(root);
const save = (tasks: Task[]) => h.kv.set(personalKey(WS), { v: 1, seq: 1, createdAt: 1, tasks, comments: [] } satisfies PersonalState);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  h.settings = { labsQuietCards: true }; h.kv.clear();
  h.get.mockImplementation(async (k: string) => (h.kv.has(k) ? structuredClone(h.kv.get(k)) : undefined));
  h.set.mockImplementation(async (k: string, v: unknown) => { h.kv.set(k, structuredClone(v)); });
  save([task("nine", 9), task("talked", 8, { commentCount: 2 }), task("four", 4), task("new", 0), task("waiting", 30, { column: "todo" }), task("finished", 30, { column: "done" })]);
});
afterEach(async () => { await act(() => render(null, root)); h.get.mockReset(); h.set.mockReset(); h.on.clear(); vi.useRealTimers(); });

const settle = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const mount = async () => { await act(async () => render(<Board ctx={{ workspace: WS }} />, root)); await vi.waitFor(() => expect(root.querySelector("[data-task]")).toBeTruthy()); await settle(); };
const lines = () => Object.fromEntries([...root.querySelectorAll<HTMLElement>("[data-task]")].flatMap((c) => { const q = c.querySelector(".t-quiet"); return q ? [[c.dataset.task, q.textContent?.trim()]] : []; }));
const chip = () => [...root.querySelectorAll<HTMLButtonElement>('[aria-label="Quick filters"] button')].find((b) => b.textContent?.startsWith("Gone quiet"));
const choice = () => root.querySelector<HTMLSelectElement>('select[aria-label="A card is quiet after"]');
const cards = () => [...root.querySelectorAll<HTMLElement>("[data-task]")].map((c) => c.dataset.task).sort();
const press = async (el: HTMLElement | null | undefined) => { if (!el) throw new Error("nothing to press"); await act(async () => { el.click(); }); await settle(); };
const choose = async (v: string) => { await act(async () => { const s = choice(); if (!s) throw new Error("no choice"); s.value = v; s.dispatchEvent(new Event("change", { bubbles: true })); }); await settle(); };
const setSettings = async (s: Record<string, unknown>) => { h.settings = s; await act(async () => { for (const fn of h.on.get("settings") ?? []) fn(s); }); await settle(); };
const readsQuiet = () => h.get.mock.calls.some(([k]) => k === "teamboard.quiet");

it("leaves no trace and reads nothing when it is off", async () => {
  h.settings = {};
  await mount();
  expect([lines(), chip(), choice(), readsQuiet()]).toEqual([{}, undefined, null, false]);
});

it("says it on the card, and filters to the quiet ones", async () => {
  await mount();
  expect(lines()).toEqual({ nine: "No change in 9 days", talked: "No change in 8 days, comments aside" });
  expect(chip()?.textContent).toBe("Gone quiet2");
  await press(chip());
  expect(chip()?.getAttribute("aria-pressed")).toBe("true");
  expect(cards()).toEqual(["nine", "talked"]);
  expect(root.querySelector("#tb-filters")?.textContent).toContain("Comments do not count as a change.");
  await press([...root.querySelectorAll<HTMLElement>("button")].find((b) => b.textContent?.trim() === "Clear filters"));
  expect(cards()).toHaveLength(6);
  expect(chip()?.getAttribute("aria-pressed")).toBe("false");
});

it("remembers the number of days on this device, and hides the chip when nothing is that quiet", async () => {
  h.kv.set("teamboard.quiet", { days: 3 });
  await mount();
  expect(choice()?.value).toBe("3");
  expect(Object.keys(lines()).sort()).toEqual(["four", "nine", "talked"]);
  await choose("14");
  expect(h.set).toHaveBeenCalledWith("teamboard.quiet", { days: 14 }, WS);
  expect([lines(), chip()]).toEqual([{}, undefined]);
  expect(choice()).toBeTruthy(); // still there to choose a shorter time
});

it("keeps the chip while it is on, even with nothing left to show", async () => {
  await mount(); await press(chip()); await choose("14");
  expect(chip()?.textContent).toBe("Gone quiet");
  expect(root.querySelector(".tb-nomatch")?.textContent).toContain("No tasks match these filters.");
  await press([...root.querySelectorAll<HTMLElement>(".tb-nomatch button")][0]);
  expect(cards()).toHaveLength(6);
});

it("is taken back at once when it is turned off mid-use, and does not come back filtered", async () => {
  await mount(); await press(chip());
  await setSettings({});
  expect([lines(), chip(), choice()]).toEqual([{}, undefined, null]);
  expect(cards()).toHaveLength(6);
  await setSettings({ labsQuietCards: true });
  expect(chip()?.getAttribute("aria-pressed")).toBe("false");
});

it("holds with storage that fails, and a moved card is no longer quiet", async () => {
  const get = h.get.getMockImplementation();
  h.get.mockImplementation(async (k: string) => { if (k === "teamboard.quiet") throw new Error("no storage"); return get?.(k); });
  await mount();
  expect(choice()?.value).toBe("7");
  await act(async () => { root.querySelector('[data-task="nine"]')?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", altKey: true, bubbles: true, cancelable: true })); }); await settle();
  expect(lines()).toEqual({ talked: "No change in 8 days, comments aside" });
});
