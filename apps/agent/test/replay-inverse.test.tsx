// @vitest-environment happy-dom
// Replay (labs, app setting `labsReplay`): "Take back this step" for a step that left no kept file copy. The app that
// made the change named its own way back in its answer; picking the step offers it, the first press only checks, the
// second runs that one action of the same app once, and Undo runs the app's way back from that, again only on a press.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Conversation, ConvItem, ModelMessage, Run, Step } from "../src/core/types";
import { Chat } from "../src/ui/Chat";
import { Controller } from "../src/ui/controller";

function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

interface KvSwap { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } }
interface NoteInput { id: string; expectedUpdatedAt?: number }
interface InvokeArg { action: string; input: NoteInput }

const ACTIONS = [
  { id: "notes.get.v1", appId: "dev.mini.notes", appName: "Notes", title: "Get a note", sideEffect: "none" },
  { id: "notes.delete.v1", appId: "dev.mini.notes", appName: "Notes", title: "Move a note to Trash", sideEffect: "destructive" },
  { id: "notes.restore.v1", appId: "dev.mini.notes", appName: "Notes", title: "Take a note out of Trash", sideEffect: "local" },
  { id: "notes.share.v1", appId: "dev.mini.notes", appName: "Notes", title: "Share a note", sideEffect: "external" },
];

/** A shell whose Notes holds one note, "Standup", in Trash (the run moved it there). */
function stub(settings: Record<string, unknown>) {
  const data = new Map<string, unknown>();
  const note = { id: "n1", text: "Standup", updatedAt: 5, trashed: true };
  const calls: [string, unknown][] = [];
  const invoke = async (action: string, input: NoteInput) => {
    if (action === "notes.restore.v1") {
      calls.push([action, input]);
      if (!note.trashed) return { status: "ok", output: { note: { id: note.id }, restored: false } };
      note.trashed = false;
      return { status: "ok", output: { note: { id: note.id }, restored: true, undo: { action: "notes.delete.v1", input: { id: note.id, expectedUpdatedAt: note.updatedAt }, title: "Move “Standup” back to Trash" } } };
    }
    if (action === "notes.delete.v1") {
      calls.push([action, input]);
      if (input.expectedUpdatedAt !== undefined && input.expectedUpdatedAt !== note.updatedAt) return { status: "denied", error: { code: "invalid_input", message: "That note changed since, so it was left as it is." } };
      note.trashed = true;
      return { status: "ok", output: { deleted: true, undo: { action: "notes.restore.v1", input: { id: note.id }, title: "Take “Standup” out of Trash" } } };
    }
    if (action !== "notes.get.v1") calls.push([action, input]);
    return { status: "ok", output: {} };
  };
  const mini = {
    context: { workspace: "test" }, settings,
    on() { return () => {}; },
    kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
    model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
    cap: async (cap: string, op: string, raw: unknown) => {
      if (cap === "storage.kv" && op === "compareExchange") {
        const arg = raw as KvSwap;
        const expected = arg.expected.present ? arg.expected.value : undefined;
        if (JSON.stringify(data.get(arg.key)) !== JSON.stringify(expected)) return { swapped: false };
        if (arg.replacement.present) data.set(arg.key, structuredClone(arg.replacement.value)); else data.delete(arg.key);
        return { swapped: true };
      }
      if (cap === "actions.invoke" && op === "invoke") { const arg = raw as InvokeArg; return invoke(arg.action, arg.input); }
      return { actions: ACTIONS };
    },
    capStream: async function* () { yield { type: "text", text: "On it." }; yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
    actions: { list: async () => ACTIONS },
    activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast() {}, openView() {} },
    invoke,
  };
  return { mini, note, calls };
}

const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;

let root: HTMLElement;
const controllers: Controller[] = [];
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const c of controllers.splice(0)) c.dispose();
});

const user = (id: string, text: string): ConvItem => ({ kind: "user", id, text, at: 1 });
const runItem = (id: string, runId: string): ConvItem => ({ kind: "run", id, runId, at: 1 });
const tool = (id: string, action: string, o: Partial<Step> = {}): Step => ({ id, kind: "tool", action, title: `Step ${id}`, status: "ok", startedAt: 1000, endedAt: 1500, ...o });
const run = (id: string, steps: Step[] = []): Run => ({
  id, conversationId: "conv_1", title: `Run ${id}`, prompt: id, status: "done", startedAt: 1, endedAt: 2, mode: "ask", research: false, maxSteps: 25,
  steps, segments: [{ type: "text", text: `Reply of ${id}.` }], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui",
});
const history: ModelMessage[] = [
  { role: "user", content: "Hello" }, { role: "assistant", content: [{ type: "text", text: "Hi." }] },
  { role: "user", content: "Tidy my notes" }, { role: "assistant", content: [{ type: "text", text: "Tidied." }] },
];
const trashed = { deleted: true, undo: { action: "notes.restore.v1", input: { id: "n1" }, title: "Take “Standup” out of Trash" } };
// r1, the second turn, moved "Standup" to Trash (no file copy kept, but Notes named its way back) and pinned another note (no way back).
const runs = (o: { output?: unknown } = {}) => [
  run("r0"),
  run("r1", [
    tool("d1", "notes.delete.v1", { title: "Move Standup to Trash", risk: "destructive", input: { id: "n1" }, output: o.output ?? trashed }),
    tool("p1", "notes.update.v1", { title: "Pin Groceries", risk: "write_local", input: { id: "n2", pinned: true }, output: { note: { id: "n2" } } }),
  ]),
];
const chat = (o: Partial<Conversation> = {}): Conversation => ({
  id: "conv_1", title: "Notes", createdAt: 1, updatedAt: 5,
  items: [user("m1", "Hello"), runItem("i1", "r0"), user("m2", "Tidy my notes"), runItem("i2", "r1")],
  history, lastRunId: "r1", lastStatus: "done",
  checkpoints: [{ id: "cp_1", runId: "r1", label: "Before “Tidy my notes”", itemCount: 3, historyLength: 2, createdAt: 2, files: [] }],
  ...o,
});

async function setup(settings: Record<string, unknown> = { labsReplay: true }, opts: { runs?: Run[] } = {}) {
  const s = stub(settings);
  const c = new Controller(s.mini as never, init);
  controllers.push(c);
  await c.load();
  for (const r of opts.runs ?? runs()) await c.store.saveRun(r);
  await c.store.saveConversation(chat(), { raw: true });
  c.set({ convs: await c.store.listConversations() });
  await act(async () => { await c.open("conv_1"); });
  return { c, ...s };
}
const show = async (c: Controller) => { await act(() => render(<Chat c={c} />, root)); };
const settle = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const settleUntil = async (ready: () => boolean, tries = 100) => { for (let i = 0; i < tries && !ready(); i++) await settle(); };
const click = async (el: Element | null | undefined) => { expect(el).toBeTruthy(); await act(async () => { (el as HTMLElement).click(); await Promise.resolve(); }); };
const btn = (text: string) => [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);

const world = () => root.querySelector<HTMLElement>(".ag-replay-world");
const heading = () => world()?.querySelector("#ag-replay-world-h")?.textContent ?? "";
const steps = () => [...(world()?.querySelectorAll<HTMLButtonElement>(".ag-replay-world-step") ?? [])];
const marks = () => [...(world()?.querySelectorAll(".ag-replay-world-mark") ?? [])].map((m) => m.textContent?.trim());
const panel = () => world()?.querySelector<HTMLElement>(".ag-replay-inverse");
const inPanel = (text: string) => [...(panel()?.querySelectorAll("button") ?? [])].find((b) => b.textContent?.trim().startsWith(text));
/** Opens Replay, at the last turn, where r1's steps are. */
const open = async () => {
  await click(btn("Replay"));
  await settleUntil(() => steps().some((s) => s.textContent?.includes("Move Standup to Trash")));
};
const pickStep = async (title: string) => {
  await click(steps().find((s) => s.textContent?.includes(title)));
  await settleUntil(() => heading().includes(title));
};

describe("Replay: take back a step through its app", () => {
  it("marks the step, checks first, runs the app's own way back on the second press, and Undo runs its answer's", async () => {
    const { c, note, calls } = await setup();
    await show(c);
    await open();
    // Notes named a way back for the move to Trash; the pin has none, so it stays "No copy kept".
    expect(marks()).toEqual(["Its app can take it back", "No copy kept"]);
    expect(world()?.textContent).toContain("Move Standup to Trash: no copy kept. Notes can take it back from its step.");

    await pickStep("Move Standup to Trash");
    expect(world()?.querySelector(".ag-replay-takeback:not(.ag-replay-inverse)")).toBeFalsy();
    const start = inPanel("Take back this step");
    expect(start).toBeTruthy();
    expect(panel()?.textContent).toContain("No copy was kept, but Notes named its own way back.");
    await click(start);
    await settleUntil(() => !!inPanel("Take it back"));
    expect(panel()?.tagName).toBe("FIELDSET");
    expect(panel()?.textContent).toContain("Notes takes it back with its own action, Take a note out of Trash: Take “Standup” out of Trash.");
    expect(document.activeElement).toBe(inPanel("Take it back"));
    // The check only read.
    expect(calls).toEqual([]);
    expect(note.trashed).toBe(true);

    await click(inPanel("Take it back"));
    await settleUntil(() => !!panel()?.textContent?.includes("Taken back by Notes."));
    expect(calls).toEqual([["notes.restore.v1", { id: "n1" }]]);
    expect(note.trashed).toBe(false);
    // The chat is untouched.
    expect(must(c.state.conv, "conv").items.map((i) => i.id)).toEqual(["m1", "i1", "m2", "i2"]);
    // The agent is told with the next message, by the step's title, turn and app only (core/replay-tell.ts).
    expect(c.state.conv?.fileNotes).toEqual(["The person took back these steps of yours through their apps: “Move Standup to Trash” in turn 2 (Notes)."]);
    expect(document.activeElement).toBe(inPanel("Undo"));

    await click(inPanel("Undo"));
    await settleUntil(() => !!panel()?.textContent?.includes("Undone"));
    expect(panel()?.textContent).toContain("Undone through Notes: Move “Standup” back to Trash.");
    expect(calls.at(-1)).toEqual(["notes.delete.v1", { id: "n1", expectedUpdatedAt: 5 }]);
    expect(note.trashed).toBe(true);
    // Undone exactly: nothing is left to tell the agent.
    expect(c.state.conv?.fileNotes).toBeUndefined();
    await click(inPanel("Done"));
    await settleUntil(() => !!inPanel("Take back this step"));
  });

  it("Cancel runs nothing, and the app's refusal is shown and nothing else is tried", async () => {
    const { c, calls, note } = await setup();
    await show(c);
    await open();
    await pickStep("Move Standup to Trash");
    await click(inPanel("Take back this step"));
    await settleUntil(() => !!inPanel("Cancel"));
    await click(inPanel("Cancel"));
    await settleUntil(() => !!inPanel("Take back this step"));
    expect(calls).toEqual([]);

    // Taken back once, then Undo finds the note edited since: Notes refuses and the note stays out of Trash.
    await click(inPanel("Take back this step"));
    await settleUntil(() => !!inPanel("Take it back"));
    await click(inPanel("Take it back"));
    await settleUntil(() => !!inPanel("Undo"));
    note.updatedAt = 9;
    await click(inPanel("Undo"));
    await settleUntil(() => !!panel()?.querySelector('[role="alert"]'));
    expect(panel()?.textContent).toContain("That note changed since, so it was left as it is.");
    expect(note.trashed).toBe(false);
  });

  it("retires an old app take-back on Cancel and starts fresh take-back and Undo only once", async () => {
    const { c, calls, note } = await setup();
    const takeBack = vi.spyOn(c, "replayInverseRun");
    const undo = vi.spyOn(c, "replayInverseUndo");
    await show(c);
    await open();
    await pickStep("Move Standup to Trash");
    await click(inPanel("Take back this step"));
    await settleUntil(() => !!inPanel("Take it back"));
    const old = must(inPanel("Take it back"), "old review");
    const cancel = must(inPanel("Cancel"), "Cancel");
    await act(() => { cancel.click(); old.click(); });
    expect(takeBack).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
    expect(note.trashed).toBe(true);
    await click(inPanel("Take back this step"));
    await settleUntil(() => !!inPanel("Take it back"));
    const fresh = must(inPanel("Take it back"), "fresh review");
    await act(() => { fresh.click(); fresh.click(); });
    expect(takeBack).toHaveBeenCalledTimes(1);
    await settleUntil(() => !!inPanel("Undo"));
    expect(note.trashed).toBe(false);
    const putBack = must(inPanel("Undo"), "Undo");
    await act(() => { putBack.click(); putBack.click(); });
    expect(undo).toHaveBeenCalledTimes(1);
    await settleUntil(() => !!panel()?.textContent?.includes("Undone"));
    expect(note.trashed).toBe(true);
    expect(calls).toEqual([["notes.restore.v1", { id: "n1" }], ["notes.delete.v1", { id: "n1", expectedUpdatedAt: 5 }]]);
  });

  it("offers nothing for a way back that belongs to another app, and refuses one that sends data out", async () => {
    const other = await setup(undefined, { runs: runs({ output: { deleted: true, undo: { action: "mail.send.v1", input: { to: "a@b.c" } } } }) });
    await show(other.c);
    await open();
    expect(marks()).toEqual(["No copy kept", "No copy kept"]);
    await pickStep("Move Standup to Trash");
    expect(panel()).toBeFalsy();
    const conv = must(other.c.state.conv, "conv");
    expect(await other.c.replayInverseCheck(conv, "r1:d1")).toEqual({ ok: false, reason: "Notes gave no way to take this step back." });

    const out = await setup(undefined, { runs: runs({ output: { deleted: true, undo: { action: "notes.share.v1", input: { id: "n1" } } } }) });
    expect(await out.c.replayInverseRun(must(out.c.state.conv, "conv"), "r1:d1")).toEqual({ ok: false, reason: "That way back would send data out of Mini, so it is not offered." });
    expect(out.calls).toEqual([]);
  });

  it("is refused by the controller when Replay is off or a run is going", async () => {
    const off = await setup({});
    const conv = must(off.c.state.conv, "conv");
    expect(await off.c.replayInverseCheck(conv, "r1:d1")).toEqual({ ok: false, reason: "Replay is off." });
    expect(await off.c.replayInverseRun(conv, "r1:d1")).toEqual({ ok: false, reason: "Replay is off." });
    const on = await setup();
    on.c.state.sessions[must(on.c.state.conv, "conv").id] = { running: true } as never;
    expect(await on.c.replayInverseRun(must(on.c.state.conv, "conv"), "r1:d1")).toEqual({ ok: false, reason: "Wait for the run to finish first." });
    expect(on.calls).toEqual([]);
    expect(on.note.trashed).toBe(true);
  });
});
