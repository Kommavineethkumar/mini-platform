// @vitest-environment happy-dom
// Replay (labs, app setting `labsReplay`): a note's take-back drawn over the note in Notes. Between the take-back's two
// presses, Show over the note opens Notes beside the chat with view params naming only ids, a time, the step and its
// turn (core/replay-note-look.ts); Notes draws. Nothing is taken back, written or sent by it.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { noteLookOf, NOTES_APP_ID } from "../src/core/replay-note-look";
import type { StepInverse } from "../src/core/replay-inverse";
import type { WorldStep } from "../src/core/replay-world";
import type { Conversation, ConvItem, ModelMessage, Run, Step } from "../src/core/types";
import { Chat } from "../src/ui/Chat";
import { Controller } from "../src/ui/controller";

interface KvSwap { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } }
interface InvokeArg { action: string; input: unknown }

const ACTIONS = [
  { id: "notes.update.v1", appId: "dev.mini.notes", appName: "Notes", title: "Update a note", sideEffect: "local" },
  { id: "notes.delete.v1", appId: "dev.mini.notes", appName: "Notes", title: "Move a note to Trash", sideEffect: "destructive" },
  { id: "notes.restore.v1", appId: "dev.mini.notes", appName: "Notes", title: "Take a note out of Trash", sideEffect: "local" },
  { id: "notes.revisions.restore.v1", appId: "dev.mini.notes", appName: "Notes", title: "Restore an earlier version", sideEffect: "local" },
];
const SECRET_TEXT = "Standup: the private line";

function stub(settings: Record<string, unknown>) {
  const data = new Map<string, unknown>();
  const calls: [string, unknown][] = [];
  const opened: unknown[] = [];
  const invoke = async (action: string, input: unknown) => { calls.push([action, input]); return { status: "ok", output: {} }; };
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
    ui: { setTitle() {}, island() {}, toast() {}, openView(o: unknown) { opened.push(o); } },
    invoke,
  };
  return { mini, calls, opened };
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
// r1, the second turn, edited "Standup" (Notes kept the version before and named its restore) and moved another note to Trash.
const edited = { note: { id: "n_1", text: SECRET_TEXT }, undo: { action: "notes.revisions.restore.v1", input: { id: "n_1", revisionId: "r_a", expectedUpdatedAt: 5 }, title: "Put back “Standup” as it was" } };
const trashed = { deleted: true, undo: { action: "notes.restore.v1", input: { id: "n_2" }, title: "Take “Old” out of Trash" } };
const runs = () => [
  run("r0"),
  run("r1", [
    tool("e1", "notes.update.v1", { title: "Edit Standup", risk: "write_local", input: { id: "n_1", text: SECRET_TEXT }, output: edited }),
    tool("d1", "notes.delete.v1", { title: "Move Old to Trash", risk: "destructive", input: { id: "n_2" }, output: trashed }),
  ]),
];
const chat = (): Conversation => ({
  id: "conv_1", title: "Notes", createdAt: 1, updatedAt: 5,
  items: [user("m1", "Hello"), runItem("i1", "r0"), user("m2", "Tidy my notes"), runItem("i2", "r1")],
  history, lastRunId: "r1", lastStatus: "done",
  checkpoints: [{ id: "cp_1", runId: "r1", label: "Before “Tidy my notes”", itemCount: 3, historyLength: 2, createdAt: 2, files: [] }],
});

async function setup(settings: Record<string, unknown> = { labsReplay: true }) {
  const s = stub(settings);
  const c = new Controller(s.mini as never, init);
  controllers.push(c);
  await c.load();
  for (const r of runs()) await c.store.saveRun(r);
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
const panel = () => world()?.querySelector<HTMLElement>(".ag-replay-inverse");
const inPanel = (text: string) => [...(panel()?.querySelectorAll("button") ?? [])].find((b) => b.textContent?.trim().startsWith(text));
const openReplay = async () => {
  await click(btn("Replay"));
  await settleUntil(() => steps().some((s) => s.textContent?.includes("Edit Standup")));
};
const pickStep = async (title: string) => {
  await click(steps().find((s) => s.textContent?.includes(title)));
  await settleUntil(() => heading().includes(title));
};
const checkTakeBack = async () => {
  await click(inPanel("Take back this step"));
  await settleUntil(() => !!inPanel("Take it back"));
};

describe("Replay: a note's take-back drawn over the note in Notes", () => {
  it("opens Notes beside the chat with ids only, between the two presses, and changes nothing", async () => {
    const { c, calls, opened } = await setup();
    await show(c);
    await openReplay();
    await pickStep("Edit Standup");
    // Before the check there is nothing to draw yet.
    expect(inPanel("Show over the note")).toBeUndefined();
    await checkTakeBack();
    const look = inPanel("Show over the note");
    expect(look).toBeTruthy();
    await click(look);
    expect(opened).toEqual([{ app: NOTES_APP_ID, view: "main", slot: "pane", params: { noteId: "n_1", rewindLook: { kind: "text", revisionId: "r_a", expectedUpdatedAt: 5, step: "Edit Standup", turn: 2 } } }]);
    // Ids and a time go to Notes, never the note's text.
    expect(JSON.stringify(opened)).not.toContain("private line");
    expect(panel()?.querySelector("[role='status']")?.textContent).toBe("Asked Notes to draw it over the note beside the chat. It only shows; nothing changes there.");
    // Nothing was taken back: the take-back still waits for its own press, and the chat is as it was.
    expect(calls).toEqual([]);
    expect(inPanel("Take it back")).toBeTruthy();
    expect(c.state.conv?.items.map((i) => i.id)).toEqual(["m1", "i1", "m2", "i2"]);
    expect(c.state.conv?.fileNotes).toBeUndefined();

    // Cancel takes the line away with the panel.
    await click(inPanel("Cancel"));
    await settleUntil(() => !!inPanel("Take back this step"));
    await checkTakeBack();
    expect(panel()?.querySelector("[role='status']")).toBeNull();
  });

  it("offers nothing where Notes can't draw the way back (taking a note out of Trash)", async () => {
    const { c, opened } = await setup();
    await show(c);
    await openReplay();
    await pickStep("Move Old to Trash");
    await checkTakeBack();
    expect(inPanel("Show over the note")).toBeUndefined();
    expect(opened).toEqual([]);
  });

  it("does nothing with the lab off", async () => {
    const { c, opened } = await setup({ labsReplay: false });
    const conv = c.state.conv as Conversation;
    const scope = { step: { app: "notes", title: "Edit Standup", turn: 2 } as WorldStep, appName: "Notes", actionTitle: "Restore", destructive: false, hint: { action: "notes.revisions.restore.v1", input: { id: "n_1", revisionId: "r_a", expectedUpdatedAt: 5 }, line: null } } as StepInverse;
    expect(c.replayNoteLook(conv, scope)).toEqual({ ok: false, error: "Replay is off." });
    expect(opened).toEqual([]);
    await show(c);
    expect(btn("Replay")).toBeUndefined();
  });
});

describe("noteLookOf", () => {
  const step = { app: "notes", title: "Create Standup", turn: 1 } as WorldStep;
  const of = (action: string, input: Record<string, unknown>, s: WorldStep = step) => noteLookOf({ step: s, hint: { action, input, line: null } });
  it("names a move to Trash, and only for Notes' own plain ids", () => {
    expect(of("notes.delete.v1", { id: "n_1", expectedUpdatedAt: 7 })).toEqual({ noteId: "n_1", rewindLook: { kind: "trash", expectedUpdatedAt: 7, step: "Create Standup", turn: 1 } });
    expect(of("notes.delete.v1", { id: "n_1", expectedUpdatedAt: 7, permanent: true })).toBeUndefined();
    expect(of("notes.delete.v1", { id: "n_1" })).toBeUndefined();
    expect(of("notes.delete.v1", { id: "../n", expectedUpdatedAt: 7 })).toBeUndefined();
    expect(of("notes.revisions.restore.v1", { id: "n_1", revisionId: "x y", expectedUpdatedAt: 7 })).toBeUndefined();
    expect(of("notes.restore.v1", { id: "n_1", expectedUpdatedAt: 7 })).toBeUndefined();
    expect(of("notes.delete.v1", { id: "n_1", expectedUpdatedAt: 7 }, { ...step, app: "capital" })).toBeUndefined();
  });
});
