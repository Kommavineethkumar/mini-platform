// @vitest-environment happy-dom
// Your own views of the board (Labs) on an organisation board: off it leaves no trace; on, what is filtered can be named in
// Filters, pressed on and off, renamed, updated, moved and deleted with Undo, and one that names somebody who left still works.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { FieldDef, Person, Task } from "../src/core";

const h = vi.hoisted(() => ({ request: vi.fn(), toast: vi.fn(), toastError: vi.fn(), settings: {} as Record<string, unknown>, kv: new Map<string, unknown>(), read: [] as string[], broken: false, on: new Map<string, Set<(v: unknown) => void>>() }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  view: { id: "main" }, context: { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" }, get settings() { return h.settings; },
  kv: { get: async (k: string) => { h.read.push(k); return structuredClone(h.kv.get(k)); }, set: async (k: string, v: unknown) => { if (h.broken) throw new Error("full"); h.kv.set(k, structuredClone(v)); } }, ui: { toast: h.toast, toastError: h.toastError, openView() {} },
  on: (type: string, fn: (v: unknown) => void) => { const s = h.on.get(type) ?? new Set(); s.add(fn); h.on.set(type, s); return () => { s.delete(fn); }; },
  onActive: () => () => {}, activeInterval: () => () => {}, portal: { request: h.request }, request: async () => ({ comments: [] }),
} }));
vi.mock("../src/live", async (original) => ({ ...(await original<object>()), useLiveSync: () => false }));
vi.mock("../src/sidebar", () => ({ syncSidebar: async () => {}, onSidebarActivate: () => () => {} }));

import { Board } from "../src/Board";

const KEY = "teamboard.views.prj_1";
const task = (id: string, o: Partial<Task> = {}): Task => ({
  id, title: `Task ${id}`, order: 0, boardId: "b1", workspaceId: "ws_1", projectId: "prj_1", column: "todo", notes: "", assignee: null, assigneeLabel: null, due: null, labels: [], fields: {},
  createdBy: { id: "ana", name: "Ana" }, via: null, createdAt: 1, updatedAt: 1, commentCount: 0, ...o,
});
const ana: Person = { id: "ana", name: "Ana", email: "a@x.test", role: "member" }, asha: Person = { id: "asha", name: "Asha", email: "r@x.test", role: "member" };
const OWNER: FieldDef = { id: "own", name: "Owner", type: "person" };
let tasks: Task[] = [], people = [ana, asha];
const root = document.createElement("div");
document.body.append(root);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 2, 11, 10) });
  h.settings = { labsSavedViews: true }; h.kv.clear(); h.read.length = 0; h.broken = false; people = [ana, asha];
  tasks = [task("a", { assignee: "user:ana", assigneeLabel: "Ana", due: "2026-03-12" }), task("b", { order: 1, assignee: "user:ana", assigneeLabel: "Ana", fields: { own: "asha" } }), task("c", { order: 2, due: "2026-03-01", labels: ["launch"] })];
  h.request.mockImplementation(async (_a: string, method: string, path: string) => {
    if (method === "GET" && path.endsWith("/board")) return { board: { id: "b1", orgId: "org_1", workspaceId: "ws_1", projectId: "prj_1", workspace: { id: "ws_1", name: "Team" }, project: { id: "prj_1", name: "Launch" }, onboarded: true,
      columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }], fields: [OWNER] }, tasks: structuredClone(tasks), people, can: { write: true, columns: false } };
    if (method === "GET" && path.includes("/milestones")) return { milestones: [] };
    if (method === "GET" && path.replace(/^\//, "") === "me") return { user: { id: "ana", name: "Ana" } };
    return {};
  });
});
afterEach(async () => { await act(() => render(null, root)); h.request.mockReset(); h.toast.mockReset(); h.toastError.mockReset(); h.on.clear(); vi.useRealTimers(); });

const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const mount = async () => { await act(async () => render(<Board ctx={{ account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" }} />, root)); await vi.waitFor(() => expect(root.querySelector("[data-task]")).toBeTruthy()); await settle(); };
const press = async (el: Element | null | undefined) => { if (!(el instanceof HTMLElement)) throw new Error("nothing to press"); await act(async () => { el.focus(); el.click(); }); await settle(); };
const byText = (text: string, inside: ParentNode = document) => [...inside.querySelectorAll<HTMLElement>("button")].find((b) => b.textContent?.trim() === text);
const filters = () => root.querySelector<HTMLElement>("#tb-filters");
const row = () => root.querySelector('[aria-label="Your views"]');
/** The chips as they read: ">" for the one that is on. */
const chips = () => [...(row()?.querySelectorAll("[data-view] .mini-chip") ?? [])].map((c) => `${c.getAttribute("aria-pressed") === "true" ? ">" : ""}${c.querySelector(".mini-chip-t")?.textContent} ${c.querySelector(".mini-chip-n")?.textContent}`);
const chip = (name: string) => [...(row()?.querySelectorAll<HTMLElement>("[data-view] .mini-chip") ?? [])].find((c) => c.querySelector(".mini-chip-t")?.textContent?.startsWith(name));
const cards = () => [...root.querySelectorAll<HTMLElement>("[data-task]")].map((t) => t.dataset.task).join("");
const name = () => document.querySelector<HTMLInputElement>(".sv-name input");
const type = async (value: string) => { const el = name(); if (!el) throw new Error("no name"); await act(async () => { el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); }); };
const save = async (as?: string) => { await press(byText("Save this view")); if (as) await type(as); await press(byText("Save")); };
const menu = async (view: string, item: string) => { await press(root.querySelector(`[aria-label="Options for ${view}"]`)); await press([...document.querySelectorAll('[role="menuitem"]')].find((m) => m.textContent?.trim() === item)); };
const stored = () => (h.kv.get(KEY) as { views: { name: string }[] } | undefined)?.views.map((v) => v.name);
const mine = async () => { await press(byText("Filters")); await press(byText("Me", filters() ?? undefined)); };

it("leaves no trace and reads nothing when it is off", async () => {
  h.settings = {};
  await mount(); await mine();
  expect([byText("Save this view"), row(), h.read.includes(KEY)]).toEqual([undefined, null, false]);
});

it("names what is on screen, and the name turns it on and off", async () => {
  await mount();
  expect(byText("Save this view")).toBeUndefined();
  await mine();
  await press(byText("Due soon1", filters() ?? undefined) ?? byText("Due soon", filters() ?? undefined));
  await press(byText("Save this view"));
  expect(name()?.value).toBe("Mine, due soon");
  await press(byText("Save"));
  expect([chips(), stored(), byText("Save this view"), filters()?.hidden]).toEqual([[">Mine, due soon 1"], ["Mine, due soon"], undefined, true]);
  expect(document.activeElement).toBe(chip("Mine"));
  expect(cards()).toBe("a");
  await press(chip("Mine"));
  expect([cards(), chips()]).toEqual(["abc", ["Mine, due soon 1"]]);
  await press(chip("Mine"));
  expect([cards(), chips(), filters()?.hidden]).toEqual(["a", [">Mine, due soon 1"], true]);
  await act(() => render(null, root));
  await mount(); // the next morning
  expect([cards(), chips()]).toEqual(["abc", ["Mine, due soon 1"]]);
});

it("sets the view and its sort too, and goes back to the ones before", async () => {
  await mount();
  await press([...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Table"));
  await press([...root.querySelectorAll(".tv-sort")].find((b) => b.textContent?.startsWith("Due")));
  await press(byText("Filters"));
  await save();
  expect(chips()).toEqual([">Table by due 3"]);
  await press(chip("Table")); // off: everything, unsorted
  expect(root.querySelector('[aria-sort="ascending"]')).toBeNull();
  await press([...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Board"));
  await press(chip("Table"));
  expect([!!root.querySelector("table"), chips()]).toEqual([true, [">Table by due 3"]]);
  await press(chip("Table"));
  expect([!!root.querySelector(".tb-cols"), cards()]).toEqual([true, "abc"]);
});

it("renames, updates, moves and deletes from its menu, each with an Undo", async () => {
  await mount(); await mine();
  await save("Mine");
  await press(chip("Mine")); // off
  await press(byText("Filters"));
  if (filters()?.hidden) await press(byText("Filters"));
  await press([...(filters()?.querySelectorAll("button") ?? [])].find((b) => b.textContent?.startsWith("Overdue")));
  await save();
  expect(chips()).toEqual(["Mine 2", ">Overdue 1"]);
  await menu("Overdue", "Move left");
  expect([chips(), stored()]).toEqual([[">Overdue 1", "Mine 2"], ["Overdue", "Mine"]]);
  await menu("Overdue", "Rename");
  await type("mine");
  expect([document.querySelector('[role="alert"]')?.textContent, (byText("Save") as HTMLButtonElement).disabled]).toEqual(["You have a view with this name.", true]);
  await type("Late"); await press(byText("Save"));
  expect(stored()).toEqual(["Late", "Mine"]);
  await press(byText("UndoZ") ?? root.querySelector(".tb-undo-btn"));
  expect(stored()).toEqual(["Overdue", "Mine"]);
  // more is on now than the view says
  await press(byText("Filters, 1") ?? [...root.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Filters")));
  await press([...(filters()?.querySelectorAll("button") ?? [])].find((b) => b.textContent?.startsWith("Due soon")));
  expect(chips()).toEqual(["Overdue · changed 1", "Mine 2"]);
  await menu("Overdue", "Update to what is on screen");
  expect(chips()).toEqual([">Overdue 2", "Mine 2"]);
  await menu("Overdue", "Delete");
  expect([chips(), cards()]).toEqual([["Mine 2"], "ac"]); // what is on screen stays
  await act(async () => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "z", bubbles: true })); });
  await settle();
  expect([chips(), stored()]).toEqual([[">Overdue 2", "Mine 2"], ["Overdue", "Mine"]]);
});

it("says so when somebody it names has gone, works with the rest, and can be updated", async () => {
  h.kv.set(KEY, { v: 1, views: [{ id: "v1", name: "Theo's", state: { view: "board", who: "me", field: { id: "own", value: "theo", name: "Owner", label: "Theo" } } }] });
  await mount();
  await press(chip("Theo's"));
  expect([cards(), root.querySelector(".sv-gone span")?.textContent]).toEqual(["ab", "“Theo” is not on this board any more, so this view works with the rest."]);
  await press(byText("Update the view"));
  expect([root.querySelector(".sv-gone"), chips()]).toEqual([null, [">Theo's 2"]]);
});

it("keeps five in sight and the rest under More, and the pressed one always in sight", async () => {
  h.kv.set(KEY, { v: 1, views: Array.from({ length: 7 }, (_, i) => ({ id: `v${i}`, name: `View ${i}`, state: { query: i === 6 ? "launch" : `task ${i}` } })) });
  await mount();
  expect(chips()).toHaveLength(5);
  await press(root.querySelector('[aria-label="More views, 2"]'));
  await press([...document.querySelectorAll('[role="menuitem"]')].find((m) => m.textContent?.startsWith("View 6")));
  expect([chips().at(-1), cards()]).toEqual([">View 6 1", "c"]);
});

it("holds while the board is open, and says so, when it cannot be kept", async () => {
  h.broken = true;
  await mount(); await mine(); await save();
  expect([chips(), h.toastError.mock.calls]).toEqual([[">Mine 2"], [["Your views could not be kept on this device. They hold until you close the board."]]]);
});

it("goes at once when it is turned off, and what is filtered stays", async () => {
  await mount(); await mine(); await save();
  h.settings = {};
  await act(async () => { for (const fn of h.on.get("settings") ?? []) fn({}); }); await settle();
  expect([row(), cards()]).toEqual([null, "ab"]);
});
