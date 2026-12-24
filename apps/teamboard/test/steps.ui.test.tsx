// @vitest-environment happy-dom
// The steps of a task in its sheet: ticking and adding them changes the notes, and Save keeps them.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import type { BoardData, Task } from "../src/core";
import type { BoardApi, TaskPatch } from "../src/portal";
import { TaskSheet } from "../src/TaskSheet";

vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: { on: () => () => {}, kv: { get: async () => undefined, set: async () => {} }, call: async () => ({}), context: { workspace: "local:w1" }, ui: { openView() {}, toast() {} } } }));

const root = document.createElement("div");
document.body.append(root);
afterEach(() => { act(() => render(null, root)); });
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("not on the page"); return v; };
const saved: TaskPatch[] = [];
const show = async (notes: string, write = true) => {
  saved.length = 0;
  const t = { id: "t1", boardId: "b1", workspaceId: "w1", projectId: null, title: "Open day", notes, column: "todo", order: 0, assignee: null, assigneeLabel: null, due: null, labels: [], fields: {}, createdBy: { id: "me", name: "You" }, via: null, createdAt: 1, updatedAt: 1, commentCount: 0 } as Task;
  const data = { board: { id: "b1", workspace: null, project: null, fields: [], cardFields: [], columns: [{ id: "todo", name: "To do" }], personal: true }, can: { write, delete: write, columns: false }, tasks: [t], people: [] } as unknown as BoardData;
  const api = { comments: async () => [], updateTask: async (_id: string, p: TaskPatch) => { saved.push(p); return { ...t, ...p }; } } as unknown as BoardApi;
  await act(async () => { render(<TaskSheet task={t} data={data} meId="me" api={api} today="2026-12-03" agents={[]} onClose={() => {}} onSaved={() => {}} onCommented={() => {}} onDeleted={() => {}} />, root); });
  await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
};
const box = () => must(root.querySelector<HTMLInputElement>('[aria-label="Add a step"]'));
const notes = () => must(root.querySelector<HTMLTextAreaElement>("#ts-notes")).value;
const button = (words: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === words);
const write = async (text: string) => act(async () => { box().value = text; box().dispatchEvent(new Event("input", { bubbles: true })); });
const key = async (k: string) => act(async () => { box().dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });

it("ticks a step, says how many are done, and saves it with the notes", async () => {
  await show("Before\n- [ ] Book the hall\n- [x] Ask Priya");
  const section = must(root.querySelector('section[aria-label="Steps"]'));
  expect(section.querySelector("h3")?.textContent).toBe("Steps · 1 of 2 done");
  await act(async () => { must(section.querySelector<HTMLInputElement>("input[type=checkbox]")).click(); });
  expect(section.querySelector("h3")?.textContent).toBe("Steps · 2 of 2 done");
  await act(async () => { must(button("Save")).click(); await new Promise((r) => setTimeout(r, 5)); });
  expect(saved).toEqual([expect.objectContaining({ notes: "Before\n- [x] Book the hall\n- [x] Ask Priya" })]);
});

it("starts from one quiet button, adds with Enter, takes a pasted list, and keeps the box for the next", async () => {
  await show("");
  expect(root.querySelector('section[aria-label="Steps"]')).toBeNull();
  await act(async () => { must(button("Add steps")).click(); });
  expect(document.activeElement).toBe(box());
  await key("Enter");
  expect(notes()).toBe("");
  await write("Book the hall"); await key("Enter");
  expect([notes(), box().value]).toEqual(["- [ ] Book the hall", ""]);
  const paste = Object.assign(new Event("paste", { bubbles: true, cancelable: true }), { clipboardData: { getData: () => "1. Flyers\n2. Tea" } });
  await act(async () => { box().dispatchEvent(paste); });
  expect(notes()).toBe("- [ ] Book the hall\n- [ ] Flyers\n- [ ] Tea");
});

it("asks before Escape lets go of a step that was only typed", async () => {
  await show("- [ ] One");
  await write("Two"); await key("Escape");
  expect(must(root.querySelector('[role="alert"]')).textContent).toBe("Discard your changes?");
  expect(box().value).toBe("Two");
});

it("does not lose a step still in the box when the person goes on to Save", async () => {
  await show("- [ ] One");
  await act(async () => { box().focus(); });
  await write("Two");
  await act(async () => { box().blur(); });
  expect(notes()).toBe("- [ ] One\n- [ ] Two");
});

it("says so when the notes are full, and keeps the words", async () => {
  await show(`- [ ] One\n${"x".repeat(9_985)}`);
  await write("Two"); await key("Enter");
  expect(root.querySelector("#ts-step-problem")?.textContent).toMatch(/full/);
  expect(box().value).toBe("Two");
});

it("shows the steps to someone who can only read, and offers nothing to press without any", async () => {
  await show("- [ ] One", false);
  expect(must(root.querySelector<HTMLInputElement>(".steps input[type=checkbox]")).disabled).toBe(true);
  expect(root.querySelector('[aria-label="Add a step"]')).toBeNull();
  act(() => render(null, root));
  await show("Words", false);
  expect(button("Add steps")).toBeUndefined();
});
