// @vitest-environment happy-dom
// The Done column: what was finished a while ago waits behind one row, and is there for a search, a filter and a drop.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Ctx, Task } from "../src/core";
import { olderDone } from "../src/doneFold";
import { type PersonalState, personalKey } from "../src/personal";

const h = vi.hoisted(() => ({ kv: new Map<string, unknown>() }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  view: { id: "main" }, context: { workspace: "local:ws_1" }, settings: {},
  kv: { get: async (k: string) => structuredClone(h.kv.get(k)), set: async (k: string, v: unknown) => { h.kv.set(k, structuredClone(v)); }, delete: async () => {} },
  call: async () => ({}), ui: { toast() {}, toastError() {}, openView() {} }, on: () => () => {}, onActive: () => () => {}, activeInterval: () => () => {},
} }));
vi.mock("../src/live", async (original) => ({ ...(await original<object>()), useLiveSync: () => false }));

import { Board } from "../src/Board";

const DAY = 86_400_000;
const make = (id: string, column: string, order: number, daysAgo: number, now = Date.now()): Task => ({
  id, title: `Task ${id}`, order, boardId: "b", workspaceId: "ws_1", projectId: null, column, notes: "", assignee: null, assigneeLabel: null, due: null, labels: [], fields: {},
  createdBy: { id: "me", name: "You" }, via: null, createdAt: 1, updatedAt: now - daysAgo * DAY, commentCount: 0,
});

describe("which finished tasks are older", () => {
  const now = new Date(2026, 11, 24, 9).getTime();
  const done = (days: number[]) => days.map((d, i) => make(`d${i}`, "done", i, d, now));
  it("counts what has not changed for two weeks, and always leaves the five latest", () => {
    expect([...olderDone(done([60, 50, 40, 30, 15, 14, 3, 2, 1, 0, 0]), "2026-12-24")].sort()).toEqual(["d0", "d1", "d2", "d3", "d4"]);
    expect(olderDone(done(Array.from({ length: 12 }, () => 90)), "2026-12-24").size).toBe(7);
  });
  it("does not fold a handful", () => {
    expect(olderDone(done([60, 50, 40, 30, 1, 1, 1, 1, 1]), "2026-12-24").size).toBe(0);
    expect(olderDone(done([60, 60, 60, 60, 60, 60]), "2026-12-24").size).toBe(0);
  });
});

const root = document.createElement("div");
document.body.append(root);
const KEY = personalKey("local:ws_1");
beforeEach(() => {
  const old = Array.from({ length: 8 }, (_, i) => make(`old${i}`, "done", i, 40)), late = Array.from({ length: 5 }, (_, i) => make(`new${i}`, "done", 8 + i, 1));
  h.kv.clear(); h.kv.set(KEY, { v: 1, seq: 1, createdAt: 1, comments: [], tasks: [{ ...make("a", "todo", 0, 40), labels: ["Decision"] }, ...old, ...late] });
});
afterEach(async () => { await act(() => render(null, root)); });
const settle = async () => { for (let i = 0; i < 12; i++) await act(async () => { await new Promise((r) => setTimeout(r, 2)); }); };
const mount = async () => { await act(async () => render(<Board ctx={{ workspace: "local:ws_1" } as Ctx} />, root)); await vi.waitFor(() => expect(root.querySelector("[data-task]")).toBeTruthy()); await settle(); };
const column = () => root.querySelector<HTMLElement>(".col.completed");
const cards = () => [...(column()?.querySelectorAll<HTMLElement>("[data-task]") ?? [])].map((n) => n.dataset.task);
const row = () => column()?.querySelector<HTMLButtonElement>(".col-older");
const LATE = ["new0", "new1", "new2", "new3", "new4"], OLD = Array.from({ length: 8 }, (_, i) => `old${i}`);

it("shows the late ones, counts them all, and opens and closes in place", async () => {
  await mount();
  expect(cards()).toEqual(LATE);
  expect(column()?.getAttribute("aria-label")).toBe("Done, 13 tasks");
  expect([row()?.textContent?.trim(), row()?.getAttribute("aria-expanded")]).toEqual(["Show 8 older tasks", "false"]);
  await act(async () => { row()?.focus(); row()?.click(); }); await settle();
  expect(cards()).toEqual([...OLD, ...LATE]);
  expect([row()?.textContent?.trim(), row()?.getAttribute("aria-expanded")]).toEqual(["Hide 8 older tasks", "true"]);
  expect(document.activeElement).toBe(row());
});

it("does not fold what a filter picked out, so nothing seems to be missing", async () => {
  await mount();
  await act(async () => { [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Tasks")?.click(); }); await settle();
  expect(cards()).toEqual([...OLD, ...LATE]);
});

it("a search looks at all of them", async () => {
  await mount();
  const search = root.querySelector<HTMLInputElement>('input[type="search"]');
  await act(async () => { if (search) { search.value = "old3"; search.dispatchEvent(new Event("input", { bubbles: true })); } }); await settle();
  expect(cards()).toEqual(["old3"]);
  expect(row()).toBeNull();
});

it("a card moved among the late ones keeps its place beside them and the older ones theirs", async () => {
  await mount();
  const card = root.querySelector<HTMLElement>('[data-task="new2"]');
  await act(async () => { card?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", altKey: true, bubbles: true, cancelable: true })); }); await settle();
  expect(cards()).toEqual(["new0", "new2", "new1", "new3", "new4"]);
  const saved = (h.kv.get(KEY) as PersonalState).tasks.filter((t) => t.column === "done").sort((a, b) => a.order - b.order).map((t) => t.id);
  expect(saved).toEqual([...OLD, "new0", "new2", "new1", "new3", "new4"]);
});
