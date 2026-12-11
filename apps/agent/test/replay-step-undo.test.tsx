// @vitest-environment happy-dom
// Replay (labs, app setting `labsReplay`): the Undo of a step-level take-back is kept with the chat, so it outlasts the
// world view and a reload until a message is sent, runs once on a press, and holds the copies it needs.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Conversation, ConvItem, ModelMessage, Run, Step } from "../src/core/types";
import { Chat } from "../src/ui/Chat";
import { Controller } from "../src/ui/controller";
import { liveStepUndo, runStepUndo, stepUndoRecord, stepUndoneLine } from "../src/core/replay-step-undo";
import { letGoScope } from "../src/core/replay-copies";

function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

/** The parts of a capability call's argument this stub reads. */
interface KvSwap { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } }
interface EditorInput { path: string; content: string }
interface InvokeArg { action: string; input: EditorInput }

const ACTIONS = [{ id: "editor.read.v1", appId: "dev.mini.editor" }, { id: "editor.write.v1", appId: "dev.mini.editor" }];

/** A shell whose Editor holds `files`: reads and writes through it, with or without a mode. */
function stub(settings: Record<string, unknown>) {
  const data = new Map<string, unknown>();
  const files = new Map<string, string>();
  const writes: [string, unknown][] = [];
  const listeners = new Map<string, Set<(v: unknown) => void>>();
  const invoke = async (action: string, input: EditorInput) => {
    if (action === "editor.read.v1") return files.has(input.path) ? { status: "ok", output: { content: files.get(input.path) } } : { status: "denied", error: { code: "not_found", message: "no such file" } };
    if (action === "editor.write.v1") { writes.push([action, input]); files.set(input.path, input.content); return { status: "ok", output: {} }; }
    return { status: "ok", output: {} };
  };
  const mini = {
    context: { workspace: "test" }, settings,
    on(ev: string, cb: (v: unknown) => void) {
      let set = listeners.get(ev);
      if (!set) { set = new Set(); listeners.set(ev, set); }
      set.add(cb);
      return () => must(listeners.get(ev), "listeners").delete(cb);
    },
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
  return { mini, files, writes };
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
  { role: "user", content: "Start the doc" }, { role: "assistant", content: [{ type: "text", text: "Started." }] },
  { role: "user", content: "Rewrite it" }, { role: "assistant", content: [{ type: "text", text: "Rewritten." }] },
];
// r2 rewrote src/a.ts ("v1" → "v2") and sent a mail, which no rewind can take back.
const snapshot = { action: "editor.write.v1", app: "dev.mini.editor", path: "src/a.ts", existed: true, beforeContent: "v1", afterContent: "v2", at: 10 };
const runs = () => [
  run("r1"),
  run("r2", [tool("w1", "editor.write.v1", { title: "Edit a.ts", risk: "write_local", input: { path: "src/a.ts" } }), tool("s1", "mail.send.v1", { title: "Send mail to Dana", risk: "send_publish" })]),
];
const chat = (o: Partial<Conversation> = {}): Conversation => ({
  id: "conv_1", title: "Doc", createdAt: 1, updatedAt: 5,
  items: [user("m1", "Start the doc"), runItem("i1", "r1"), user("m2", "Rewrite it"), runItem("i2", "r2")],
  history, lastRunId: "r2", lastStatus: "done",
  checkpoints: [{ id: "cp_2", runId: "r2", label: "Before “Rewrite it”", itemCount: 3, historyLength: 2, createdAt: 2, files: [snapshot] }],
  ...o,
});

async function setup(settings: Record<string, unknown> = { labsReplay: true }, opts: { runs?: Run[]; conv?: Conversation } = {}) {
  const s = stub(settings);
  s.files.set("src/a.ts", "v2");
  const c = new Controller(s.mini as never, init);
  controllers.push(c);
  await c.load();
  for (const r of opts.runs ?? runs()) await c.store.saveRun(r);
  await c.store.saveConversation(opts.conv ?? chat(), { raw: true });
  c.set({ convs: await c.store.listConversations() });
  await act(async () => { await c.open("conv_1"); });
  return { c, ...s };
}
const show = async (c: Controller) => { await act(() => render(<Chat c={c} />, root)); };
const settle = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
/** Settles until `ready` holds (a fixed wait flakes when the full suite loads the machine). */
const settleUntil = async (ready: () => boolean, tries = 100) => { for (let i = 0; i < tries && !ready(); i++) await settle(); };
const click = async (el: Element | null | undefined) => { expect(el).toBeTruthy(); await act(async () => { (el as HTMLElement).click(); await Promise.resolve(); }); };
const btn = (text: string) => [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);


const toasts = () => document.querySelector<HTMLElement>(".mini-toasts");
const inToasts = (text: string) => [...(toasts()?.querySelectorAll("button") ?? [])].find((b) => b.textContent?.trim() === text);

/** A second window on the same storage: what a reload sees. */
async function reload(mini: unknown) {
  const c = new Controller(mini as never, init);
  controllers.push(c);
  await c.load();
  await act(async () => { await c.open("conv_1"); });
  return c;
}

describe("Replay: a step take-back's Undo kept with the chat", () => {
  it("keeps the Undo of Take back this step on the chat, offers it under the chat after a reload, and runs it once", async () => {
    const { c, mini, files, writes } = await setup();
    const r = await c.replayTakeBackStep(must(c.state.conv, "conv"), "r2:w1");
    expect(r.ok).toBe(true);
    expect(files.get("src/a.ts")).toBe("v1");
    const rec = must(c.state.conv?.replayStepUndo, "record");
    expect(rec).toMatchObject({ kind: "step", stepId: "r2:w1", title: "Edit a.ts", turn: 2, itemCount: 4, changed: ["src/a.ts"] });
    // Only where the copy is kept, never its text.
    expect(rec.files).toEqual([{ checkpointId: "cp_2", at: 10, action: "editor.write.v1", path: "src/a.ts" }]);
    expect(JSON.stringify(rec)).not.toMatch(/Content|"v1"|"v2"/);

    // A reload: the panel is gone, the Undo is still offered under the chat.
    const again = await reload(mini);
    await act(() => render(<Chat c={again} />, root));
    await settleUntil(() => !!inToasts("Undo"));
    expect(toasts()?.textContent).toContain("Took back “Edit a.ts” in turn 2");
    expect(toasts()?.textContent).toContain("Put back 1 file. Undo stays here until you send a message, also after a reload.");
    const before = writes.length;
    await click(inToasts("Undo"));
    await settleUntil(() => !!toasts()?.textContent?.includes("Undone:"));
    expect(toasts()?.textContent).toContain("Undone: src/a.ts is as the chat left it again.");
    expect(files.get("src/a.ts")).toBe("v2");
    expect(writes.length).toBe(before + 1);
    expect(again.state.conv?.replayStepUndo).toBeUndefined();
    expect(inToasts("Undo")).toBeFalsy();

    // The panel's own Undo for the same take-back can't run it a second time.
    const scope = r.ok ? r.scope : undefined;
    const twice = await again.replayUndoStep(must(again.state.conv, "conv"), must(scope, "scope"), ["src/a.ts"]);
    expect(twice.errors).toEqual(["That was already undone from the note under the chat."]);
    expect(writes.length).toBe(before + 1);
  });

  it("the panel's Undo takes the record off the chat, and dismissing the note forgets it without writing", async () => {
    const { c, files, writes } = await setup();
    const r = await c.replayTakeBackStep(must(c.state.conv, "conv"), "r2:w1");
    if (!r.ok) throw new Error(r.reason);
    await c.replayUndoStep(must(c.state.conv, "conv"), r.scope, r.result.changed);
    expect(files.get("src/a.ts")).toBe("v2");
    expect(c.state.conv?.replayStepUndo).toBeUndefined();

    await c.replayTakeBackStep(must(c.state.conv, "conv"), "r2:w1");
    expect(c.state.conv?.replayStepUndo).toBeTruthy();
    const n = writes.length;
    await c.replayForgetStepUndo();
    expect(c.state.conv?.replayStepUndo).toBeUndefined();
    expect(writes.length).toBe(n);
    expect(files.get("src/a.ts")).toBe("v1");
  });

  it("Rewind files to here keeps its Undo too, and the note puts the files back as the chat left them", async () => {
    // r2 edits a.ts twice: v1 → v2 (w1), then v2 → v3 (w2). Rewinding to after w1 puts back v2.
    const twice = [run("r1"), run("r2", [
      tool("w1", "editor.write.v1", { title: "Edit a.ts", risk: "write_local", input: { path: "src/a.ts" } }),
      tool("w2", "editor.write.v1", { title: "Edit a.ts again", risk: "write_local", input: { path: "src/a.ts" }, startedAt: 2000, endedAt: 2500 }),
    ])];
    const snaps = [snapshot, { ...snapshot, beforeContent: "v2", afterContent: "v3", at: 20 }];
    const { c, mini, files } = await setup({ labsReplay: true }, { runs: twice, conv: chat({ checkpoints: [{ id: "cp_2", runId: "r2", label: "Before", itemCount: 3, historyLength: 2, createdAt: 2, files: snaps }] }) });
    files.set("src/a.ts", "v3");
    const r = await c.replayToStep(must(c.state.conv, "conv"), "r2:w1", {});
    if (!r.ok) throw new Error(r.reason);
    expect(files.get("src/a.ts")).toBe("v2");
    expect(c.state.conv?.replayStepUndo).toMatchObject({ kind: "to-step", stepId: "r2:w1", changed: ["src/a.ts"], files: [{ checkpointId: "cp_2", at: 20 }] });

    const again = await reload(mini);
    expect(again.replayStepUndoReady()?.kind).toBe("to-step");
    const line = await again.replayUndoStepFromNote();
    expect(line).toBe("Undone: src/a.ts is as the chat left it again.");
    expect(files.get("src/a.ts")).toBe("v3");
    expect(again.state.conv?.replayStepUndo).toBeUndefined();
    // A second press finds nothing left to do.
    expect(await again.replayUndoStepFromNote()).toBe("There is nothing to undo any more.");
    expect(files.get("src/a.ts")).toBe("v3");
  });

  it("ends once a message is sent or another branch shows, and is never offered with the lab off", async () => {
    const { c, mini } = await setup();
    await c.replayTakeBackStep(must(c.state.conv, "conv"), "r2:w1");
    const conv = must(c.state.conv, "conv");
    expect(liveStepUndo(conv)).toBeTruthy();
    expect(liveStepUndo({ ...conv, items: [...conv.items, user("m3", "More")] })).toBeUndefined();
    expect(liveStepUndo({ ...conv, activeBranchId: "b_other" })).toBeUndefined();
    expect(c.replayStepUndoReady()).toBeTruthy();
    c.state.sessions[conv.id] = { running: true } as never;
    expect(c.replayStepUndoReady()).toBeUndefined();
    expect(await c.replayUndoStepFromNote()).toBe("Wait for the run to finish first.");

    // The lab off: the same stored record is not offered, and the controller refuses.
    const off = await reload({ ...(mini as object), settings: {} });
    await act(() => render(<Chat c={off} />, root));
    await settle();
    expect(off.replayStepUndoReady()).toBeUndefined();
    expect(inToasts("Undo")).toBeFalsy();
    expect(await off.replayUndoStepFromNote()).toBe("Replay is off.");
  });

  it("holds the copies Undo needs: letting go of them is refused while it stands", async () => {
    const { c } = await setup();
    await c.replayTakeBackStep(must(c.state.conv, "conv"), "r2:w1");
    const conv = must(c.state.conv, "conv");
    const held = await letGoScope(c.store as never, conv, "cp_2");
    expect(held).toEqual({ ok: false, reason: "Undo of the last take-back still needs these copies." });
  });
});

describe("Replay: step Undo records (core)", () => {
  const conv = chat();
  const snap = must(conv.checkpoints?.[0]?.files[0], "snap");

  it("keeps nothing when the take-back put nothing back or the app named no way back", () => {
    expect(stepUndoRecord(conv, { kind: "step", stepId: "r2:w1", title: "Edit a.ts", turn: 2, files: [snap], changed: [] })).toBeUndefined();
    expect(stepUndoRecord(conv, { kind: "inverse", stepId: "r2:n1", title: "Trash note", turn: 2, appName: "Notes", from: "notes.restore.v1", again: null })).toBeUndefined();
  });

  it("an app's way back is checked against the catalog again and runs through invoke", async () => {
    const rec = must(stepUndoRecord(conv, { kind: "inverse", stepId: "r2:n1", title: "Trash   note", turn: 2, appName: "Notes", from: "notes.restore.v1", again: { action: "notes.delete.v1", input: { id: "n1" }, line: null } }, 5));
    expect(rec).toMatchObject({ id: "inverse:r2:n1:5", title: "Trash note", inverse: { from: "notes.restore.v1" } });
    const calls: unknown[] = [];
    const tools = [{ id: "notes.restore.v1", appId: "dev.mini.notes", title: "Restore" }, { id: "notes.delete.v1", appId: "dev.mini.notes", title: "Delete", sideEffect: "destructive" }];
    const p = {
      invoke: async (action: string, input: unknown, task: string) => { calls.push([action, input, task]); return { status: "ok", output: { deleted: true } }; },
      store: { get: async () => undefined },
      listTools: async () => tools,
    };
    const done = await runStepUndo(p as never, conv, rec);
    expect(calls).toEqual([["notes.delete.v1", { id: "n1" }, "replay-undo:r2:n1"]]);
    expect(stepUndoneLine(done)).toBe("Undone: the step is back as the chat left it.");

    // Another app's action is never run.
    const other = await runStepUndo({ ...p, listTools: async () => [tools[0], { ...tools[1], appId: "dev.mini.mail" }] } as never, conv, rec);
    expect(other.inverse).toEqual({ status: "refused", reason: "That way back belongs to another app, so it is not offered." });
    expect(calls.length).toBe(1);
    // A stop (lab off, run going) runs nothing.
    expect((await runStepUndo(p as never, conv, rec, () => "Replay was turned off.")).inverse).toEqual({ status: "refused", reason: "Replay was turned off." });
    expect(calls.length).toBe(1);
  });
});
