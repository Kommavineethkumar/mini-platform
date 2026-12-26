// @vitest-environment happy-dom
// Finding things on the board: by a label, from the search box to what it found, with the grouping that was chosen before, and a day
// for a task that had none by dragging it onto the timeline.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { type Ctx, LABEL_FILTER, type Task, applyFieldFilter, labelFilterDef } from "../src/core";
import { type PersonalState, personalKey } from "../src/personal";
import { parsePrefs } from "../src/table";
import { TimelineView } from "../src/TimelineView";

const h = vi.hoisted(() => ({ kv: new Map<string, unknown>() }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  view: { id: "main" }, context: { workspace: "local:ws_1" }, settings: {},
  kv: { get: async (k: string) => structuredClone(h.kv.get(k)), set: async (k: string, v: unknown) => { h.kv.set(k, structuredClone(v)); }, delete: async () => {} },
  call: async () => ({}), cap: async () => { throw Object.assign(new Error("no"), { code: "unsupported" }); }, ui: { toast() {}, toastError() {}, openView() {}, setTitle() {} },
  on: () => () => {}, onActive: () => () => {}, activeInterval: () => () => {}, request: async () => ({ comments: [] }),
} }));
vi.mock("../src/live", async (original) => ({ ...(await original<object>()), useLiveSync: () => false }));
vi.mock("../src/sidebar", () => ({ syncSidebar: vi.fn(async () => {}), onSidebarActivate: () => () => {} }));
document.hasFocus = () => true;

import { Board } from "../src/Board";

const must = <T,>(v: T | null | undefined, what = "it"): T => { if (v == null) throw new Error(`${what} is not on the page`); return v; };
/** Opens or closes "Display", and chooses in one of its lists. */
const display = async () => { await act(async () => must(root.querySelector<HTMLElement>(".dm > button")).click()); await settle(); };
const choose = async (label: string, value: string) => { const el = must([...document.querySelectorAll<HTMLSelectElement>('[role="dialog"] select')].find((s) => s.labels?.[0]?.textContent === label)); await act(async () => { el.value = value; el.dispatchEvent(new Event("change", { bubbles: true })); }); await settle(); };
const WS = "local:ws_1", KEY = personalKey(WS), PREFS = "teamboard.view.workspace";
const task = (id: string, o: Partial<Task> = {}): Task => ({
  id, title: `Task ${id}`, order: 0, boardId: "b", workspaceId: "ws_1", projectId: null, column: "todo", notes: "", assignee: null, assigneeLabel: null, due: null, labels: [], fields: {},
  createdBy: { id: "me", name: "You" }, via: null, createdAt: 1, updatedAt: 2, commentCount: 0, ...o,
});
const root = document.createElement("div");
document.body.append(root);
const settle = async () => { for (let i = 0; i < 14; i++) await act(async () => { await new Promise((r) => setTimeout(r, 2)); }); };
const mount = async (tasks: Task[]) => {
  h.kv.set(KEY, { v: 1, seq: 9, createdAt: 1, comments: [], tasks });
  await act(async () => render(<Board ctx={{ workspace: WS } as Ctx} />, root));
  await vi.waitFor(() => expect(root.querySelector("[data-task]")).toBeTruthy()); await settle();
};
const cards = () => [...root.querySelectorAll<HTMLElement>("[data-task]")].map((n) => n.dataset.task).join(" ");
const press = async (words: string) => { const b = must([...root.querySelectorAll<HTMLElement>("button")].find((x) => (x.getAttribute("aria-label") ?? x.textContent)?.trim().startsWith(words)), words); await act(async () => { b.click(); }); await settle(); };
const pick = async (label: string, value: string) => { const s = must(root.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`), label); await act(async () => { s.value = value; s.dispatchEvent(new Event("change", { bubbles: true })); }); await settle(); };
const kept = () => (h.kv.get(KEY) as PersonalState).tasks;
beforeEach(() => h.kv.clear());
afterEach(async () => { await act(() => render(null, root)); });

it("offers the labels on the board to filter by, each once however it is written", () => {
  const tasks = [task("a", { labels: ["Docs", "Bug"] }), task("b", { labels: ["docs "] }), task("c")], def = must(labelFilterDef(tasks));
  expect(def.options?.map((o) => o.label)).toEqual(["Bug", "Docs"]);
  expect(applyFieldFilter(tasks, def, "docs", []).map((t) => t.id)).toEqual(["a", "b"]);
  expect(applyFieldFilter(tasks, def, "none", []).map((t) => t.id)).toEqual(["c"]);
  expect(labelFilterDef([task("c")])).toBeNull();
});

it("shows the tasks with a label, and a task added then has it too", async () => {
  await mount([task("a", { labels: ["Docs"] }), task("b", { order: 1 })]);
  await press("Filters");
  await pick("Filter by field", LABEL_FILTER);
  await pick("Label is", "docs");
  expect(cards()).toBe("a");
  await press("Add a task to To do");
  const box = must(root.querySelector<HTMLInputElement>('input[aria-label="New task in To do"]'));
  await act(async () => { box.value = "Write it down"; box.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); }); await settle();
  expect(kept().find((t) => t.title === "Write it down")?.labels).toEqual(["Docs"]);
  expect(cards().split(" ")).toHaveLength(2);
});

it("goes from the search to the first match with Enter or Down, and stays put without words or without a match", async () => {
  await mount([task("a"), task("b", { order: 1, title: "Call the printer" })]);
  const box = must(root.querySelector<HTMLInputElement>('input[type="search"]'));
  const key = async (k: string) => { box.focus(); const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }); await act(async () => { box.dispatchEvent(e); }); await settle(); };
  const type = async (words: string) => { await act(async () => { box.value = words; box.dispatchEvent(new Event("input", { bubbles: true })); }); await settle(); };
  await key("ArrowDown");
  expect(document.activeElement).toBe(box);
  await type("printer");
  for (const k of ["Enter", "ArrowDown"]) { await key(k); expect((document.activeElement as HTMLElement).dataset.task).toBe("b"); }
  await type("nothing like this");
  await key("Enter");
  expect(document.activeElement).toBe(box);
});

it("does not offer Me on your own board, and Agents once one has a task", async () => {
  await mount([task("a")]);
  await press("Filters");
  expect(root.querySelector('[aria-label="Show tasks for"]')).toBeNull();
  await act(() => render(null, root));
  await mount([task("a"), task("b", { order: 1, assigneeLabel: "Writer" })]);
  await press("Filters");
  expect(must(root.querySelector('[aria-label="Show tasks for"]')).textContent).toMatch(/^\s*All\s*Agents\s*$/);
});

it("keeps the grouping of the cards and of the timeline for the next time", async () => {
  await mount([task("a", { fields: { priority: "high" } })]);
  await display();
  const by = "priority";
  await choose("Rows", by); await display();
  await press("Timeline");
  await press("Status");
  expect(parsePrefs(h.kv.get(PREFS))).toMatchObject({ view: "timeline", group: by, timeline: "status" });
  await act(() => render(null, root));
  await mount(kept());
  expect(must([...root.querySelectorAll('[aria-label="Group the timeline by"] button')].find((b) => /true/.test(`${b.getAttribute("aria-pressed")}${b.getAttribute("aria-checked")}${b.getAttribute("aria-selected")}`))).textContent).toBe("Status");
  await press("Board");
  expect([...root.querySelectorAll(".ln-name")].map((n) => n.textContent)).toEqual(["High"]);
  await display(); await choose("Rows", "");
  expect(root.querySelector(".lanes")).toBeNull();
  expect(parsePrefs(h.kv.get(PREFS)).group).toBeUndefined();
});

it("gives a task without a date the day it is dragged onto, and none when it is let go elsewhere or Escape is pressed", async () => {
  const onDay = vi.fn(), onOpen = vi.fn(), today = "2026-12-10";
  await act(async () => render(<TimelineView tasks={[task("a", { due: "2026-12-11" }), task("b", { order: 1 })]} milestones={[]} columns={[{ id: "todo", name: "To do" }, { id: "done", name: "Done" }]} today={today} selected={null} narrow={false} onOpen={onOpen} onOpenMilestone={() => {}} onReschedule={onDay} />, root));
  const box = (el: Element | null, r: { left: number; top: number; width: number; height: number }) => { must(el).getBoundingClientRect = () => ({ ...r, x: r.left, y: r.top, right: r.left + r.width, bottom: r.top + r.height, toJSON: () => r }) as DOMRect; };
  const days = Number(must(root.querySelector<HTMLElement>(".tl-grid")).style.getPropertyValue("--days"));
  box(root.querySelector(".tl-scroll"), { left: 0, top: 0, width: 100 + days * 20, height: 200 });
  box(root.querySelector(".tl-corner"), { left: 0, top: 0, width: 100, height: 30 });
  box(root.querySelector(".tl-head"), { left: 100, top: 0, width: days * 20, height: 30 });
  const chip = must(root.querySelector<HTMLElement>('[data-unscheduled="b"]'));
  const at = async (type: string, x: number, y: number) => { await act(async () => { chip.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, button: 0, clientX: x, clientY: y, pointerType: "mouse" })); }); };
  const tag = must(root.querySelector<HTMLElement>(".tl-today-tag")).style.left, offset = Number(/calc\((\d+)/.exec(tag)?.[1]);
  const drag = async (x: number, y: number) => { await at("pointerdown", 10, 400); await at("pointermove", x, y); };
  await drag(100 + (offset + 2) * 20 + 5, 80);
  expect(root.querySelector(".tl-landing")).toBeTruthy();
  expect(root.querySelector(".tl-ghost")?.textContent).toContain("Task b");
  await at("pointerup", 100 + (offset + 2) * 20 + 5, 80);
  await act(async () => { chip.click(); }); // the browser's click at the end of the drag
  expect(onDay).toHaveBeenCalledTimes(1);
  expect(onDay).toHaveBeenCalledWith(expect.objectContaining({ id: "b" }), "2026-12-12");
  expect(onOpen).not.toHaveBeenCalled();
  await drag(300, 80);
  await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  await at("pointerup", 300, 80);
  await drag(300, 390); await at("pointerup", 300, 390);
  expect(onDay).toHaveBeenCalledTimes(1);
  await at("pointerdown", 10, 400); await at("pointerup", 10, 400);
  await act(async () => { chip.click(); });
  expect(onOpen).toHaveBeenCalledTimes(1);
});
