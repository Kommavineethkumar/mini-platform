// @vitest-environment happy-dom
// The open task: on to the next one without closing, the days for its date, Enter to save, and a comment taken back. And a card
// renamed where it stands.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setOverlayHold, setOverlayReady } from "@mini/kit";
import type { Comment, Ctx, Task } from "../src/core";
import { dueChoices } from "../src/cardDays";
import { keyIntent } from "../src/keys";
import { type PersonalState, personalKey } from "../src/personal";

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
const WS = "local:ws_1", KEY = personalKey(WS);
const task = (id: string, o: Partial<Task> = {}): Task => ({
  id, title: `Task ${id}`, order: 0, boardId: "b", workspaceId: "ws_1", projectId: null, column: "todo", notes: "", assignee: null, assigneeLabel: null, due: null, labels: [], fields: {},
  createdBy: { id: "me", name: "You" }, via: null, createdAt: 1, updatedAt: 2, commentCount: 0, ...o,
});
const root = document.createElement("div");
document.body.append(root);
const settle = async () => { for (let i = 0; i < 14; i++) await act(async () => { await new Promise((r) => setTimeout(r, 2)); }); };
const mount = async (tasks: Task[], comments: Comment[] = []) => {
  h.kv.set(KEY, { v: 1, seq: 9, createdAt: 1, comments, tasks });
  await act(async () => render(<Board ctx={{ workspace: WS } as Ctx} />, root));
  await vi.waitFor(() => expect(root.querySelector("[data-task]")).toBeTruthy()); await settle();
};
const press = async (words: string) => { const b = must([...root.querySelectorAll<HTMLElement>("button")].find((x) => (x.getAttribute("aria-label") ?? x.textContent)?.trim().startsWith(words)), words); await act(async () => { b.click(); }); await settle(); };
const kept = () => h.kv.get(KEY) as PersonalState;
const card = (id: string) => must(root.querySelector<HTMLElement>(`[data-task="${id}"]`), id);
const sheet = () => document.querySelector<HTMLElement>(".mini-sheet");
const title = () => sheet()?.querySelector<HTMLTextAreaElement>('[aria-label="Task title"]')?.value;
const button = (words: string) => must([...(sheet() ?? root).querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent)?.trim().startsWith(words)), words);
const key = async (el: EventTarget, k: string, o: KeyboardEventInit = {}) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); }); await settle(); };
const write = async (el: HTMLTextAreaElement | HTMLInputElement, words: string) => { await act(async () => { el.value = words; el.dispatchEvent(new Event("input", { bubbles: true })); }); };
const open = async (id: string) => { await act(async () => { card(id).focus(); card(id).click(); }); await vi.waitFor(() => expect(title()).toBeDefined(), { timeout: 5000 }); await settle(); };
const three = () => [task("a"), task("b", { order: 1 }), task("c", { order: 2 }), task("d", { column: "doing" })];
beforeEach(() => h.kv.clear());
afterEach(async () => { await act(() => render(null, root)); document.getElementById("mini-overlay-root")?.remove(); setOverlayHold(null); setOverlayReady(null); });

it("goes to the task after or before the open one in its column, and closes onto the one it came to", async () => {
  await mount(three());
  await open("a");
  expect([button("Previous task").disabled, button("Next task").disabled]).toEqual([true, false]);
  await act(async () => { button("Next task").click(); }); await settle();
  expect(title()).toBe("Task b");
  expect(document.activeElement).toBe(button("Next task"));
  await key(document.activeElement as HTMLElement, "PageDown", { altKey: true });
  expect(title()).toBe("Task c");
  // The end of the column: the keyboard is on the way back.
  expect([button("Next task").disabled, document.activeElement === button("Previous task")]).toEqual([true, true]);
  await act(async () => { button("Close").click(); }); await settle();
  await vi.waitFor(() => expect(document.activeElement).toBe(card("c")));
});

it("asks about unsaved words before it goes on", async () => {
  await mount(three());
  await open("a");
  await write(must(sheet()?.querySelector<HTMLTextAreaElement>("#ts-notes")), "Half a thought");
  await act(async () => { button("Next task").click(); }); await settle();
  expect(sheet()?.textContent).toContain("Discard your changes?");
  expect(title()).toBe("Task a");
  await act(async () => { button("Discard").click(); }); await settle();
  expect(title()).toBe("Task b");
});

it("offers the next days for a task without a date and for one that is late, not for one that has its day", async () => {
  expect(dueChoices("2026-12-26").map((d) => [d.label, d.due])).toEqual([["Today", "2026-12-26"], ["Tomorrow", "2026-12-27"], ["Next week", "2026-12-28"]]);
  expect(dueChoices("2026-12-27").map((d) => d.label)).toEqual(["Today", "Tomorrow"]);
  await mount([task("late", { due: "2020-01-02" }), task("later", { order: 1, due: "2199-01-02" })]);
  await open("late");
  await act(async () => { button("Due tomorrow").click(); }); await settle();
  await act(async () => { button("Save").click(); }); await settle();
  expect(kept().tasks.find((t) => t.id === "late")?.due?.slice(0, 2)).toBe("20");
  expect(kept().tasks.find((t) => t.id === "late")?.due).not.toBe("2020-01-02");
  await open("later");
  expect([...must(sheet()).querySelectorAll('[aria-label^="Due t"]')]).toHaveLength(0);
});

it("saves with Enter in the title and in the labels", async () => {
  await mount(three());
  await open("a");
  const box = must(sheet()?.querySelector<HTMLTextAreaElement>('[aria-label="Task title"]'));
  await write(box, "Call the printer");
  await key(box, "Enter");
  expect(sheet()).toBeNull();
  expect(kept().tasks.find((t) => t.id === "a")?.title).toBe("Call the printer");
  await open("b");
  const labels = must(sheet()?.querySelector<HTMLInputElement>("#ts-labels"));
  await write(labels, "Docs");
  await key(labels, "Enter");
  expect(kept().tasks.find((t) => t.id === "b")?.labels).toEqual(["Docs"]);
});

it("deletes a comment of your own on your own board, puts it back, and leaves a bot's report", async () => {
  const c = (id: string, o: Partial<Comment> = {}): Comment => ({ id, taskId: "a", author: { id: "me", name: "You" }, via: null, body: `Said ${id}`, createdAt: Number(id.slice(1)), ...o });
  await mount([task("a", { commentCount: 3 })], [c("c1"), c("c2"), c("c3", { from: "bot:me/scout", fromName: "Scout" })]);
  await open("a");
  const said = () => [...must(sheet()).querySelectorAll(".cm-body")].map((n) => n.textContent);
  expect(sheet()?.querySelectorAll('[aria-label^="Delete your comment"]')).toHaveLength(2);
  await act(async () => { button("Delete your comment “Said c1”").click(); }); await settle();
  expect(said()).toEqual(["Said c2", "Said c3"]);
  expect([kept().comments.map((x) => x.id), kept().tasks[0]?.commentCount]).toEqual([["c2", "c3"], 2]);
  await act(async () => { button("Undo").click(); }); await settle();
  expect(said()).toEqual(["Said c1", "Said c2", "Said c3"]);
  expect(kept().tasks[0]?.commentCount).toBe(3);
});

it("renames a card where it stands with F2: Enter keeps it, Escape does not, and Z takes it back", async () => {
  expect(keyIntent({ key: "F2" }, null, { canWrite: false, canUndo: false })).toBeNull();
  await mount(three());
  const box = () => root.querySelector<HTMLTextAreaElement>(".t-rename");
  card("b").focus();
  await key(card("b"), "F2");
  expect([box()?.value, document.activeElement === box()]).toEqual(["Task b", true]);
  await write(must(box()), "Something else");
  await key(must(box()), "Escape");
  expect([box(), kept().tasks[1]?.title]).toEqual([null, "Task b"]);
  await vi.waitFor(() => expect(document.activeElement).toBe(card("b")));
  await key(card("b"), "F2");
  await write(must(box()), "  Book the\nroom ");
  await key(must(box()), "Enter");
  expect(kept().tasks[1]?.title).toBe("Book the room");
  expect(card("b").textContent).toContain("Book the room");
  await key(card("b"), "z");
  expect(kept().tasks[1]?.title).toBe("Task b");
});

it("renames from the card's menu too", async () => {
  await mount(three());
  card("a").focus();
  await key(card("a"), "m");
  const rows = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
  await act(async () => { (rows().find((r) => r.textContent?.startsWith("Rename")) ?? must(rows().find((r) => r.textContent?.startsWith("More")))).click(); }); await settle();
  const row = rows().find((r) => r.textContent?.startsWith("Rename"));
  if (row) { await act(async () => { row.click(); }); await settle(); }
  expect(document.activeElement).toBe(root.querySelector(".t-rename"));
});
