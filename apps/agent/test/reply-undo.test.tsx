// @vitest-environment happy-dom
// Undo under a reply that changed more than files and notes (ui/ReplyUndo.tsx, core/reply-undo.ts): an event, a to-do and a
// button on the Dashboard go back through their own apps, in one window with the files, and what stays is said before and after.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Conversation, Run, Step } from "../src/core/types";
import { Chat } from "../src/ui/Chat";
import { Controller } from "../src/ui/controller";

const ACTIONS = [
  { id: "editor.read.v1", appId: "dev.mini.editor" }, { id: "editor.write.v1", appId: "dev.mini.editor" },
  { id: "schedule.event.create.v1", appId: "dev.mini.schedule" }, { id: "schedule.event.undo.v1", appId: "dev.mini.schedule", title: "Take an event back" },
  { id: "notes.todo.add.v1", appId: "dev.mini.notes" }, { id: "notes.todo.remove.v1", appId: "dev.mini.notes", title: "Take a to-do out" },
];

function stub(refuse: Record<string, string> = {}) {
  const files = new Map([["q3.csv", "q2"]]);
  const data = new Map<string, unknown>();
  const calls: [string, unknown, { task?: string } | undefined][] = [];
  const invoke = async (action: string, input: { path: string; content?: string }, o?: { task?: string }) => {
    if (action !== "editor.read.v1") calls.push([action, input, o]);
    if (action === "editor.read.v1") return files.has(input.path) ? { status: "ok", output: { content: files.get(input.path) } } : { status: "denied", error: { code: "not_found", message: "gone" } };
    if (refuse[action]) return { status: "denied", error: { code: "conflict", message: refuse[action] } };
    if (action === "editor.write.v1") files.set(input.path, input.content ?? "");
    return { status: "ok", output: {} };
  };
  const mini = {
    context: { workspace: "test" }, settings: {}, on: () => () => undefined,
    kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
    model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
    cap: async (cap: string, op: string, arg: { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown }; action: string; input: { path: string } }) => {
      if (cap === "storage.kv" && op === "compareExchange") {
        const expected = arg.expected.present ? arg.expected.value : undefined;
        if (JSON.stringify(data.get(arg.key)) !== JSON.stringify(expected)) return { swapped: false };
        if (arg.replacement.present) data.set(arg.key, structuredClone(arg.replacement.value)); else data.delete(arg.key);
        return { swapped: true };
      }
      if (cap === "actions.invoke" && op === "invoke") return invoke(arg.action, arg.input);
      return { actions: ACTIONS };
    },
    capStream: async function* () { yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
    actions: { list: async () => ACTIONS }, activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast() {}, openView() {} }, invoke,
  };
  return { mini, files, calls };
}
const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;

const step = (id: string, action: string, title: string, o: Partial<Step> = {}): Step => ({ id, kind: "tool", action, title, status: "ok", risk: "write_local", startedAt: 1000, endedAt: 1500, ...o });
const event = step("e", "schedule.event.create.v1", "Add an event", { output: { id: "e1", undo: { action: "schedule.event.undo.v1", input: { id: "e1" }, title: "Remove “Launch review”" } } });
const todo = step("t", "notes.todo.add.v1", "Add a to-do · Call the venue", { output: { undo: { action: "notes.todo.remove.v1", input: { id: "n1", line: 2 }, title: "Take the to-do out" } } });
const write = step("w", "editor.write.v1", "Write a file", { input: { path: "q3.csv" } });
const mail = step("m", "mail.send.v1", "Send mail to Dana", { risk: "send_publish" });

let root: HTMLElement;
const open: Controller[] = [];
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => { await act(() => render(null, root)); root.remove(); for (const c of open.splice(0)) c.dispose(); });

async function setup(steps: Step[], o: { refuse?: Record<string, string>; file?: boolean } = {}) {
  const s = stub(o.refuse);
  const run: Run = {
    id: "r1", conversationId: "conv_1", title: "Launch", prompt: "Launch", status: "done", startedAt: 1, endedAt: 2, mode: "ask", research: false, maxSteps: 25,
    steps, segments: [{ type: "text", text: "Ready." }], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui",
  };
  const conv: Conversation = {
    id: "conv_1", title: "Launch", createdAt: 1, updatedAt: 5, items: [{ kind: "user", id: "m1", text: "Launch", at: 1 }, { kind: "run", id: "i1", runId: "r1", at: 1 }],
    history: [{ role: "user", content: "Launch" }, { role: "assistant", content: [{ type: "text", text: "Ready." }] }], lastRunId: "r1", lastStatus: "done",
    ...(o.file ? { checkpoints: [{ id: "cp", runId: "r1", label: "Before “Launch”", itemCount: 1, historyLength: 0, createdAt: 2, files: [{ action: "editor.write.v1", app: "dev.mini.editor", path: "q3.csv", existed: true, beforeContent: "q1", afterContent: "q2", at: 10 }] }] } : {}),
  };
  const load = async () => {
    const c = new Controller(s.mini as never, init);
    open.push(c);
    await c.load();
    return c;
  };
  const c = await load();
  await c.store.saveRun(run);
  await c.store.saveConversation(conv, { raw: true });
  c.set({ convs: await c.store.listConversations() });
  const show = async (x: Controller) => { await act(async () => { await x.open("conv_1"); }); await act(() => render(<Chat c={x} />, root)); };
  await show(c);
  return { ...s, c, load, show };
}
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"].ag-back, .ag-back [role="dialog"], .ag-back');
const button = (text: string, inside: ParentNode = root) => [...inside.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);
const click = async (el: HTMLElement | null | undefined) => { expect(el).toBeTruthy(); await act(async () => { el?.click(); await Promise.resolve(); }); };
const until = (check: () => void) => vi.waitFor(async () => { await act(async () => { await new Promise((r) => setTimeout(r, 5)); }); check(); }, { timeout: 4000 });
const row = () => [...root.querySelectorAll(".ag-rewind-row")].map((r) => r.textContent).join(" | ");
const askUndo = async () => { await click(button("Undo…")); await until(() => expect(dialog()?.textContent).toContain("What goes back")); };

it("takes back an event, a to-do and a file of one reply together, the last change first, on the person's own press", async () => {
  const { files, calls, c } = await setup([write, event, todo], { file: true });
  await askUndo();
  const says = dialog()?.textContent ?? "";
  for (const x of ["Remove “Launch review”", "Take the to-do out", "“Call the venue”, in Notes", "q3.csv"]) expect(says).toContain(x);
  expect(calls).toEqual([]);
  await click(button("Undo", dialog() as HTMLElement));
  await until(() => expect(files.get("q3.csv")).toBe("q1"));
  expect(calls.map(([a]) => a)).toEqual(["notes.todo.remove.v1", "schedule.event.undo.v1", "editor.write.v1"]);
  // No task: with one, the host would take it for the agent's own work and ask.
  expect(calls.every(([, , o]) => !o?.task)).toBe(true);
  await until(() => expect(row()).toContain("Undone in Schedule and Notes"));
  expect(button("Undo…")).toBeUndefined();
  expect(c.state.conv?.fileNotes?.join(" ")).toContain("Add an event");
});

it("offers Undo when only an app was changed, and says what no Undo takes back", async () => {
  const { calls } = await setup([event, mail]);
  await askUndo();
  expect(dialog()?.textContent).toContain("This can't be undone");
  expect(dialog()?.textContent).toContain("Send mail to Dana");
  await click(button("Undo", dialog() as HTMLElement));
  await until(() => expect(row()).toContain("Undone in Schedule"));
  expect(calls.map(([a]) => a)).toEqual(["schedule.event.undo.v1"]);
});

it("is still undone after a reload, and is not offered again", async () => {
  const { load, show } = await setup([event]);
  await askUndo();
  await click(button("Undo", dialog() as HTMLElement));
  await until(() => expect(row()).toContain("Undone in Schedule"));
  await act(() => render(null, root));
  await show(await load());
  await until(() => expect(row()).toContain("Undone in Schedule"));
  expect(button("Undo…")).toBeUndefined();
});

it("leaves an unticked change, and one its app refuses, as they are, says why, and still offers them", async () => {
  const { calls } = await setup([event, todo], { refuse: { "notes.todo.remove.v1": "That note changed since, so it was left as it is." } });
  await askUndo();
  const box = [...(dialog()?.querySelectorAll<HTMLInputElement>('input[type="checkbox"]') ?? [])];
  expect(box).toHaveLength(2);
  await click(box[1]);
  await click(button("Undo", dialog() as HTMLElement));
  await until(() => expect(row()).toContain("That note changed since"));
  expect(calls.map(([a]) => a)).toEqual(["notes.todo.remove.v1"]);
  expect(button("Undo…")).toBeTruthy();
});

it("changes nothing on Cancel, and leaves a reply that only changed files with its own quick Undo", async () => {
  const { calls } = await setup([event]);
  await askUndo();
  await click(button("Cancel", dialog() as HTMLElement));
  expect(dialog()).toBeNull();
  expect(calls).toEqual([]);
  await act(() => render(null, root));
  await setup([write], { file: true });
  expect(button("Undo…")).toBeUndefined();
  expect(button("Undo")).toBeTruthy();
});
