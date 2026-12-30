// @vitest-environment happy-dom
// A teammate changes the same part of a task while its sheet is open: what the sheet says, and every way on.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { personalApi } from "../src/personal";
import type { TaskPatch } from "../src/portal";
import { TaskSheet } from "../src/TaskSheet";
import type { BoardData, Task } from "../src/core";

const toasts = vi.hoisted(() => [] as string[]);
vi.mock("@mini/sdk", async original => ({ ...(await original<object>()), mini: {
  context: { workspace: "local:fixture" }, portal: { request: vi.fn() }, ui: { toast: (t: string) => { toasts.push(t); } }, on: () => () => {}, onActive: () => () => {},
  call: async () => ({}),
} }));

const root = document.createElement("div");
const buttons = () => [...document.querySelectorAll<HTMLButtonElement>("button")];
const button = (label: string) => buttons().find((b) => b.textContent?.trim() === label);
const press = async (label: string) => { const b = button(label); expect(b, label).toBeTruthy(); await act(async () => b?.click()); };
const put = (selector: string, value: string) => act(() => { const el = document.querySelector<HTMLInputElement>(selector) as HTMLInputElement; el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true })); });
const note = () => document.querySelector(".ts-clash")?.textContent ?? "";
const KEYS = ["title", "notes", "column", "due"] as const;

let data: BoardData, stored: Task, sent: (TaskPatch & { base?: Partial<Task> })[];
const saved = vi.fn(), close = vi.fn();

/** The Portal's own rule (task_discussion.rs merge_patch), without joining notes: a part changed since `base` is refused, whole. */
async function open() {
  const store = new Map<string, unknown>();
  const local = personalApi({ get: async <T,>(k: string) => structuredClone(store.get(k)) as T | undefined, set: async (k, v) => { store.set(k, structuredClone(v)); } }, { workspace: "local:fixture" });
  const board = await local.board();
  data = { ...board, board: { ...board.board, personal: false } };
  stored = { ...(data.tasks[0] as Task), title: "Order flour", notes: "Two bags", due: "2026-12-20" };
  const revision = () => stored.updatedAt.toString(16).padStart(64, "0");
  const api = { ...local,
    readTaskReview: async () => ({ task: structuredClone(stored), reviewedRevision: revision() }),
    updateTask: async (_id: string, patch: TaskPatch & { base?: Partial<Task> }) => {
      sent.push(structuredClone(patch));
      for (const k of KEYS) if (patch.base && patch[k] !== undefined && patch.base[k] !== stored[k] && patch[k] !== stored[k]) {
        throw Object.assign(new Error(`A teammate changed ${k}. Review the latest task before saving.`), { code: "conflict", status: 409, detail: { reason: "field_conflict", field: k, current: stored[k] } });
      }
      stored = { ...stored, ...Object.fromEntries(KEYS.flatMap((k) => (patch[k] === undefined ? [] : [[k, patch[k]]]))), updatedAt: stored.updatedAt + 1 };
      return structuredClone(stored);
    } };
  const show = (task: Task) => render(<TaskSheet task={task} data={data} api={api as never} today="2026-12-12" meId="me" agents={[]} onClose={close} onSaved={(t) => { saved(t); show(t); }} onCommented={() => {}} onDeleted={() => {}} />, root);
  document.body.append(root);
  await act(async () => { show(structuredClone(stored)); });
}
const teammate = (change: Partial<Task>) => { stored = { ...stored, ...change, updatedAt: stored.updatedAt + 1 }; };

beforeEach(async () => { sent = []; toasts.length = 0; vi.clearAllMocks(); await open(); });
afterEach(() => { act(() => render(null, root)); root.remove(); });

it("offers to compare when a teammate changed the notes, and saves the ones that are chosen", async () => {
  await put("#ts-notes", "Three bags");
  teammate({ notes: "One bag" });
  await press("Save");
  expect(note()).toContain("A teammate changed the notes too");
  expect(note()).toContain("Your words are still here.");
  expect(document.body.textContent).not.toContain("Review the latest task before saving");
  await press("Compare both");
  await act(async () => { [...document.querySelectorAll<HTMLLabelElement>("label")].find((l) => l.textContent?.includes("Use my notes"))?.querySelector("input")?.click(); });
  await press("Apply reviewed edits");
  expect(stored.notes).toBe("Three bags");
  expect(close).toHaveBeenCalledOnce();
});

it("keeps the other changes when the words are settled first", async () => {
  await put("#ts-notes", "Three bags"); await put('[aria-label="Task title"]', "Order rye flour");
  const status = document.querySelector<HTMLSelectElement>("#ts-col");
  expect(status).toBeTruthy();
  const to = data.board.columns.find((c) => c.id !== stored.column)?.id as string;
  await act(() => { if (status) { status.value = to; status.dispatchEvent(new Event("change", { bubbles: true })); status.dispatchEvent(new Event("input", { bubbles: true })); } });
  teammate({ notes: "One bag" });
  await press("Save");
  await press("Compare both");
  await act(async () => { [...document.querySelectorAll<HTMLLabelElement>("label")].find((l) => l.textContent?.includes("Keep latest notes"))?.querySelector("input")?.click(); });
  await press("Apply reviewed edits");
  expect(stored).toMatchObject({ title: "Order rye flour", notes: "One bag" });
  expect(close).not.toHaveBeenCalled();
  expect(note()).toBe("");
  expect(toasts.at(-1)).toContain("Your other changes are still to save");
  await press("Save");
  expect(stored).toMatchObject({ title: "Order rye flour", notes: "One bag", column: to });
  expect(close).toHaveBeenCalledOnce();
});

it("says which column a teammate chose, and saves over it only when asked", async () => {
  const [one, two] = data.board.columns.filter((c) => c.id !== stored.column);
  const status = document.querySelector<HTMLSelectElement>("#ts-col") as HTMLSelectElement;
  await act(() => { status.value = one?.id as string; status.dispatchEvent(new Event("change", { bubbles: true })); });
  teammate({ column: two?.id as string });
  await press("Save");
  expect(note()).toContain("A teammate changed the status too");
  expect(note()).toContain(`On the board now: ${two?.name}. Nothing is saved yet.`);
  expect(stored.column).toBe(two?.id);
  await press("Save yours");
  expect(stored.column).toBe(one?.id);
  expect(sent.at(-1)?.base?.column).toBe(two?.id);
  expect(close).toHaveBeenCalledOnce();
});

it("takes a teammate's choice, with nothing left to save", async () => {
  const [one, two] = data.board.columns.filter((c) => c.id !== stored.column);
  const status = document.querySelector<HTMLSelectElement>("#ts-col") as HTMLSelectElement;
  await act(() => { status.value = one?.id as string; status.dispatchEvent(new Event("change", { bubbles: true })); });
  teammate({ column: two?.id as string });
  await press("Save"); await press("Use theirs");
  expect(status.value).toBe(two?.id);
  expect(note()).toBe("");
  expect(button("Save")?.disabled).toBe(true);
  expect(stored.column).toBe(two?.id);
});

/** The person's own board, with a sheet open on its first task. */
async function openOwn() {
  act(() => render(null, root));
  const store = new Map<string, unknown>();
  const kv = { get: async <T,>(k: string) => structuredClone(store.get(k)) as T | undefined, set: async (k: string, v: unknown) => { store.set(k, structuredClone(v)); } };
  const mine = personalApi(kv, { workspace: "local:own" }), other = personalApi(kv, { workspace: "local:own" }, Date.now, "agent");
  const id = (await mine.board()).tasks[0]?.id as string;
  await mine.updateTask(id, { title: "Order flour", notes: "Two bags\n\nFrom the mill" });
  const now = async () => (await mine.board()).tasks.find((t) => t.id === id) as Task;
  const board = await mine.board(), show = (task: Task) => render(<TaskSheet task={task} data={board} api={mine} today="2026-12-12" meId="me" agents={[]} onClose={close} onSaved={(t) => { saved(t); show(t); }} onCommented={() => {}} onDeleted={() => {}} />, root);
  const first = await now();
  await act(async () => { show(first); });
  return { id, other, now, see: async () => { const t = await now(); await act(async () => { show(t); }); } };
}

const save = async (label = "Save") => { await press(label); await vi.waitFor(async () => { await act(async () => {}); expect(close.mock.calls.length > 0 || note().includes("Nothing is saved yet.")).toBe(true); }); };

it("keeps what the Agent wrote in the notes of a person's own task beside what they type", async () => {
  const { id, other, now } = await openOwn();
  await put("#ts-notes", "Three bags\n\nFrom the mill");
  await other.updateTask(id, { notes: "Two bags\n\nFrom the mill, which is open until 5" });
  await save();
  expect((await now()).notes).toBe("Three bags\n\nFrom the mill, which is open until 5");
  expect(close).toHaveBeenCalledOnce();
});

it("asks before it saves over the same words on a person's own board", async () => {
  const { id, other, now } = await openOwn();
  await put("#ts-notes", "Three bags\n\nFrom the mill"); await put('[aria-label="Task title"]', "Order rye flour");
  await other.updateTask(id, { notes: "One bag\n\nFrom the mill" });
  await save();
  expect(note()).toContain("The notes changed somewhere else too");
  expect(note()).toContain("One bag");
  expect(note()).not.toContain("teammate");
  expect(await now()).toMatchObject({ title: "Order flour", notes: "One bag\n\nFrom the mill" });
  await press("Use what is there"); await save();
  expect(await now()).toMatchObject({ title: "Order rye flour", notes: "One bag\n\nFrom the mill" });
});

it("shows a new name of a person's own task while its sheet is open, and saves theirs over it when asked", async () => {
  const { id, other, now, see } = await openOwn(), title = () => document.querySelector<HTMLInputElement>('[aria-label="Task title"]')?.value;
  await other.updateTask(id, { title: "Order spelt" });
  await see();
  expect(title()).toBe("Order spelt");
  await put('[aria-label="Task title"]', "Order rye");
  await other.updateTask(id, { title: "Order oats" });
  await save();
  expect(note()).toContain("The title changed somewhere else too");
  await save("Save yours");
  expect((await now()).title).toBe("Order rye");
});
